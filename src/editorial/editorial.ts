import type { DatabaseSync } from 'node:sqlite';
import type { AgentTelemetry } from '../agents/agents.ts';
import type { CoverGraphic, Theme } from './cover.ts';
import type { SourceLink } from '../news/store.ts';

export type Candidate = { eventId: number; title: string; summary: string; reason: string };
export type Evidence = SourceLink & { kind?: 'primary' | 'report'; evidence?: string };
export type DraftSection = { heading: string; body: string };
export type VerifiedDraft = { verdict: 'verified'; title: string; lead: string; sections: DraftSection[]; sources: Evidence[] };
export type Draft = VerifiedDraft | { verdict: 'unverified'; reason: string; sources: Evidence[]; title?: never };
export type Layout = { theme: Theme; category: string; highlightSection: number; coverGraphic?: CoverGraphic };
type DayState = 'queued' | 'running' | 'failed' | 'ready';
export const articleStages = ['write', 'layout', 'cover'] as const;
export type ArticleStage = typeof articleStages[number];
export type ArticleState = Exclude<DayState, 'ready'> | 'unverified' | 'review' | 'final';
export type EditorialCounts = Partial<Record<ArticleState, number>>;

type DayRow = { day: string; state: DayState; candidates: string | null; error: string | null; lease: number | null };
type ArticleSummary = { id: number; event_id: number; state: ArticleState; stage: ArticleStage };
type ArticleRow = ArticleSummary & {
  day: string; error: string | null; draft: string | null; layout: string | null;
  revision: number; finalized_at: number | null; has_cover: number;
};
export type EditorialDay = Omit<DayRow, 'candidates'> & { candidates: Candidate[] | null; articles: ArticleSummary[] };
export type EditorialArticle = Omit<ArticleRow, 'draft' | 'layout'> & { draft: Draft | null; layout: Layout | null };
export type LibraryArticle = { id: number; day: string; finalized_at: number; title: string; category: string };

type ArticleJobRow = { id: number; day: string; event_id: number; stage: ArticleStage; lease: number; draft: string | null; layout: string | null };
export type EditorialJob = { day: string; lease: number; stage: 'screen' } |
  (Omit<ArticleJobRow, 'draft' | 'layout'> & { draft: Draft | null; layout: Layout | null });
export type ArticleJob = Exclude<EditorialJob, { stage: 'screen' }>;
type AttemptState = 'running' | 'done' | 'failed' | 'unverified' | 'interrupted';
type AttemptRow = { stage: ArticleStage; state: AttemptState; started_at: number; finished_at: number | null; telemetry: string | null };
export type ArticleAttempt = Omit<AttemptRow, 'telemetry'> & { telemetry: AgentTelemetry | null };
export type JobResult = {
  state: DayState | ArticleState; stage?: ArticleStage; candidates?: Candidate[] | null;
  error?: string | null; draft?: Draft | null; layout?: Layout | null; cover?: Uint8Array | null;
};

const parse = <T>(value: string | null): T | null => value === null ? null : JSON.parse(value);
const serialize = (value: object | null) => value === null ? null : JSON.stringify(value);
export const isWorking = (item: { state: string } | null | undefined) => item?.state === 'queued' || item?.state === 'running';
export const completedArticleSteps = (article: ArticleSummary) => article.state === 'review' || article.state === 'final'
  ? articleStages.length : articleStages.indexOf(article.stage);

