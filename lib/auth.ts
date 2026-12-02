import crypto from "node:crypto";
import { bad, forbidden, HttpError } from "./errors";
import { now, q, tx } from "./db";

export type ActorKind = "human" | "agent" | "anon";
export type Actor = {
  userId: number | null;
  name: string;
  kind: ActorKind;
  via: "session" | "token" | "basic" | "internal" | "none";
  tokenId?: number;
  /** リポジトリを限定したトークンの対象（repo id）。未設定なら全リポジトリ */
  scope?: number[];
};
export const ANON: Actor = { userId: null, name: "anonymous", kind: "anon", via: "none" };
export const SESSION_COOKIE = "kodomo_session";
const SESSION_DAYS = 30;

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const rand = (n = 32) => crypto.randomBytes(n).toString("base64url");

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
const RESERVED = new Set(["api", "git", "login", "signup", "new", "settings", "admin", "r", "u", "search", "notifications"]);

export function hashPw(pw: string): string {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64);
  return `s1$${salt.toString("hex")}$${h.toString("hex")}`;
}
const DUMMY = hashPw("dummy-password-for-timing");
export function checkPw(pw: string, stored: string): boolean {
  const [v, s, h] = stored.split("$");
  if (v !== "s1" || !s || !h) return false;
  const hh = crypto.scryptSync(pw, Buffer.from(s, "hex"), 64);
  return crypto.timingSafeEqual(hh, Buffer.from(h, "hex"));
}

// ログイン試行の制限（メモリ内。再起動で消える）
const fails = new Map<string, { n: number; until: number }>();
function throttle(key: string) {
  const f = fails.get(key.toLowerCase());
  if (f && f.n >= 5 && f.until > Date.now())
    throw new HttpError(429, "試行回数が多すぎます。しばらく待ってください");
}
function failed(key: string) {
  const k = key.toLowerCase();
  const f = fails.get(k);
  fails.set(k, { n: (f && f.until > Date.now() ? f.n : 0) + 1, until: Date.now() + 5 * 60_000 });
}

export function validateName(name: string, what = "名前") {
  if (!NAME_RE.test(name) || RESERVED.has(name.toLowerCase()))
    throw bad(`${what}が不正です（英数字で始まり、英数字 _ - のみ、39文字まで。予約語は不可）`);
}

export function signup(name: string, password: string) {
  validateName(name, "ユーザー名");
  if (password.length < 8) throw bad("パスワードは8文字以上にしてください");
  if (q.get("select 1 from accounts where name=?", name)) throw new HttpError(409, "その名前は使われています");
  const id = q.run("insert into accounts(name,kind,pw,created_at) values(?,?,?,?)", name, "user", hashPw(password), now()).id;
  return { id, name };
}

export function verifyLogin(name: string, password: string): { id: number; name: string } {
  throttle(name);
  const u = q.get<{ id: number; name: string; pw: string }>("select id,name,pw from accounts where name=? and kind='user'", name);
  const ok = checkPw(password, u?.pw ?? DUMMY) && !!u;
  if (!ok) {
    failed(name);
    throw new HttpError(401, "ユーザー名またはパスワードが違います");
  }
  fails.delete(name.toLowerCase());
  return { id: u!.id, name: u!.name };
}

export function createSession(userId: number): string {
  const t = rand();
  q.run("delete from sessions where expires < ?", now());
  q.run("insert into sessions(hash,user_id,expires) values(?,?,?)", sha(t), userId, now() + SESSION_DAYS * 86400);
  return t;
}
export function destroySession(token: string) {
  q.run("delete from sessions where hash=?", sha(token));
}

