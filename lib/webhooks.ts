import crypto from "node:crypto";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { audit } from "./audit";
import type { Actor } from "./auth";
import { ALLOW_PRIVATE_WEBHOOKS } from "./config";
import { q } from "./db";
import { bad, notFound } from "./errors";
import type { Repo } from "./perm";
import { requireAdmin } from "./perm";

export const EVENTS = ["push", "pull_request", "issues", "release"];
const SYSTEM: Actor = { userId: null, name: "system", kind: "human", via: "none" };

export function isPrivateAddr(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const l = ip.toLowerCase();
  if (l === "::" || l === "::1") return true;
  // IPv4 射影アドレス（::ffff:a.b.c.d と ::ffff:7f00:1 の両方の表記）
  const mapped = /^::ffff:(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(l);
  if (mapped) {
    if (mapped[1]) return isPrivateAddr(mapped[1]);
    const hi = parseInt(mapped[2], 16), lo = parseInt(mapped[3], 16);
    return isPrivateAddr(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  if (l.startsWith("::ffff:")) return true; // 想定外の表記は安全側に倒す
  if (l.startsWith("64:ff9b:")) return true; // NAT64 は内部アドレスへ到達しうる
  return /^f[cd]/.test(l) || /^fe[89ab]/.test(l) || /^ff/.test(l);
}

/** 接続に使うアドレスを検証する lookup。DNS リバインディングを避けるため、検証した結果で接続する */
function safeLookup(hostname: string, options: any, cb: any) {
  dns.lookup(hostname, { all: true }, (err, addrs) => {
    if (err) return cb(err);
    if (!ALLOW_PRIVATE_WEBHOOKS && addrs.some((a) => isPrivateAddr(a.address))) return cb(new Error("プライベートアドレスには送信できません"));
    if (options?.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}

export async function checkUrl(raw: string): Promise<URL> {
  let u: URL;
  try { u = new URL(raw); } catch { throw bad("URL が不正です"); }
  if (!["http:", "https:"].includes(u.protocol)) throw bad("http / https のみ指定できます");
  if (u.username || u.password) throw bad("URL に認証情報を含めないでください");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.promises.lookup(host, { all: true }).catch(() => { throw bad("ホスト名を解決できません"); });
  if (!ALLOW_PRIVATE_WEBHOOKS && addrs.some((a) => isPrivateAddr(a.address))) throw bad("プライベートアドレス・ローカルホストには送信できません");
  return u;
}

export function deliver(h: { url: string; secret: string }, event: string, payload: unknown): Promise<{ status?: number; error?: string }> {
  const body = JSON.stringify({ event, payload, ts: new Date().toISOString() });
  const u = new URL(h.url);
  const headers: Record<string, string> = { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)), "X-Kodomo-Event": event, "User-Agent": "kodomo-webhook" };
  if (h.secret) headers["X-Kodomo-Signature"] = "sha256=" + crypto.createHmac("sha256", h.secret).update(body).digest("hex");
  return new Promise((resolve) => {
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request({ protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ""), port: u.port || undefined, path: u.pathname + u.search, method: "POST", headers, lookup: safeLookup as any, timeout: 5000 }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode }));
    });
    req.on("timeout", () => { req.destroy(new Error("タイムアウト")); });
    req.on("error", (e) => resolve({ error: e.message }));
    req.end(body);
  });
}

type Hook = { id: number; repo_id: number; url: string; secret: string; events: string };
export function emit(repo: Repo, event: string, payload: unknown) {
  const hooks = q.all<Hook>("select * from webhooks where repo_id=?", repo.id).filter((h) => h.events.split(",").includes(event));
  for (const h of hooks) {
    deliver(h, event, { repo: `${repo.owner}/${repo.name}`, ...(payload as object) }).then((r) => {
      if (r.error || (r.status ?? 0) >= 400) audit(SYSTEM, "webhook.fail", repo, `${h.url} ${r.error ?? r.status}`);
    });
  }
}

export async function createWebhook(actor: Actor, repo: Repo, a: { url?: string; secret?: string; events?: string }) {
  requireAdmin(repo, actor);
  const u = await checkUrl(String(a.url ?? ""));
  const evs = (a.events ? String(a.events).split(",") : EVENTS).map((s) => s.trim()).filter(Boolean);
  if (!evs.length || evs.some((e) => !EVENTS.includes(e))) throw bad(`events は ${EVENTS.join(", ")} から選んでください`);
  if (q.get<{ n: number }>("select count(*) n from webhooks where repo_id=?", repo.id)!.n >= 10) throw bad("Webhook は10個までです");
  const id = q.run("insert into webhooks(repo_id,url,secret,events) values(?,?,?,?)", repo.id, u.toString(), String(a.secret ?? "").slice(0, 200), evs.join(",")).id;
  audit(actor, "webhook.create", repo, u.toString());
  return id;
}
export function listWebhooks(actor: Actor, repo: Repo) {
  requireAdmin(repo, actor);
  return q.all<{ id: number; url: string; events: string; has_secret: number }>("select id,url,events,(secret<>'') has_secret from webhooks where repo_id=?", repo.id);
}
export function deleteWebhook(actor: Actor, repo: Repo, id: number) {
  requireAdmin(repo, actor);
  q.run("delete from webhooks where id=? and repo_id=?", id, repo.id);
  audit(actor, "webhook.delete", repo, String(id));
}
export async function pingWebhook(actor: Actor, repo: Repo, id: number) {
  requireAdmin(repo, actor);
  const h = q.get<Hook>("select * from webhooks where id=? and repo_id=?", id, repo.id);
  if (!h) throw notFound("Webhook が見つかりません");
  return deliver(h, "ping", { repo: `${repo.owner}/${repo.name}`, zen: "kodomo" });
}
