import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const REPOS_DIR =
  process.env.KODOMO_REPOS ?? path.join(os.homedir(), "kodomo-repos");

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const SHA_RE = /^[0-9a-f]{7,40}$/;
const MAX_BUFFER = 256 * 1024 * 1024;

export type Check = { command: string; exit: number; tail?: string };
export type Note = { intent: string; checks?: Check[]; recorded_at?: string };

function git(repo: string, ...args: string[]) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: MAX_BUFFER });
  return { code: r.status ?? 1, out: r.stdout ?? "" };
}

export function repoPath(name: string): string | null {
  if (!NAME_RE.test(name)) return null;
  for (const c of [`${name}.git`, name]) {
    const p = path.join(REPOS_DIR, c);
    if (fs.existsSync(path.join(p, ".git")) || fs.existsSync(path.join(p, "HEAD"))) return p;
  }
  return null;
}

export function listRepos(): string[] {
  if (!fs.existsSync(REPOS_DIR)) return [];
  const bases = new Set(fs.readdirSync(REPOS_DIR).map((e) => e.replace(/\.git$/, "")));
  return [...bases].filter((n) => repoPath(n)).sort();
}

export function createRepo(raw: string): { status: number; message: string } {
  const name = raw.replace(/\.git$/, "");
  if (!NAME_RE.test(name))
    return { status: 400, message: "名前が不正です（英数字で始まり、英数字 . _ - のみ）" };
  const target = path.join(REPOS_DIR, `${name}.git`);
  if (fs.existsSync(target)) return { status: 409, message: "同じ名前のリポジトリがあります" };
  fs.mkdirSync(REPOS_DIR, { recursive: true });
  const r = spawnSync("git", ["init", "--bare", "-q", "-b", "main", target], { encoding: "utf8" });
  if (r.status !== 0) return { status: 500, message: r.stderr };
  // 認証なしのプッシュを受け付ける（試作。127.0.0.1 にのみ bind する前提）
  spawnSync("git", ["-C", target, "config", "http.receivepack", "true"]);
  return { status: 201, message: name };
}

export function readNote(repo: string, sha: string): Note | null {
  const { code, out } = git(repo, "notes", "--ref=kodomo", "show", sha);
  if (code !== 0) return null;
  try {
    return JSON.parse(out) as Note;
  } catch {
    return null;
  }
}

export function noteStatus(n: Note | null): "ok" | "fail" | "-" {
  const checks = n?.checks ?? [];
  if (!checks.length) return "-";
  return checks.every((c) => c.exit === 0) ? "ok" : "fail";
}

export type LogEntry = { full: string; short: string; subject: string; author: string };

export function log(repo: string, n = 50): LogEntry[] {
  const { code, out } = git(repo, "log", "-n", String(n), "--format=%H%x09%h%x09%s%x09%an");
  if (code !== 0) return [];
  return out.split("\n").filter(Boolean).map((l) => {
    const [full, short, subject, author] = l.split("\t");
    return { full, short, subject, author };
  });
}

export function branches(repo: string): string[] {
  return git(repo, "branch", "--format=%(refname:short)").out.split("\n").filter(Boolean);
}

export function commitDetail(repo: string, sha: string) {
  const { code, out } = git(repo, "rev-parse", "--verify", "--quiet", `${sha}^{commit}`);
  if (code !== 0) return null;
  const full = out.trim();
  const meta = git(repo, "show", "-s", "--no-color", "--format=%s%n%an <%ae>%n%ad", full).out.split("\n");
  let diff = git(repo, "show", "--no-color", "--format=", "--patch", full).out;
  if (diff.length > 200_000) diff = diff.slice(0, 200_000) + "\n... (省略)";
  return { full, subject: meta[0] ?? "", author: meta[1] ?? "", date: meta[2] ?? "", diff };
}

/** git http-backend を CGI として呼び、Response に変換する */
export function serveGit(req: Request, subpath: string, body: Buffer): Response {
  const url = new URL(req.url);
  const env: Record<string, string> = {
    GIT_PROJECT_ROOT: REPOS_DIR,
    GIT_HTTP_EXPORT_ALL: "1",
    PATH_INFO: "/" + subpath,
    REQUEST_METHOD: req.method,
    QUERY_STRING: url.search.replace(/^\?/, ""),
    CONTENT_TYPE: req.headers.get("content-type") ?? "",
    CONTENT_LENGTH: String(body.length),
    REMOTE_ADDR: "127.0.0.1",
    PATH: process.env.PATH ?? "",
  };
  const enc = req.headers.get("content-encoding");
  if (enc) env.HTTP_CONTENT_ENCODING = enc;
  const proto = req.headers.get("git-protocol");
  if (proto) env.GIT_PROTOCOL = proto;
  const r = spawnSync("git", ["http-backend"], { input: body, env: env as NodeJS.ProcessEnv, cwd: REPOS_DIR, maxBuffer: MAX_BUFFER });
  const stdout = r.stdout ?? Buffer.alloc(0);
  let sep = stdout.indexOf("\r\n\r\n");
  let sepLen = 4;
  if (sep < 0) { sep = stdout.indexOf("\n\n"); sepLen = 2; }
  if (sep < 0) return new Response("bad gateway", { status: 502 });
  const head = stdout.subarray(0, sep).toString();
  const payload = stdout.subarray(sep + sepLen);
  let status = 200;
  const headers = new Headers();
  for (const line of head.split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    if (k.toLowerCase() === "status") status = parseInt(v, 10);
    else headers.set(k, v);
  }
  return new Response(req.method === "HEAD" ? null : new Uint8Array(payload), { status, headers });
}
