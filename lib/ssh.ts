import crypto from "node:crypto";
import { audit } from "./audit";
import { type Actor, requireHuman } from "./auth";
import { INTERNAL_SECRET } from "./config";
import { now, q } from "./db";
import { bad, forbidden, HttpError, notFound } from "./errors";
import { afterPush, diffRefs } from "./events";
import { snapshotRefs } from "./githttp";
import { accessLevel, READ, WRITE } from "./perm";
import { getRepo, repoDir } from "./repos";

const KEY_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521|sk-ssh-ed25519@openssh\.com) ([A-Za-z0-9+/]+=*)( [^\r\n]*)?$/;

export function fingerprint(b64: string): string {
  return "SHA256:" + crypto.createHash("sha256").update(Buffer.from(b64, "base64")).digest("base64").replace(/=+$/, "");
}

export function addKey(actor: Actor, a: { title?: string; key?: string; kind?: string }) {
  requireHuman(actor);
  if (actor.via === "token") throw forbidden("トークンでは鍵を登録できません。パスワードかセッションで認証してください");
  const key = String(a.key ?? "").trim();
  const m = KEY_RE.exec(key);
  if (!m) throw bad("公開鍵の形式が不正です（ssh-ed25519 / ssh-rsa / ecdsa-sha2-* の1行）");
  if (!Buffer.from(m[2], "base64").length) throw bad("公開鍵が不正です");
  const title = String(a.title ?? "").trim() || (m[3] ?? "").trim() || "key";
  if (q.get<{ n: number }>("select count(*) n from ssh_keys where user_id=?", actor.userId!)!.n >= 20) throw bad("登録できる鍵は20個までです");
  const fp = fingerprint(m[2]);
  if (q.get("select 1 from ssh_keys where fingerprint=?", fp)) throw new HttpError(409, "この鍵は登録済みです");
  const kind = a.kind === "agent" ? "agent" : "human";
  const id = q.run("insert into ssh_keys(user_id,title,key,fingerprint,kind,created_at) values(?,?,?,?,?,?)", actor.userId!, title.slice(0, 80), `${m[1]} ${m[2]}`, fp, kind, now()).id;
  audit(actor, "ssh_key.add", null, `${fp} ${kind}`);
  return { id, fingerprint: fp, kind };
}
export function listKeys(actor: Actor) {
  requireHuman(actor);
  return q.all("select id,title,fingerprint,kind,created_at from ssh_keys where user_id=? order by id", actor.userId!);
}
export function deleteKey(actor: Actor, id: number) {
  requireHuman(actor);
  q.run("delete from ssh_keys where id=? and user_id=?", id, actor.userId!);
  audit(actor, "ssh_key.delete", null, String(id));
}

// ---- sshd の forced command から呼ばれる内部 API ----
export function checkInternal(secretHeader: string | null) {
  if (!INTERNAL_SECRET) throw notFound();
  const a = Buffer.from(secretHeader ?? ""), b = Buffer.from(INTERNAL_SECRET);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, "認証に失敗しました");
}

/** AuthorizedKeysCommand 用の出力。鍵ごとに forced command を付ける */
export function authorizedKeys(shellPath: string, configPath: string): string {
  return q.all<{ id: number; key: string }>("select id,key from ssh_keys order by id")
    .map((k) => `command="${shellPath} ${k.id} ${configPath}",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty ${k.key}`)
    .join("\n") + "\n";
}

const sessions = new Map<string, { repoId: number; actor: Actor; before: Map<string, string>; write: boolean }>();

export function sshBegin(keyId: number, op: string, repoSpec: string) {
  const k = q.get<{ user_id: number; kind: "human" | "agent" }>("select user_id,kind from ssh_keys where id=?", keyId);
  if (!k) throw new HttpError(401, "鍵が見つかりません");
  const name = q.get<{ name: string }>("select name from accounts where id=?", k.user_id)!.name;
  const actor: Actor = { userId: k.user_id, name, kind: k.kind, via: "token" };
  const [o, n] = repoSpec.replace(/\.git$/, "").split("/");
  const repo = o && n ? getRepo(o, n) : undefined;
  const write = op === "git-receive-pack";
  if (!["git-upload-pack", "git-receive-pack"].includes(op)) throw bad("対応していないコマンドです");
  const lvl = repo ? accessLevel(repo, actor) : 0;
  if (!repo || lvl < READ) throw notFound("リポジトリが見つかりません");
  if (write && lvl < WRITE) throw forbidden("書き込み権限がありません");
  const dir = repoDir(repo);
  const id = crypto.randomBytes(12).toString("hex");
  if (write) sessions.set(id, { repoId: repo.id, actor, before: snapshotRefs(dir), write });
  return { id, dir, actor: { name, kind: k.kind }, repo: `${repo.owner}/${repo.name}` };
}
export async function sshEnd(id: string) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  const repo = q.get<{ id: number }>("select id from repos where id=?", s.repoId);
  if (!repo) return;
  const r = (await import("./repos")).getRepoById(s.repoId);
  if (r) await afterPush(r, s.actor, diffRefs(s.before, snapshotRefs(repoDir(r))));
}
