import os from "node:os";
import path from "node:path";

export const REPOS_DIR = process.env.KODOMO_REPOS ?? path.join(os.homedir(), "kodomo-repos");
export const DATA_DIR = process.env.KODOMO_DATA ?? path.join(os.homedir(), "kodomo-data");
export const DB_FILE = process.env.KODOMO_DB ?? path.join(DATA_DIR, "kodomo.db");
export const DEFAULT_QUOTA_MB = Number(process.env.KODOMO_QUOTA_MB ?? 0);
export const ALLOW_PRIVATE_WEBHOOKS = process.env.KODOMO_ALLOW_PRIVATE_WEBHOOKS === "1";
export const INTERNAL_SECRET = process.env.KODOMO_INTERNAL_SECRET ?? "";
export const SECURE_COOKIE = process.env.KODOMO_SECURE_COOKIE === "1";
/** CI は任意のコマンドをこのサーバー上で実行する。明示的に許可したときだけ動く */
export const CI_ALLOWED = process.env.KODOMO_ALLOW_CI === "1";
