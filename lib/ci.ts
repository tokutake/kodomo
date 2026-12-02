import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CI_ALLOWED } from "./config";
import { now, q } from "./db";
import { git } from "./gitx";
import { notify } from "./notify";
import type { Repo } from "./perm";
import { repoDir } from "./repos";

const MAX_PARALLEL = 2, CMD_TIMEOUT_MS = 120_000, MAX_OUTPUT = 20_000;
const queue: (() => Promise<void>)[] = [];
let running = 0;
function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    running++;
    queue.shift()!().catch(() => {}).finally(() => { running--; pump(); });
  }
}

/** リポジトリの .kodomo/checks（1行1コマンド、# はコメント）を読む */
export function readChecks(dir: string, sha: string): string[] | null {
  const r = git(dir, ["show", `${sha}:.kodomo/checks`]);
  if (r.code !== 0) return null;
  const cmds = r.out.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).slice(0, 20).map((l) => l.slice(0, 500));
  return cmds.length ? cmds : null;
}

export function triggerCi(repo: Repo, sha: string): number | null {
  if (!CI_ALLOWED || !repo.ci_enabled) return null;
  if (!/^[0-9a-f]{40}$/.test(sha)) return null;
  const dir = repoDir(repo);
  const checks = readChecks(dir, sha);
  if (!checks) return null;
  if (q.get("select 1 from ci_runs where repo_id=? and sha=? and status='running'", repo.id, sha)) return null;
  const id = q.run("insert into ci_runs(repo_id,sha,status,started_at) values(?,?,?,?)", repo.id, sha, "running", now()).id;
  queue.push(() => execute(id, repo, sha, checks));
  pump();
  return id;
}

function runOne(cmd: string, cwd: string, sha: string): Promise<{ code: number; out: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const p = spawn("sh", ["-c", cmd], {
      cwd, detached: true, stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH ?? "", HOME: cwd, CI: "1", KODOMO_SHA: sha, LANG: "C.UTF-8" } as unknown as NodeJS.ProcessEnv,
    });
    let out = "", timedOut = false;
    const add = (d: Buffer) => { if (out.length < MAX_OUTPUT) out += d.toString(); };
    p.stdout.on("data", add);
    p.stderr.on("data", add);
    const t = setTimeout(() => { timedOut = true; try { process.kill(-p.pid!, "SIGKILL"); } catch {} }, CMD_TIMEOUT_MS);
    p.on("close", (code) => { clearTimeout(t); resolve({ code: code ?? 1, out, timedOut }); });
    p.on("error", () => { clearTimeout(t); resolve({ code: 127, out, timedOut }); });
  });
}

async function execute(id: number, repo: Repo, sha: string, checks: string[]) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kodomo-ci-"));
  let status: "ok" | "fail" | "error" = "ok";
  let log = "";
  try {
    const ar = spawnSync("git", ["-C", repoDir(repo), "archive", "--format=tar", sha], { maxBuffer: 512 * 1024 * 1024 });
    if (ar.status !== 0) throw new Error("archive に失敗");
    const tr = spawnSync("tar", ["-x", "-C", tmp], { input: ar.stdout });
    if (tr.status !== 0) throw new Error("展開に失敗");
    for (const cmd of checks) {
      const r = await runOne(cmd, tmp, sha);
      log += `$ ${cmd}\n${r.out}${r.timedOut ? "\n[タイムアウト]" : ""}\n[exit ${r.code}]\n\n`;
      if (r.timedOut) { status = "error"; break; }
      if (r.code !== 0) { status = "fail"; break; }
    }
  } catch (e) {
    status = "error";
    log += `内部エラー: ${(e as Error).message}`;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  q.run("update ci_runs set status=?, output=?, finished_at=? where id=?", status, log.slice(-MAX_OUTPUT), now(), id);
  if (status !== "ok") {
    for (const p of q.all<{ author_id: number; number: number; title: string }>("select author_id,number,title from prs where repo_id=? and head_sha=? and state='open'", repo.id, sha))
      notify([p.author_id], `PR #${p.number} の CI が${status === "fail" ? "失敗" : "エラー"}しました`, `/r/${repo.owner}/${repo.name}/pulls/${p.number}`);
  }
}
export function ciRuns(repoId: number, sha?: string) {
  return q.all("select id,sha,status,started_at,finished_at,output from ci_runs where repo_id=?1 and (?2 is null or sha=?2) order by id desc limit 50", repoId, sha ?? null);
}
