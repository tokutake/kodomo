import { spawn } from "node:child_process";
import { REPOS_DIR } from "./config";
import { type Actor, actorFromHeaders } from "./auth";
import { afterPush, diffRefs } from "./events";
import { git } from "./gitx";
import { accessLevel, READ, type Repo, WRITE } from "./perm";
import { getRepo, repoDir } from "./repos";
import { HttpError } from "./errors";

const CHALLENGE = { "WWW-Authenticate": 'Basic realm="kodomo"' };
const text = (s: string, status: number, headers: Record<string, string> = {}) =>
  new Response(s + "\n", { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...headers } });

export function snapshotRefs(dir: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const l of git(dir, ["for-each-ref", "--format=%(refname) %(objectname)"]).out.split("\n")) {
    const [ref, sha] = l.split(" ");
    if (ref && !ref.startsWith("refs/pull/")) m.set(ref, sha);
  }
  return m;
}

export function runBackend(opts: {
  dir: string; repo: Repo; method: string; pathInfo: string; query: string; body: Buffer;
  headers: Headers; actor: Actor;
}): Promise<{ status: number; headers: Headers; payload: Buffer }> {
  const { repo, headers, actor } = opts;
  const env: Record<string, string> = {
    GIT_PROJECT_ROOT: REPOS_DIR, GIT_HTTP_EXPORT_ALL: "1",
    PATH_INFO: opts.pathInfo, REQUEST_METHOD: opts.method, QUERY_STRING: opts.query,
    CONTENT_TYPE: headers.get("content-type") ?? "", CONTENT_LENGTH: String(opts.body.length),
    REMOTE_ADDR: "127.0.0.1", PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/tmp",
    REMOTE_USER: actor.name, KODOMO_ACTOR: actor.name, KODOMO_ACTOR_KIND: actor.kind, KODOMO_REPO: `${repo.owner}/${repo.name}`,
  };
  const enc = headers.get("content-encoding");
  if (enc) env.HTTP_CONTENT_ENCODING = enc;
  const proto = headers.get("git-protocol");
  if (proto) env.GIT_PROTOCOL = proto;
  return new Promise((resolve) => {
    const p = spawn("git", ["http-backend"], { env: env as unknown as NodeJS.ProcessEnv, cwd: REPOS_DIR });
    const out: Buffer[] = [];
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", () => {});
    p.on("error", () => resolve({ status: 502, headers: new Headers(), payload: Buffer.from("bad gateway") }));
    p.on("close", () => {
      const stdout = Buffer.concat(out);
      let sep = stdout.indexOf("\r\n\r\n"), len = 4;
      if (sep < 0) { sep = stdout.indexOf("\n\n"); len = 2; }
      if (sep < 0) return resolve({ status: 502, headers: new Headers(), payload: Buffer.from("bad gateway") });
      let status = 200;
      const h = new Headers();
      for (const line of stdout.subarray(0, sep).toString().split(/\r?\n/)) {
        const i = line.indexOf(":");
        if (i < 0) continue;
        const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
        if (k.toLowerCase() === "status") status = parseInt(v, 10);
        else h.set(k, v);
      }
      resolve({ status, headers: h, payload: stdout.subarray(sep + len) });
    });
    p.stdin.on("error", () => {});
    p.stdin.end(opts.body);
  });
}

export async function handleGit(req: Request, path: string[]): Promise<Response> {
  if (path.length < 3 || path.some((s) => s === ".." || s === "." || s.includes("\0"))) return text("not found", 404);
  let actor: Actor;
  try {
    actor = actorFromHeaders(req.headers);
  } catch (e) {
    if (e instanceof HttpError) return text(e.message, e.status === 429 ? 429 : 401, CHALLENGE);
    throw e;
  }
  const url = new URL(req.url);
  const repo = getRepo(path[0], path[1]);
  const isWrite = url.searchParams.get("service") === "git-receive-pack" || path[path.length - 1] === "git-receive-pack";
  const lvl = repo ? accessLevel(repo, actor) : 0;
  if (!repo || lvl < (isWrite ? WRITE : READ)) {
    if (!actor.userId) return text("authentication required", 401, CHALLENGE);
    return repo && lvl >= READ ? text("write access required", 403) : text("not found", 404);
  }
  const dir = repoDir(repo);
  const body = Buffer.from(await req.arrayBuffer());
  const before = isWrite && req.method === "POST" ? snapshotRefs(dir) : null;
  const r = await runBackend({
    dir, repo, method: req.method, pathInfo: `/${repo.owner}/${repo.name}.git/${path.slice(2).join("/")}`,
    query: url.search.replace(/^\?/, ""), body, headers: req.headers, actor,
  });
  if (before) await afterPush(repo, actor, diffRefs(before, snapshotRefs(dir)));
  return new Response(req.method === "HEAD" ? null : new Uint8Array(r.payload), { status: r.status, headers: r.headers });
}
