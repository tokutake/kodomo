import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DB_FILE } from "./config";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL CHECK(kind IN('user','org')), pw TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
  hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tokens(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK(kind IN('human','agent')),
  created_at INTEGER NOT NULL, last_used INTEGER);
CREATE TABLE IF NOT EXISTS ssh_keys(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  title TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'human' CHECK(kind IN('human','agent')), created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS org_members(
  org_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN('owner','member')), PRIMARY KEY(org_id,user_id));
CREATE TABLE IF NOT EXISTS repos(
  id INTEGER PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES accounts(id),
  name TEXT NOT NULL COLLATE NOCASE, description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN('public','private')),
  default_branch TEXT NOT NULL DEFAULT 'main', fork_of INTEGER,
  require_checks INTEGER NOT NULL DEFAULT 0, required_approvals INTEGER NOT NULL DEFAULT 1,
  ci_enabled INTEGER NOT NULL DEFAULT 0, quota_mb INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, UNIQUE(owner_id,name));
CREATE TABLE IF NOT EXISTS collaborators(
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN('read','write','admin')), PRIMARY KEY(repo_id,user_id));
CREATE TABLE IF NOT EXISTS protected_branches(
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE, pattern TEXT NOT NULL,
  PRIMARY KEY(repo_id,pattern));
CREATE TABLE IF NOT EXISTS prs(
  id INTEGER PRIMARY KEY, repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  number INTEGER NOT NULL, title TEXT NOT NULL, intent TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
  author_id INTEGER NOT NULL REFERENCES accounts(id), author_kind TEXT NOT NULL,
  head_repo_id INTEGER NOT NULL, head_branch TEXT NOT NULL, base_branch TEXT NOT NULL,
  head_sha TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open' CHECK(state IN('open','merged','closed')),
  merge_sha TEXT, merge_requested_by INTEGER, merge_requested_at INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(repo_id,number));
CREATE TABLE IF NOT EXISTS pr_events(
  id INTEGER PRIMARY KEY, pr_id INTEGER NOT NULL REFERENCES prs(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL, actor_id INTEGER, actor_name TEXT, actor_kind TEXT,
  type TEXT NOT NULL, state TEXT, sha TEXT, meta TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS issues(
  id INTEGER PRIMARY KEY, repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  number INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
  author_id INTEGER NOT NULL REFERENCES accounts(id), author_kind TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK(state IN('open','closed')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(repo_id,number));
CREATE TABLE IF NOT EXISTS issue_comments(
  id INTEGER PRIMARY KEY, issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL, author_name TEXT NOT NULL, author_kind TEXT NOT NULL,
  body TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notifications(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL, text TEXT NOT NULL, url TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, actor_id INTEGER, actor_name TEXT NOT NULL,
  actor_kind TEXT NOT NULL, action TEXT NOT NULL, repo_id INTEGER, repo_name TEXT, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS audit_repo ON audit(repo_id, id);
CREATE TABLE IF NOT EXISTS ci_runs(
  id INTEGER PRIMARY KEY, repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  sha TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN('running','ok','fail','error')),
  output TEXT NOT NULL DEFAULT '', started_at INTEGER NOT NULL, finished_at INTEGER);
CREATE INDEX IF NOT EXISTS ci_sha ON ci_runs(repo_id, sha);
CREATE TABLE IF NOT EXISTS webhooks(
  id INTEGER PRIMARY KEY, repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  url TEXT NOT NULL, secret TEXT NOT NULL DEFAULT '', events TEXT NOT NULL DEFAULT 'push,pull_request,issues');
CREATE TABLE IF NOT EXISTS labels(
  id INTEGER PRIMARY KEY, repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  name TEXT NOT NULL COLLATE NOCASE, color TEXT NOT NULL DEFAULT '8c959f', description TEXT NOT NULL DEFAULT '',
  UNIQUE(repo_id,name));
CREATE TABLE IF NOT EXISTS item_labels(
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE, number INTEGER NOT NULL,
  label_id INTEGER NOT NULL REFERENCES labels(id) ON DELETE CASCADE, PRIMARY KEY(repo_id,number,label_id));
CREATE TABLE IF NOT EXISTS assignees(
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE, number INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, PRIMARY KEY(repo_id,number,user_id));
CREATE TABLE IF NOT EXISTS stars(
  user_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE, ts INTEGER NOT NULL, PRIMARY KEY(user_id,repo_id));
CREATE INDEX IF NOT EXISTS stars_repo ON stars(repo_id);
CREATE TABLE IF NOT EXISTS releases(
  id INTEGER PRIMARY KEY, repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  tag TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', prerelease INTEGER NOT NULL DEFAULT 0,
  author_id INTEGER, author_name TEXT NOT NULL, author_kind TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(repo_id,tag));
`;

/** 既存の DB に後から足した列（CREATE TABLE IF NOT EXISTS では増えない） */
const COLUMNS: [table: string, col: string, def: string][] = [
  ["tokens", "scope", "TEXT NOT NULL DEFAULT ''"],
];
function migrate(d: DatabaseSync) {
  for (const [t, c, def] of COLUMNS) {
    const cols = d.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[];
    if (!cols.some((x) => x.name === c)) d.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);
  }
}

type G = typeof globalThis & { __kodomoDb?: DatabaseSync };

export function db(): DatabaseSync {
  const g = globalThis as G;
  if (!g.__kodomoDb) {
    fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
    const d = new DatabaseSync(DB_FILE);
    d.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    d.exec(SCHEMA);
    migrate(d);
    g.__kodomoDb = d;
  }
  return g.__kodomoDb;
}

type P = (string | number | null)[];
export const q = {
  get<T = Record<string, any>>(sql: string, ...p: P): T | undefined {
    return db().prepare(sql).get(...p) as T | undefined;
  },
  all<T = Record<string, any>>(sql: string, ...p: P): T[] {
    return db().prepare(sql).all(...p) as T[];
  },
  run(sql: string, ...p: P) {
    const r = db().prepare(sql).run(...p);
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  },
};

export function tx<T>(fn: () => T): T {
  const d = db();
  d.exec("BEGIN IMMEDIATE");
  try {
    const r = fn();
    d.exec("COMMIT");
    return r;
  } catch (e) {
    d.exec("ROLLBACK");
    throw e;
  }
}

export const now = () => Math.floor(Date.now() / 1000);

/** Issue と PR は GitHub と同じく番号を共有する（#N がどちらか一意に決まる） */
export function nextNumber(repoId: number): number {
  return q.get<{ n: number }>(
    "select max(coalesce((select max(number) from issues where repo_id=?1),0), coalesce((select max(number) from prs where repo_id=?1),0))+1 n", repoId)!.n;
}
