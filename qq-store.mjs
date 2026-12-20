import { DatabaseSync } from 'node:sqlite';

export function openQQStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS qq_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS qq_received (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS qq_tasks (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL, anchor TEXT NOT NULL,
      at INTEGER NOT NULL, state TEXT NOT NULL, result TEXT
    );
    CREATE TABLE IF NOT EXISTS qq_inbox (id TEXT PRIMARY KEY, at INTEGER NOT NULL, content TEXT NOT NULL, pending INTEGER NOT NULL DEFAULT 1);
    UPDATE qq_tasks SET state='interrupted', result='任务执行时服务停止。请查询实际状态后再派发。' WHERE state='running';`);
  const get = db.prepare('SELECT value FROM qq_settings WHERE key=?');
  const set = db.prepare('INSERT INTO qq_settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  const bind = db.prepare("INSERT OR IGNORE INTO qq_settings VALUES ('owner',?)");
  const seen = db.prepare('INSERT OR IGNORE INTO qq_received VALUES (?,?)');
  const forget = db.prepare('DELETE FROM qq_received WHERE at<?');
  const create = db.prepare('INSERT INTO qq_tasks(kind,payload,anchor,at,state) VALUES(?,?,?,?,?)');
  const count = db.prepare("SELECT count(*) AS n FROM qq_tasks WHERE state IN ('awaiting','queued','running')");
  const task = db.prepare('SELECT * FROM qq_tasks WHERE id=?');
  const confirm = db.prepare("UPDATE qq_tasks SET state='queued',anchor=? WHERE id=? AND state='awaiting' AND at>=?");
  const expire = db.prepare("UPDATE qq_tasks SET state='expired' WHERE state='awaiting' AND at<?");
  const claim = db.prepare(`UPDATE qq_tasks SET state='running'
    WHERE id=(SELECT id FROM qq_tasks WHERE state='queued' ORDER BY id LIMIT 1) RETURNING *`);
  const finish = db.prepare("UPDATE qq_tasks SET state=?,result=? WHERE id=? AND state='running'");
  const inbox = db.prepare('INSERT OR IGNORE INTO qq_inbox(id,at,content) VALUES (?,?,?)');
  const unread = db.prepare('SELECT id,content FROM qq_inbox WHERE pending=1 ORDER BY at DESC LIMIT 1');
  const delivered = db.prepare('UPDATE qq_inbox SET pending=0 WHERE id=?');
  return {
    close: () => db.close(),
    get: key => get.get(key)?.value,
    set: (key, value) => set.run(key, value),
    bind: owner => bind.run(owner).changes > 0,
    remember(id, now) {
      forget.run(now - 7 * 86_400_000);
      return seen.run(id, now).changes > 0;
    },
    create(kind, payload, anchor, now, state = 'queued') {
      expire.run(now - 600_000);
      if (count.get().n >= 12) return null;
      return Number(create.run(kind, JSON.stringify(payload), JSON.stringify(anchor), now, state).lastInsertRowid);
    },
    task: id => task.get(id),
    confirm: (id, anchor, now) => confirm.run(JSON.stringify(anchor), id, now - 600_000).changes > 0,
    claim() {
      const row = claim.get();
      return row && { ...row, payload: JSON.parse(row.payload), anchor: JSON.parse(row.anchor) };
    },
    finish: (id, state, result) => finish.run(state, result, id),
    inbox: (id, now, content) => inbox.run(id, now, content).changes > 0,
    unread: () => unread.get(),
    delivered: id => delivered.run(id)
  };
}
