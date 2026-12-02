import { spawn, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let passed = 0, failed = 0;

export function check(name, cond, extra = "") {
  if (cond) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${extra}`); }
}
export function summary(label) {
  console.log(`${label}: ${passed} passed, ${failed} failed`);
  return failed === 0;
}

export async function startServer(port, env = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kodomo-e2e-"));
  const e = {
    ...process.env, PORT: String(port), KODOMO_REPOS: `${tmp}/repos`, KODOMO_DATA: `${tmp}/data`,
    NODE_NO_WARNINGS: "1", ...env,
  };
  const p = spawn("node", ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: ROOT, env: e, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  p.stdout.on("data", (d) => (log += d));
  p.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 150; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/login`); if (r.ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  const base = `http://127.0.0.1:${port}`;
  const stop = () => { p.kill("SIGTERM"); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} };
  return { base, tmp, env: e, log: () => log, stop };
}

/** JSON API。auth は { token } | { user, password } | { cookie } */
export async function api(base, method, p, body, auth = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  else if (auth.user) headers.Authorization = "Basic " + Buffer.from(`${auth.user}:${auth.password}`).toString("base64");
  if (auth.cookie) { headers.Cookie = auth.cookie; headers.Origin = base; }
  const r = await fetch(base + "/api" + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, json: j, headers: r.headers };
}

export function gitEnv(home) {
  return { PATH: process.env.PATH, HOME: home, GIT_TERMINAL_PROMPT: "0", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", GIT_CONFIG_NOSYSTEM: "1" };
}
export function sh(cwd, args, env, input) {
  const r = spawnSync("git", args, { cwd, env, encoding: "utf8", input });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}
export function remoteUrl(base, cred, owner, name) {
  const u = new URL(base);
  const auth = cred ? `${encodeURIComponent(cred.user)}:${encodeURIComponent(cred.secret)}@` : "";
  return `http://${auth}${u.host}/git/${owner}/${name}.git`;
}
export function mkdtemp(prefix = "kodomo-w-") { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
export function cookieOf(res) {
  const sc = res.headers.get("set-cookie") ?? "";
  return sc.split(";")[0];
}
export { fs, path, execFileSync };
