import type { Route } from "./api";
import { auditForRepo } from "./audit";
import {
  createSession, createToken, parseScope, deleteToken, destroySession, listTokens, parseCookies, requireHuman, requireLogin,
  SESSION_COOKIE, signup, verifyLogin,
} from "./auth";
import { SECURE_COOKIE } from "./config";
import { bad } from "./errors";
import { accessLevel, READ, requireAdmin } from "./perm";
import {
  addCollaborator, addProtection, getRepo, createOrg, createRepo, deleteRepo, forkRepo, listCollaborators, listProtection,
  listRepos, mustRepo, removeCollaborator, removeOrgMember, removeProtection, renameRepo, type Repo, setOrgMember,
  updateSettings,
} from "./repos";

const cookie = (v: string, maxAge: number) =>
  `${SESSION_COOKIE}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${SECURE_COOKIE ? "; Secure" : ""}`;
const S = "([^/]+)";
const pubRepo = (r: Repo) => ({
  owner: r.owner, name: r.name, description: r.description, visibility: r.visibility, default_branch: r.default_branch,
  fork: r.fork_of !== null, require_checks: !!r.require_checks, required_approvals: r.required_approvals,
  ci_enabled: !!r.ci_enabled, quota_mb: r.quota_mb,
});
export const repoUrl = (r: { owner: string; name: string }) => `/r/${r.owner}/${r.name}`;

export const coreRoutes: Route[] = [
  ["POST", /^\/users$/, (c) => {
    const u = signup(String(c.body.name ?? ""), String(c.body.password ?? ""));
    return { json: { name: u.name }, status: 201, cookie: [cookie(createSession(u.id), 30 * 86400)], to: "/" };
  }],
  ["POST", /^\/login$/, (c) => {
    const u = verifyLogin(String(c.body.name ?? ""), String(c.body.password ?? ""));
    return { json: { name: u.name }, cookie: [cookie(createSession(u.id), 30 * 86400)], to: "/" };
  }],
  ["POST", /^\/logout$/, (c) => {
    const t = parseCookies(c.req.headers.get("cookie"))[SESSION_COOKIE];
    if (t) destroySession(t);
    return { cookie: [cookie("", 0)], to: "/" };
  }],
  ["GET", /^\/me$/, (c) => { requireLogin(c.actor); return { json: { name: c.actor.name, kind: c.actor.kind } }; }],

  ["POST", /^\/tokens$/, (c) => {
    const kind = c.body.kind === "agent" ? "agent" : "human";
    const ids = parseScope(c.body.repos).map((full) => {
      const [o, n] = full.split("/");
      const r = o && n ? getRepo(o, n) : undefined;
      // 自分が読めるリポジトリだけを対象にできる（読めないものは存在を明かさない）
      if (!r || accessLevel(r, c.actor) < READ) throw bad(`リポジトリ ${full} が見つかりません`);
      return r.id;
    });
    const t = createToken(c.actor, String(c.body.name ?? ""), kind, ids);
    // 発行直後の1回だけ表示する
    return c.form ? { text: `トークン（再表示できません。今すぐ保存してください）:\n${t}\n`, status: 201 } : { json: { token: t, kind, repos: ids.length ? parseScope(c.body.repos) : null }, status: 201 };
  }],
  ["GET", /^\/tokens$/, (c) => { requireHuman(c.actor); return { json: listTokens(c.actor) }; }],
  ["DELETE", new RegExp(`^/tokens/${S}$`), (c) => { deleteToken(c.actor, Number(c.m[0])); return { to: "/settings" }; }],

  ["POST", /^\/orgs$/, (c) => { const o = createOrg(c.actor, String(c.body.name ?? "")); return { json: o, status: 201, to: `/u/${o.name}` }; }],
  ["POST", new RegExp(`^/orgs/${S}/members$`), (c) => {
    setOrgMember(c.actor, c.m[0], String(c.body.user ?? ""), String(c.body.role ?? "member"));
    return { to: `/u/${c.m[0]}` };
  }],
  ["DELETE", new RegExp(`^/orgs/${S}/members/${S}$`), (c) => { removeOrgMember(c.actor, c.m[0], c.m[1]); return { to: `/u/${c.m[0]}` }; }],

  ["GET", /^\/repos$/, (c) => ({
    json: listRepos(c.actor, { owner: c.url.searchParams.get("owner") ?? undefined, query: c.url.searchParams.get("q") ?? undefined }).map(pubRepo),
  })],
  ["POST", /^\/repos$/, (c) => {
    const r = createRepo(c.actor, { owner: c.body.owner, name: String(c.body.name ?? ""), description: c.body.description, visibility: c.body.visibility });
    return { json: pubRepo(r), status: 201, to: repoUrl(r) };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}$`), (c) => ({ json: pubRepo(mustRepo(c.m[0], c.m[1], c.actor)) })],
  ["PATCH", new RegExp(`^/repos/${S}/${S}$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const n = updateSettings(c.actor, r, c.body);
    return { json: pubRepo(n), to: `${repoUrl(n)}/settings` };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/rename$`), (c) => {
    const n = renameRepo(c.actor, mustRepo(c.m[0], c.m[1], c.actor), String(c.body.name ?? ""));
    return { json: pubRepo(n), to: `${repoUrl(n)}/settings` };
  }],
  ["DELETE", new RegExp(`^/repos/${S}/${S}$`), (c) => {
    deleteRepo(c.actor, mustRepo(c.m[0], c.m[1], c.actor), String(c.body.confirm ?? ""));
    return { to: "/" };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/fork$`), (c) => {
    const f = forkRepo(c.actor, mustRepo(c.m[0], c.m[1], c.actor), { owner: c.body.owner, name: c.body.name });
    return { json: pubRepo(f), status: 201, to: repoUrl(f) };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/collaborators$`), (c) => ({ json: listCollaborators(mustRepo(c.m[0], c.m[1], c.actor)) })],
  ["POST", new RegExp(`^/repos/${S}/${S}/collaborators$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    addCollaborator(c.actor, r, String(c.body.user ?? ""), String(c.body.role ?? "read"));
    return { to: `${repoUrl(r)}/settings` };
  }],
  ["DELETE", new RegExp(`^/repos/${S}/${S}/collaborators/${S}$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    removeCollaborator(c.actor, r, c.m[2]);
    return { to: `${repoUrl(r)}/settings` };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/protection$`), (c) => ({ json: listProtection(mustRepo(c.m[0], c.m[1], c.actor)) })],
  ["POST", new RegExp(`^/repos/${S}/${S}/protection$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    addProtection(c.actor, r, String(c.body.pattern ?? ""));
    return { to: `${repoUrl(r)}/settings` };
  }],
  ["DELETE", new RegExp(`^/repos/${S}/${S}/protection$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    removeProtection(c.actor, r, String(c.body.pattern ?? ""));
    return { to: `${repoUrl(r)}/settings` };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/audit$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    requireAdmin(r, c.actor);
    return { json: auditForRepo(r.id) };
  }],
];
export { bad };
