const parse = value => value === null ? null : JSON.parse(value);
const serialize = value => value === null ? null : JSON.stringify(value);
const working = ['queued', 'running'];
export const isWorking = item => item && working.includes(item.state);

export function openEditorialStore(db) {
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
  const expireDays = db.prepare(`UPDATE editorial_days SET state='failed', lease=NULL, error=? WHERE state='running' AND lease<=?`);
  const expireArticles = db.prepare(`UPDATE editorial_articles SET state='failed', lease=NULL, error=? WHERE state='running' AND lease<=?`);
  const claimDay = db.prepare(`UPDATE editorial_days SET state='running', lease=?
    WHERE day=(SELECT day FROM editorial_days WHERE state='queued' ORDER BY day DESC LIMIT 1)
    RETURNING day, lease`);
  const claimArticle = db.prepare(`UPDATE editorial_articles SET state='running', lease=?
    WHERE id=(SELECT id FROM editorial_articles WHERE state='queued' ORDER BY id LIMIT 1)
    RETURNING id, day, event_id, stage, lease, draft`);
  const finishDay = db.prepare(`UPDATE editorial_days SET state=?, candidates=?, error=?, lease=NULL
    WHERE day=? AND state='running' AND lease=?`);
  const finishArticle = db.prepare(`UPDATE editorial_articles SET stage=?, state=?, error=?, lease=NULL,
    draft=coalesce(?, draft), layout=coalesce(?, layout), cover=coalesce(?, cover), revision=revision+1
    WHERE id=? AND state='running' AND lease=?`);
  const save = db.prepare(`UPDATE editorial_articles SET draft=?, layout=?, cover=coalesce(?, cover),
    revision=revision+1, finalized_at=?, state=? WHERE id=? AND state='review' AND revision=?`);

  return {
    queueDay: day => queueDay.run(day).changes > 0,
    day(day) {
      const row = readDay.get(day);
      return row ? { ...row, candidates: parse(row.candidates), articles: listDay.all(day) } : null;
    },
    article(id) {
      const row = readArticle.get(id);
      return row ? { ...row, draft: parse(row.draft), layout: parse(row.layout) } : null;
    },
    cover: id => cover.get(id)?.cover,
    counts: () => Object.fromEntries(counts.all().map(({ state, total }) => [state, total])),
    library: () => library.all(),
    pick(day, eventId) {
      const row = readDay.get(day);
      if (row?.state !== 'ready' || !parse(row.candidates).some(candidate => candidate.eventId === eventId)) return null;
      pick.run(day, eventId);
      return byEvent.get(day, eventId).id;
    },
    retryDay: day => retryDay.run(day).changes > 0,
    retryArticle: id => retryArticle.run(id).changes > 0,
    claim(now, leaseDuration) {
      const interrupted = '上次处理未完成。可以重试当前阶段。';
      const expired = expireDays.run(interrupted, now).changes + expireArticles.run(interrupted, now).changes;
      const article = claimArticle.get(now + leaseDuration);
      if (article) return { expired, job: { ...article, draft: parse(article.draft) } };
      const day = claimDay.get(now + leaseDuration);
      return { expired, job: day && { ...day, stage: 'screen' } };
    },
    complete(job, { state, stage = job.stage, candidates = null, error = null, draft = null, layout = null, cover = null }) {
      if (job.stage === 'screen') return finishDay.run(state, serialize(candidates), error, job.day, job.lease).changes > 0;
      return finishArticle.run(stage, state, error, serialize(draft), serialize(layout), cover, job.id, job.lease).changes > 0;
    },
    save(id, revision, draft, layout, cover, finalizedAt) {
      return save.run(serialize(draft), serialize(layout), cover, finalizedAt,
        finalizedAt === null ? 'review' : 'final', id, revision).changes > 0;
    }
  };
}