/** "alice/app, alice/lib" や ["alice/app"] を repo id の一覧にする。権限の確認は呼び出し側で */
export function parseScope(v: unknown): string[] {
  const xs = Array.isArray(v) ? v.map(String) : String(v ?? "").split(/[\s,]+/);
  return [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
}

export function createToken(actor: Actor, name: string, kind: "human" | "agent", repoIds: number[] = []) {
  if (actor.kind !== "human" || !actor.userId) throw forbidden("トークンの発行は人のログイン状態で行います");
  if (actor.via === "token") throw forbidden("トークンでトークンは発行できません。パスワードかセッションで認証してください");
  if (!name.trim()) throw bad("トークンの名前が必要です");
  if (repoIds.length > 50) throw bad("対象リポジトリは50個までです");
  const t = "kdm_" + rand(32);
  const scope = repoIds.length ? `,${repoIds.join(",")},` : "";
  q.run("insert into tokens(user_id,name,hash,kind,created_at,scope) values(?,?,?,?,?,?)", actor.userId, name.trim().slice(0, 80), sha(t), kind, now(), scope);
  return t;
}
export function listTokens(actor: Actor) {
  return q.all<{ id: number; name: string; kind: string; created_at: number; last_used: number | null; scope: string }>(
    "select id,name,kind,created_at,last_used,scope from tokens where user_id=? order by id", actor.userId!).map((t) => ({
    ...t,
    repos: t.scope ? t.scope.split(",").filter(Boolean).map((id) => q.get<{ n: string }>("select a.name||'/'||r.name n from repos r join accounts a on a.id=r.owner_id where r.id=?", Number(id))?.n ?? "（削除済み）") : null,
    scope: undefined,
  }));
}
/** リポジトリを限定したトークンでは、アカウント全体に関わる操作（作成・フォーク・組織）をさせない */
export function requireUnscoped(a: Actor) {
  if (a.scope) throw forbidden("リポジトリを限定したトークンでは、この操作はできません");
}
export function deleteToken(actor: Actor, id: number) {
  if (actor.kind !== "human") throw forbidden();
  q.run("delete from tokens where id=? and user_id=?", id, actor.userId!);
}

function userName(id: number): string {
  return q.get<{ name: string }>("select name from accounts where id=?", id)?.name ?? "?";
}

function fromToken(t: string): Actor | null {
  const row = q.get<{ id: number; user_id: number; kind: "human" | "agent"; scope: string }>("select id,user_id,kind,scope from tokens where hash=?", sha(t));
  if (!row) return null;
  q.run("update tokens set last_used=? where id=?", now(), row.id);
  const a: Actor = { userId: row.user_id, name: userName(row.user_id), kind: row.kind, via: "token", tokenId: row.id };
  if (row.scope) a.scope = row.scope.split(",").filter(Boolean).map(Number);
  return a;
}

export function parseCookies(h: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of (h ?? "").split(";")) {
    const i = p.indexOf("=");
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return out;
}

/** 認証の優先順: Bearer → Basic → セッションCookie。失敗した資格情報は匿名扱いにせず 401 */
export function actorFromHeaders(h: Headers): Actor {
  const auth = h.get("authorization") ?? "";
  if (/^bearer /i.test(auth)) {
    const a = fromToken(auth.slice(7).trim());
    if (!a) throw new HttpError(401, "トークンが無効です");
    return a;
  }
  if (/^basic /i.test(auth)) {
    const [user, ...rest] = Buffer.from(auth.slice(6).trim(), "base64").toString().split(":");
    const secret = rest.join(":");
    if (secret.startsWith("kdm_")) {
      const a = fromToken(secret);
      if (!a) throw new HttpError(401, "トークンが無効です");
      return a;
    }
    const u = verifyLogin(user, secret);
    return { userId: u.id, name: u.name, kind: "human", via: "basic" };
  }
  const c = parseCookies(h.get("cookie"))[SESSION_COOKIE];
  if (c) {
    const s = q.get<{ user_id: number }>("select user_id from sessions where hash=? and expires>?", sha(c), now());
    if (s) return { userId: s.user_id, name: userName(s.user_id), kind: "human", via: "session" };
  }
  return ANON;
}

/** Cookie認証の状態変更リクエストは同一オリジンのみ許可 */
export function csrfOk(req: Request, actor: Actor): boolean {
  if (actor.via !== "session" || ["GET", "HEAD", "OPTIONS"].includes(req.method)) return true;
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  const site = req.headers.get("sec-fetch-site");
  return site === "same-origin" || site === "none";
}

export function requireLogin(a: Actor) {
  if (!a.userId) throw new HttpError(401, "ログインが必要です");
}
export function requireHuman(a: Actor, msg = "この操作は人のみ可能です（AI エージェントのトークンでは実行できません）") {
  requireLogin(a);
  if (a.kind !== "human") throw forbidden(msg);
}
export { tx };
