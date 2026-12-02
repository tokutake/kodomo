#!/usr/bin/env node
// sshd の forced command。git の転送だけを許可し、認可と事後処理は kodomo サーバーに問い合わせる。
//   authorized_keys: command="/path/bin/kodomo-shell.mjs <keyId> /etc/kodomo/shell.json",no-pty,... <公開鍵>
//   shell.json: {"url":"http://127.0.0.1:8000","secret":"<KODOMO_INTERNAL_SECRET>"}
import { spawn } from "node:child_process";
import fs from "node:fs";

const [keyId, cfgPath] = process.argv.slice(2);
const die = (m) => { console.error(`kodomo: ${m}`); process.exit(1); };
let cfg;
try { cfg = JSON.parse(fs.readFileSync(cfgPath || "/etc/kodomo/shell.json", "utf8")); } catch { die("設定ファイルを読めません"); }

const cmd = process.env.SSH_ORIGINAL_COMMAND || "";
const m = /^(git-upload-pack|git-receive-pack) '\/?([A-Za-z0-9_-]+\/[A-Za-z0-9._-]+?)(?:\.git)?\/?'$/.exec(cmd);
if (!m) die("許可されていないコマンドです（git の転送のみ使えます）");

async function call(path, body) {
  const r = await fetch(cfg.url + "/api" + path, { method: "POST", headers: { "content-type": "application/json", "x-kodomo-internal": cfg.secret }, body: JSON.stringify(body) });
  let j = {};
  try { j = await r.json(); } catch {}
  return { ok: r.ok, status: r.status, json: j };
}

const b = await call("/internal/ssh/begin", { keyId: Number(keyId), op: m[1], repo: m[2] });
if (!b.ok) die(b.json.error || `拒否されました (${b.status})`);
const sub = m[1].replace("git-", "");
const child = spawn("git", [sub, b.json.dir], {
  stdio: "inherit",
  env: { PATH: process.env.PATH, HOME: process.env.HOME || "/tmp", KODOMO_ACTOR: b.json.actor.name, KODOMO_ACTOR_KIND: b.json.actor.kind, KODOMO_REPO: b.json.repo },
});
child.on("close", async (code) => {
  if (m[1] === "git-receive-pack") await call("/internal/ssh/end", { id: b.json.id }).catch(() => {});
  process.exit(code ?? 1);
});
