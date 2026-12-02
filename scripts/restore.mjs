#!/usr/bin/env node
// 使い方: KODOMO_REPOS=... KODOMO_DATA=... node scripts/restore.mjs backup.tar.gz
// 復元先に既存のデータがあるときは中止する（上書きしない）。
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const arc = process.argv[2];
if (!arc) { console.error("使い方: node scripts/restore.mjs <backup.tar.gz>"); process.exit(2); }
const REPOS = process.env.KODOMO_REPOS ?? path.join(os.homedir(), "kodomo-repos");
const DATA = process.env.KODOMO_DATA ?? path.join(os.homedir(), "kodomo-data");
const DB = process.env.KODOMO_DB ?? path.join(DATA, "kodomo.db");
if (fs.existsSync(DB)) { console.error(`中止: ${DB} が既にあります`); process.exit(1); }
if (fs.existsSync(REPOS) && fs.readdirSync(REPOS).length) { console.error(`中止: ${REPOS} が空ではありません`); process.exit(1); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kodomo-restore-"));
try {
  if (spawnSync("tar", ["-xzf", path.resolve(arc), "-C", tmp], { stdio: "inherit" }).status !== 0) throw new Error("展開に失敗しました");
  if (!fs.existsSync(path.join(tmp, "kodomo.db"))) throw new Error("kodomo.db が含まれていません");
  fs.mkdirSync(path.dirname(DB), { recursive: true });
  fs.mkdirSync(REPOS, { recursive: true });
  fs.copyFileSync(path.join(tmp, "kodomo.db"), DB);
  spawnSync("cp", ["-a", `${path.join(tmp, "repos")}/.`, REPOS], { stdio: "inherit" });
  console.log(`restore: ${DB} と ${REPOS} に復元しました`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