export function openEditorialStore(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS editorial_days (
      day TEXT PRIMARY KEY REFERENCES editions(day), state TEXT NOT NULL DEFAULT 'queued',
      candidates TEXT, error TEXT, lease INTEGER
    );
    CREATE TABLE IF NOT EXISTS editorial_articles (
      id INTEGER PRIMARY KEY, day TEXT NOT NULL REFERENCES editorial_days(day), event_id INTEGER NOT NULL,
      stage TEXT NOT NULL DEFAULT 'write', state TEXT NOT NULL DEFAULT 'queued', error TEXT, lease INTEGER,
      draft TEXT, layout TEXT, cover BLOB, revision INTEGER NOT NULL DEFAULT 0, finalized_at INTEGER,
      UNIQUE(day, event_id)
    );
    CREATE TABLE IF NOT EXISTS editorial_attempts (
      id INTEGER PRIMARY KEY,
      article_id INTEGER NOT NULL REFERENCES editorial_articles(id), lease INTEGER NOT NULL,
      stage TEXT NOT NULL, state TEXT NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER, telemetry TEXT
    );
    CREATE INDEX IF NOT EXISTS editorial_attempts_by_article ON editorial_attempts(article_id, id);
    CREATE TABLE IF NOT EXISTS editorial_source_inputs (
      article_id INTEGER PRIMARY KEY REFERENCES editorial_articles(id), urls TEXT NOT NULL
    );
  `);
  const queueDay = db.prepare('INSERT OR IGNORE INTO editorial_days(day) SELECT day FROM editions WHERE day=?');
  const readDay = db.prepare('SELECT * FROM editorial_days WHERE day=?');
  const pick = db.prepare('INSERT OR IGNORE INTO editorial_articles(day, event_id) VALUES (?, ?)');
  const byEvent = db.prepare('SELECT id FROM editorial_articles WHERE day=? AND event_id=?');
  const listDay = db.prepare('SELECT id, event_id, state, stage FROM editorial_articles WHERE day=?');
  const readArticle = db.prepare(`SELECT id, day, event_id, state, stage, error, draft, layout, revision,
    finalized_at, cover IS NOT NULL AS has_cover FROM editorial_articles WHERE id=?`);
  const cover = db.prepare('SELECT cover FROM editorial_articles WHERE id=?');
  const library = db.prepare(`SELECT id, day, finalized_at, json_extract(draft, '$.title') AS title,
    json_extract(layout, '$.category') AS category
    FROM editorial_articles WHERE state='final' ORDER BY finalized_at DESC, id DESC`);
  const counts = db.prepare('SELECT state, count(*) AS total FROM editorial_articles GROUP BY state');
  const retryDay = db.prepare("UPDATE editorial_days SET state='queued', error=NULL WHERE day=? AND state='failed'");
  const retryArticle = db.prepare("UPDATE editorial_articles SET state='queued', error=NULL WHERE id=? AND state IN ('failed', 'unverified')");
  const sourceInputs = db.prepare('SELECT urls FROM editorial_source_inputs WHERE article_id=?');
  const saveSourceInputs = db.prepare(`INSERT INTO editorial_source_inputs(article_id, urls) VALUES (?, ?)
    ON CONFLICT(article_id) DO UPDATE SET urls=excluded.urls`);
  const expireDays = db.prepare(`UPDATE editorial_days SET state='failed', lease=NULL, error=? WHERE state='running' AND lease<=?`);
  const expireArticles = db.prepare(`UPDATE editorial_articles SET state='failed', lease=NULL, error=? WHERE state='running' AND lease<=?`);
  const expireAttempts = db.prepare(`UPDATE editorial_attempts SET state='interrupted' WHERE state='running' AND lease<=?`);
  const claimDay = db.prepare(`UPDATE editorial_days SET state='running', lease=?
    WHERE day=(SELECT day FROM editorial_days WHERE state='queued' ORDER BY day DESC LIMIT 1)
    RETURNING day, lease`);
  const claimArticle = db.prepare(`UPDATE editorial_articles SET state='running', lease=?
    WHERE id=(SELECT id FROM editorial_articles WHERE state='queued' ORDER BY id LIMIT 1)
    RETURNING id, day, event_id, stage, lease, draft, layout`);
  const startAttempt = db.prepare(`INSERT INTO editorial_attempts (article_id, lease, stage, state, started_at) VALUES (?, ?, ?, 'running', ?)`);
  const updateAttempt = db.prepare(`UPDATE editorial_attempts SET telemetry=? WHERE article_id=? AND lease=? AND stage=? AND state='running'`);
  const finishAttempt = db.prepare(`UPDATE editorial_attempts SET state=?, finished_at=? WHERE article_id=? AND lease=? AND stage=? AND state='running'`);
  const readAttempts = db.prepare(`SELECT stage, state, started_at, finished_at, telemetry FROM editorial_attempts WHERE article_id=? ORDER BY id`);
  const finishDay = db.prepare(`UPDATE editorial_days SET state=?, candidates=?, error=?, lease=NULL
    WHERE day=? AND state='running' AND lease=?`);
  const finishArticle = db.prepare(`UPDATE editorial_articles SET stage=?, state=?, error=?, lease=NULL,
    draft=coalesce(?, draft), layout=coalesce(?, layout), cover=coalesce(?, cover), revision=revision+1
    WHERE id=? AND state='running' AND lease=?`);
  const save = db.prepare(`UPDATE editorial_articles SET draft=?, layout=?, cover=coalesce(?, cover),
    revision=revision+1, finalized_at=?, state=? WHERE id=? AND state='review' AND revision=?`);

  function transaction<T>(run: () => T) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    queueDay: (day: string) => queueDay.run(day).changes > 0,
    day(day: string): EditorialDay | null {
      const row = readDay.get(day) as DayRow | undefined;
      return row ? { ...row, candidates: parse(row.candidates), articles: listDay.all(day) as ArticleSummary[] } : null;
    },
    article(id: number): EditorialArticle | null {
      const row = readArticle.get(id) as ArticleRow | undefined;
      return row ? { ...row, draft: parse(row.draft), layout: parse(row.layout) } : null;
    },
    attempts: (id: number): ArticleAttempt[] => (readAttempts.all(id) as AttemptRow[])
      .map(row => ({ ...row, telemetry: parse(row.telemetry) })),
    recordTelemetry(job: ArticleJob, telemetry: AgentTelemetry) {
      updateAttempt.run(serialize(telemetry), job.id, job.lease, job.stage);
    },
    cover: (id: number) => (cover.get(id) as { cover: Uint8Array | null } | undefined)?.cover,
    counts: (): EditorialCounts => Object.fromEntries((counts.all() as { state: ArticleState; total: number }[]).map(({ state, total }) => [state, total])),
    library: () => library.all() as LibraryArticle[],
    pick(day: string, eventId: number) {
      const row = readDay.get(day) as DayRow | undefined;
      if (row?.state !== 'ready' || !parse<Candidate[]>(row.candidates)?.some(candidate => candidate.eventId === eventId)) return null;
      pick.run(day, eventId);
      return (byEvent.get(day, eventId) as { id: number }).id;
    },
    retryDay: (day: string) => retryDay.run(day).changes > 0,
    sourceInputs(id: number) {
      const stored = sourceInputs.get(id) as { urls: string } | undefined;
      return parse<string[]>(stored?.urls ?? null) ?? [];
    },
    retryArticle(id: number, urls?: string[]) {
      return transaction(() => {
        if (!retryArticle.run(id).changes) return false;
        if (urls !== undefined) saveSourceInputs.run(id, serialize(urls));
        return true;
      });
    },
    claim(now: number, leaseDuration: number): { expired: number; job?: EditorialJob } {
      return transaction(() => {
        const interrupted = '上次处理未完成。可以重试当前阶段。';
        const expiredArticles = Number(expireArticles.run(interrupted, now).changes);
        if (expiredArticles) expireAttempts.run(now);
        const expired = Number(expireDays.run(interrupted, now).changes) + expiredArticles;
        const article = claimArticle.get(now + leaseDuration) as ArticleJobRow | undefined;
        if (article) {
          startAttempt.run(article.id, article.lease, article.stage, now);
          return { expired, job: { ...article, draft: parse(article.draft), layout: parse(article.layout) } };
        }
        const day = claimDay.get(now + leaseDuration) as { day: string; lease: number } | undefined;
        return { expired, job: day && { ...day, stage: 'screen' } };
      });
    },
    complete(job: EditorialJob, { state, stage, candidates = null, error = null, draft = null, layout = null, cover = null }: JobResult) {
      if (job.stage === 'screen') return finishDay.run(state, serialize(candidates), error, job.day, job.lease).changes > 0;
      return transaction(() => {
        const finished = finishArticle.run(stage ?? job.stage, state, error, serialize(draft), serialize(layout), cover, job.id, job.lease).changes > 0;
        if (finished) {
          const outcome = state === 'failed' || state === 'unverified' ? state : 'done';
          finishAttempt.run(outcome, Date.now(), job.id, job.lease, job.stage);
        }
        return finished;
      });
    },
    save(id: number, revision: number, draft: VerifiedDraft, layout: Layout, cover: Uint8Array | null, finalizedAt: number | null) {
      return save.run(serialize(draft), serialize(layout), cover, finalizedAt,
        finalizedAt === null ? 'review' : 'final', id, revision).changes > 0;
    }
  };
}
