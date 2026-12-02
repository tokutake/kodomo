#!/usr/bin/env node
// 使い方: KODOMO_REPOS=... KODOMO_DATA=... node scripts/backup.mjs out.tar.gz
// DB は VACUUM INTO で一貫したコピーを取る。リポジトリは tar で固める
// （push の最中は一貫しないことがあるため、静かな時間帯に実行するか、サーバーを止めて実行する）。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const out = process.argv[2];
if (!out) { console.error("使い方: node scripts/backup.mjs <出力.tar.gz>"); process.exit(2); }
const REPOS = process.env.KODOMO_REPOS ?? path.join(os.homedir(), "kodomo-repos");
const DATA = process.env.KODOMO_DATA ?? path.join(os.homedir(), "kodomo-data");
const DB = process.env.KODOMO_DB ?? path.join(DATA, "kodomo.db");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kodomo-backup-"));
try {
  const db = new DatabaseSync(DB);
  db.exec(`VACUUM INTO '${path.join(tmp, "kodomo.db").replace(/'/g, "''")}'`);
  db.close();
  fs.mkdirSync(path.join(tmp, "repos"));
  if (fs.existsSync(REPOS)) spawnSync("cp", ["-a", `${REPOS}/.`, path.join(tmp, "repos")], { stdio: "inherit" });
  const t = spawnSync("tar", ["-czf", path.resolve(out), "-C", tmp, "kodomo.db", "repos"], { stdio: "inherit" });
  if (t.status !== 0) throw new Error("tar に失敗しました");
  fs.chmodSync(path.resolve(out), 0o600); // パスワードのハッシュを含むため
  console.log(`backup: ${path.resolve(out)}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
