import type { Route } from "./api";
import { requireHuman } from "./auth";
import { ciRuns, triggerCi } from "./ci";
import { bad, forbidden } from "./errors";
import { getPr, syncPr } from "./prs";
import { accessLevel, WRITE } from "./perm";
import { mustRepo } from "./repos";
import { addKey, authorizedKeys, checkInternal, deleteKey, listKeys, sshBegin, sshEnd } from "./ssh";
import { createWebhook, deleteWebhook, listWebhooks, pingWebhook } from "./webhooks";

const S = "([^/]+)";
const N = "(\\d+)";

export const opsRoutes: Route[] = [
  ["GET", new RegExp(`^/repos/${S}/${S}/ci$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    return { json: ciRuns(r.id, c.url.searchParams.get("sha") ?? undefined) };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/ci$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    requireHuman(c.actor);
    if (accessLevel(r, c.actor) < WRITE) throw forbidden("書き込み権限が必要です");
    const sha = String(c.body.sha ?? "");
    if (!/^[0-9a-f]{40}$/.test(sha)) throw bad("40桁の sha が必要です");
    const id = triggerCi(r, sha);
    return { json: { started: id !== null, id }, to: `/r/${r.owner}/${r.name}/c/${sha}` };
  }],
  // フォークの PR は他人のコードを実行することになるため、人が明示的に実行する
  ["POST", new RegExp(`^/repos/${S}/${S}/pulls/${N}/ci$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    requireHuman(c.actor);
    if (accessLevel(r, c.actor) < WRITE) throw forbidden("書き込み権限が必要です");
    const pr = syncPr(getPr(r, Number(c.m[2])), r);
    const id = triggerCi(r, pr.head_sha);
    return { json: { started: id !== null, id }, to: `/r/${r.owner}/${r.name}/pulls/${pr.number}` };
  }],

  ["GET", new RegExp(`^/repos/${S}/${S}/webhooks$`), (c) => ({ json: listWebhooks(c.actor, mustRepo(c.m[0], c.m[1], c.actor)) })],
  ["POST", new RegExp(`^/repos/${S}/${S}/webhooks$`), async (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const id = await createWebhook(c.actor, r, c.body);
    return { json: { id }, status: 201, to: `/r/${r.owner}/${r.name}/settings` };
  }],
  ["DELETE", new RegExp(`^/repos/${S}/${S}/webhooks/${N}$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    deleteWebhook(c.actor, r, Number(c.m[2]));
    return { to: `/r/${r.owner}/${r.name}/settings` };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/webhooks/${N}/ping$`), async (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    return { json: await pingWebhook(c.actor, r, Number(c.m[2])) };
  }],

  ["GET", /^\/ssh-keys$/, (c) => ({ json: listKeys(c.actor) })],
  ["POST", /^\/ssh-keys$/, (c) => ({ json: addKey(c.actor, c.body), status: 201, to: "/settings" })],
  ["DELETE", new RegExp(`^/ssh-keys/${N}$`), (c) => { deleteKey(c.actor, Number(c.m[0])); return { to: "/settings" }; }],

  ["GET", /^\/internal\/authorized_keys$/, (c) => {
    checkInternal(c.req.headers.get("x-kodomo-internal"));
    return { text: authorizedKeys(c.url.searchParams.get("shell") ?? "kodomo-shell", c.url.searchParams.get("config") ?? "/etc/kodomo/shell.json") };
  }],
  ["POST", /^\/internal\/ssh\/begin$/, (c) => {
    checkInternal(c.req.headers.get("x-kodomo-internal"));
    return { json: sshBegin(Number(c.body.keyId), String(c.body.op ?? ""), String(c.body.repo ?? "")) };
  }],
  ["POST", /^\/internal\/ssh\/end$/, async (c) => {
    checkInternal(c.req.headers.get("x-kodomo-internal"));
    await sshEnd(String(c.body.id ?? ""));
    return { json: { ok: true } };
  }],
];
