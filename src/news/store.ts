import { DatabaseSync } from 'node:sqlite';
import { openEditorialStore } from '../editorial/editorial.ts';
import type { FeedResult, FeedSource } from './feed.ts';
import type { ModelSettings } from '../agents/model-settings.ts';

export type SourceLink = { name: string; url: string };
type RankedEvent = SourceLink & { id: number; title: string; summary: string; latest: number; sourceCount: number };
export type NewsEvent = RankedEvent & { sources: SourceLink[] };
export type Edition = { day: string; items: NewsEvent[] };
export type SourceStatus = {
  id: string; name: string; feed_url: string; publisher: string; official: number;
  etag: string | null; modified: string | null; checked_at: number | null; error: string | null;
};
export type Store = ReturnType<typeof openStore>;

export const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'this', 'that', 'now', 'its']);

function titleKey(title: string) {
  return title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function titleTokens(key: string) {
  const tokens = key.replace(/\p{Script=Han}+/gu, characters => {
    const letters = [...characters];
    return ` ${letters.map((letter, index) => letters[index + 1] ? letter + letters[index + 1] : '').join(' ')} `;
  }).split(/\s+/);
  return new Set(tokens.filter(word => word && !STOP_WORDS.has(word)));
}

function candidateScore(a: ReturnType<typeof matchable>, b: ReturnType<typeof matchable>) {
  if (a.key === b.key) return a.key.length >= 12 ? 1 : 0;
  if (a.tokens.size < 4 || b.tokens.size < 4) return 0;
  // Model/version numbers often distinguish otherwise nearly identical announcements.
  if (a.numbers !== b.numbers && a.numbers && b.numbers) return 0;
  let shared = 0;
  for (const token of a.tokens) if (b.tokens.has(token)) shared++;
  return shared / (a.tokens.size + b.tokens.size - shared);
}

function matchable(title: string) {
  const key = titleKey(title);
  return { key, tokens: titleTokens(key), numbers: [...title.matchAll(/\p{N}+(?:\.\p{N}+)*/gu)].map(m => m[0]).sort().join(' ') };
}

export function latestEdition(now: number) {
  // Beijing time is UTC+08:00. 08:00 there corresponds to 00:00 UTC.
  const date = new Date(now);
  const cutoff = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  return { day: new Date(cutoff).toISOString().slice(0, 10), cutoff };
}

export function openStore(filename: string, sources: FeedSource[]) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, feed_url TEXT NOT NULL, publisher TEXT NOT NULL,
      official INTEGER NOT NULL, etag TEXT, modified TEXT, checked_at INTEGER, error TEXT
    );
    CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS articles (
      url TEXT PRIMARY KEY, event_id INTEGER NOT NULL REFERENCES events(id),
      source_id TEXT NOT NULL REFERENCES sources(id), title TEXT NOT NULL, summary TEXT NOT NULL, published_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS articles_by_time ON articles(published_at);
    CREATE INDEX IF NOT EXISTS articles_by_event ON articles(event_id, published_at);
    CREATE TABLE IF NOT EXISTS editions (
      day TEXT PRIMARY KEY, created_at INTEGER NOT NULL, items TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS model_settings (
      id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL
    );
  `);
  const syncSource = db.prepare(`INSERT INTO sources (id, name, feed_url, publisher, official) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, publisher=excluded.publisher, official=excluded.official,
      etag=CASE WHEN feed_url=excluded.feed_url THEN etag END,
      modified=CASE WHEN feed_url=excluded.feed_url THEN modified END,
      checked_at=CASE WHEN feed_url=excluded.feed_url THEN checked_at END,
      error=CASE WHEN feed_url=excluded.feed_url THEN error END, feed_url=excluded.feed_url`);
  for (const source of sources) syncSource.run(source.id, source.name, source.url, source.publisher ?? source.id, Number(Boolean(source.official)));

  const sourceState = db.prepare('SELECT * FROM sources WHERE id = ?');
  const matchingTitles = db.prepare('SELECT event_id, title, published_at FROM articles WHERE published_at BETWEEN ? AND ?');
  const knownArticle = db.prepare('SELECT 1 FROM articles WHERE url = ?');
  const newEvent = db.prepare('INSERT INTO events DEFAULT VALUES');
  const insertArticle = db.prepare('INSERT INTO articles VALUES (?, ?, ?, ?, ?, ?)');
  const updateSource = db.prepare('UPDATE sources SET etag=?, modified=?, checked_at=?, error=NULL WHERE id=? AND feed_url=?');
  const failSource = db.prepare('UPDATE sources SET checked_at=?, error=? WHERE id=? AND feed_url=?');
  const ranking = db.prepare(`
    WITH recent AS (
      SELECT a.*, s.name, s.publisher, s.official,
        row_number() OVER (PARTITION BY event_id ORDER BY s.official DESC, summary != '' DESC, published_at DESC, url) AS preferred
      FROM articles a JOIN sources s ON s.id = a.source_id WHERE a.published_at >= ? AND a.published_at <= ?
    ), totals AS (
      SELECT event_id, count(DISTINCT publisher) AS sourceCount, max(published_at) AS latest
      FROM recent GROUP BY event_id
    )
    SELECT r.event_id AS id, r.title, r.summary, r.name, r.url, totals.sourceCount, totals.latest
      FROM recent r JOIN totals ON r.event_id = totals.event_id WHERE preferred = 1
      ORDER BY totals.sourceCount DESC, totals.latest DESC, r.event_id DESC LIMIT ?
  `);
  const coverage = db.prepare(`
    WITH ranked AS (
      SELECT a.url, s.name, row_number() OVER (PARTITION BY s.publisher ORDER BY a.url = ? DESC, s.official DESC, a.published_at DESC, a.url) AS place
      FROM articles a JOIN sources s ON s.id = a.source_id
      WHERE a.event_id = ? AND a.published_at >= ? AND a.published_at <= ?
    ) SELECT name, url FROM ranked WHERE place=1 ORDER BY url = ? DESC, name LIMIT 10
  `);
  const orderedEvents = (from: number, to: number, limit: number): NewsEvent[] => (ranking.all(from, to, limit) as RankedEvent[]).map(event => ({
    ...event, sources: coverage.all(event.url, event.id, from, to, event.url) as SourceLink[]
  }));
  const editionByDay = db.prepare('SELECT day, items FROM editions WHERE day=?');
  const previousEditions = db.prepare('SELECT day FROM editions ORDER BY day DESC LIMIT 14');
  const saveEdition = db.prepare('INSERT OR IGNORE INTO editions VALUES (?, ?, ?)');
  const readModelSettings = db.prepare('SELECT value FROM model_settings WHERE id=1');
  const saveModelSettings = db.prepare('INSERT INTO model_settings(id, value) VALUES(1, ?) ON CONFLICT(id) DO UPDATE SET value=excluded.value');

  return {
    modelSettings(): ModelSettings {
      const row = readModelSettings.get() as { value: string } | undefined;
      return row ? JSON.parse(row.value) : { antigravity: {}, codex: {} };
    },
    saveModelSettings(settings: ModelSettings) {
      saveModelSettings.run(JSON.stringify(settings));
    },
    editorial: openEditorialStore(db),
    sourceState: (id: string) => sourceState.get(id) as SourceStatus | undefined,
    status: () => sources.map(({ id }) => sourceState.get(id) as SourceStatus),
    ingest(results: FeedResult[], now: number) {
      let added = 0;
      db.exec('BEGIN IMMEDIATE');
      try {
        const entries = [];
        for (const { source, data, error } of results) {
          if (sourceState.get(source.id)?.feed_url !== source.url) continue;
          if (!data) {
            failSource.run(now, error, source.id, source.url);
            continue;
          }
          updateSource.run(data.etag, data.modified, now, source.id, source.url);
          for (const article of data.articles) entries.push({ source, article });
        }
        entries.sort((a, b) => Number(Boolean(b.source.official)) - Number(Boolean(a.source.official)) || a.article.publishedAt - b.article.publishedAt);
        const matches = matchingTitles.all(now - 6 * DAY, now + 5 * 60_000) as { event_id: number; title: string; published_at: number }[];
        const recent = matches.map(({ title, ...row }) => ({ ...row, ...matchable(title) }));
        for (const { source, article } of entries) {
          if (article.publishedAt < now - 3 * DAY || knownArticle.get(article.url)) continue;
          const title = matchable(article.title);
          let best = 0.77;
          let eventId;
          for (const candidate of recent) {
            if (Math.abs(article.publishedAt - candidate.published_at) > 3 * DAY) continue;
            const score = candidateScore(title, candidate);
            if (score > best) {
              best = score;
              eventId = candidate.event_id;
            }
          }
          eventId ??= Number(newEvent.run().lastInsertRowid);
          insertArticle.run(article.url, eventId, source.id, article.title, article.summary, article.publishedAt);
          recent.push({ ...title, event_id: eventId, published_at: article.publishedAt });
          added++;
        }
        db.exec('COMMIT');
        return added;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    hot: (now: number) => orderedEvents(now - 48 * HOUR, now, 20),
    publish(now: number) {
      const { day, cutoff } = latestEdition(now);
      if (editionByDay.get(day)) return;
      const items = orderedEvents(cutoff - DAY, cutoff - 1, 10);
      if (items.length) saveEdition.run(day, now, JSON.stringify(items));
    },
    editions: () => (previousEditions.all() as { day: string }[]).map(row => row.day),
    edition(day: string | null | undefined): Edition | null {
      if (!day) return null;
      const edition = editionByDay.get(day) as { day: string; items: string } | undefined;
      return edition ? { day: edition.day, items: JSON.parse(edition.items) } : null;
    },
    close: () => db.close()
  };
}
