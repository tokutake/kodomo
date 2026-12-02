import fs from "node:fs";
import path from "node:path";
import { audit } from "./audit";
import { type Actor, requireHuman, requireLogin, requireUnscoped, validateName } from "./auth";
import { CI_ALLOWED, DEFAULT_QUOTA_MB, REPOS_DIR } from "./config";
import { now, q, tx } from "./db";
import { bad, conflict, forbidden, notFound } from "./errors";
import { git, validRef } from "./gitx";
import { PRE_RECEIVE } from "./hook";
import { seedLabels } from "./labels";
import { ADMIN, accessLevel, READ, type Repo, requireAdmin, requireRead } from "./perm";

export type { Repo };
export const REPO_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const PATTERN_RE = /^[A-Za-z0-9._\/*?-]{1,100}$/;

export function getRepo(owner: string, name: string): Repo | undefined {
  return q.get<Repo>(
    "select r.*, a.name as owner from repos r join accounts a on a.id=r.owner_id where a.name=? and r.name=?",
    owner, name.replace(/\.git$/, ""),
  );
}
export function getRepoById(id: number): Repo | undefined {
  return q.get<Repo>("select r.*, a.name as owner from repos r join accounts a on a.id=r.owner_id where r.id=?", id);
}
export function mustRepo(owner: string, name: string, actor: Actor): Repo {
  const r = getRepo(owner, name);
  if (!r) throw notFound("リポジトリが見つかりません");
  requireRead(r, actor);
  return r;
}
export function repoDir(r: Repo): string {
  const dir = path.join(REPOS_DIR, r.owner, `${r.name}.git`);
  if (!dir.startsWith(REPOS_DIR + path.sep)) throw new Error("不正なパス");
  return dir;
}

export function effectiveQuota(r: Repo): number {
  const a = r.quota_mb, b = DEFAULT_QUOTA_MB;
  if (a > 0 && b > 0) return Math.min(a, b);
  return a > 0 ? a : b;
}

export function configureRepoDir(dir: string) {
  for (const [k, v] of [
    ["receive.denyNonFastForwards", "true"], ["receive.denyDeletes", "false"],
    ["http.receivepack", "true"], ["receive.fsckObjects", "true"], ["core.logAllRefUpdates", "false"],
  ]) git(dir, ["config", k, v]);
  fs.mkdirSync(path.join(dir, "hooks"), { recursive: true });
  const hook = path.join(dir, "hooks", "pre-receive");
  fs.writeFileSync(hook, PRE_RECEIVE, { mode: 0o755 });
}

/** DB の保護設定・容量をリポジトリの git config に反映（フックが読む） */
export function syncGitConfig(r: Repo) {
  const dir = repoDir(r);
  git(dir, ["config", "--unset-all", "kodomo.protected"]);
  for (const p of q.all<{ pattern: string }>("select pattern from protected_branches where repo_id=?", r.id))
    git(dir, ["config", "--add", "kodomo.protected", p.pattern]);
  git(dir, ["config", "kodomo.quotaMb", String(effectiveQuota(r))]);
  git(dir, ["symbolic-ref", "HEAD", `refs/heads/${r.default_branch}`]);
}

function ownerFor(actor: Actor, ownerName: string): { id: number; name: string } {
  requireHuman(actor);
  requireUnscoped(actor);
  const o = q.get<{ id: number; name: string; kind: string }>("select id,name,kind from accounts where name=?", ownerName);
  if (!o) throw notFound("オーナーが見つかりません");
  if (o.kind === "user") {
    if (o.id !== actor.userId) throw forbidden("他人の名前でリポジトリは作れません");
  } else {
    const m = q.get<{ role: string }>("select role from org_members where org_id=? and user_id=?", o.id, actor.userId!);
    if (m?.role !== "owner") throw forbidden("組織のオーナーのみ作成できます");
  }
  return o;
}

export function createRepo(actor: Actor, a: { owner?: string; name: string; description?: string; visibility?: string }): Repo {
  requireHuman(actor);
  const ownerName = a.owner || actor.name;
  const o = ownerFor(actor, ownerName);
  if (!REPO_NAME_RE.test(a.name) || a.name.endsWith(".git")) throw bad("リポジトリ名が不正です（英数字で始まり、英数字 . _ - のみ）");
  const vis = a.visibility === "public" ? "public" : "private";
  if (q.get("select 1 from repos where owner_id=? and name=?", o.id, a.name)) throw conflict("同じ名前のリポジトリがあります");
  const dir = path.join(REPOS_DIR, o.name, `${a.name}.git`);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const init = git(path.dirname(dir), ["init", "--bare", "-q", "-b", "main", dir]);
  if (init.code !== 0) throw new Error(init.err);
  configureRepoDir(dir);
  const id = tx(() => {
    const id = q.run("insert into repos(owner_id,name,description,visibility,created_at) values(?,?,?,?,?)", o.id, a.name, (a.description ?? "").slice(0, 500), vis, now()).id;
    q.run("insert into protected_branches(repo_id,pattern) values(?,?)", id, "main");
    seedLabels(id);
    return id;
  });
  const r = getRepoById(id)!;
  syncGitConfig(r);
  audit(actor, "repo.create", r, `${vis}`);
  return r;
}

export function listRepos(actor: Actor, opts: { owner?: string; query?: string } = {}) {
  const rows = q.all<Repo>(
    "select r.*, a.name as owner from repos r join accounts a on a.id=r.owner_id where (?1 is null or a.name=?1) order by r.created_at desc",
    opts.owner ?? null,
  );
  const ql = opts.query?.toLowerCase();
  return rows.filter((r) => accessLevel(r, actor) >= READ && (!ql || `${r.owner}/${r.name} ${r.description}`.toLowerCase().includes(ql)));
}

export type Settings = Partial<{
  description: string; visibility: string; default_branch: string; require_checks: boolean | string | number;
  required_approvals: number | string; ci_enabled: boolean | string | number; quota_mb: number | string;
}>;
const truthy = (v: unknown) => v === true || v === "1" || v === "on" || v === "true" || v === 1;

export function updateSettings(actor: Actor, r: Repo, s: Settings): Repo {
  requireAdmin(r, actor);
  const sets: string[] = [], vals: (string | number)[] = [];
  const add = (c: string, v: string | number) => { sets.push(`${c}=?`); vals.push(v); };
  if (s.description !== undefined) add("description", String(s.description).slice(0, 500));
  if (s.visibility !== undefined) {
    if (!["public", "private"].includes(s.visibility)) throw bad("公開範囲が不正です");
    add("visibility", s.visibility);
  }
  if (s.default_branch !== undefined) {
    if (!validRef(s.default_branch)) throw bad("ブランチ名が不正です");
    add("default_branch", s.default_branch);
  }
  if (s.require_checks !== undefined) add("require_checks", truthy(s.require_checks) ? 1 : 0);
  if (s.ci_enabled !== undefined) {
    if (truthy(s.ci_enabled) && !CI_ALLOWED) throw bad("このサーバーでは CI が許可されていません（管理者が KODOMO_ALLOW_CI=1 で起動する必要があります）");
    add("ci_enabled", truthy(s.ci_enabled) ? 1 : 0);
  }
  if (s.required_approvals !== undefined) {
    const n = Number(s.required_approvals);
    if (!Number.isInteger(n) || n < 0 || n > 10) throw bad("必要な承認数は0〜10です");
    add("required_approvals", n);
  }
  if (s.quota_mb !== undefined) {
    const n = Number(s.quota_mb);
    if (!Number.isInteger(n) || n < 0) throw bad("容量は0以上の整数（MB）です");
    if (DEFAULT_QUOTA_MB > 0 && (n === 0 || n > DEFAULT_QUOTA_MB)) throw bad(`サイトの上限 ${DEFAULT_QUOTA_MB}MB を超える値は設定できません`);
    add("quota_mb", n);
  }
  if (sets.length) q.run(`update repos set ${sets.join(",")} where id=?`, ...vals, r.id);
  const nr = getRepoById(r.id)!;
  syncGitConfig(nr);
  audit(actor, "repo.settings", nr, JSON.stringify(s));
  return nr;
}

export function renameRepo(actor: Actor, r: Repo, newName: string): Repo {
  requireAdmin(r, actor);
  if (!REPO_NAME_RE.test(newName) || newName.endsWith(".git")) throw bad("リポジトリ名が不正です");
  if (q.get("select 1 from repos where owner_id=? and name=? and id<>?", r.owner_id, newName, r.id)) throw conflict("同じ名前のリポジトリがあります");
  const from = repoDir(r), to = path.join(REPOS_DIR, r.owner, `${newName}.git`);
  if (fs.existsSync(to)) throw conflict("移動先が存在します");
  fs.renameSync(from, to);
  try {
    q.run("update repos set name=? where id=?", newName, r.id);
  } catch (e) {
    fs.renameSync(to, from);
    throw e;
  }
  audit(actor, "repo.rename", { id: r.id, name: newName }, `${r.name} -> ${newName}`);
  return getRepoById(r.id)!;
}

export function deleteRepo(actor: Actor, r: Repo, confirm: string) {
  requireAdmin(r, actor);
  if (confirm !== `${r.owner}/${r.name}`) throw bad("確認のため owner/name を入力してください");
  const dir = repoDir(r);
  tx(() => {
    q.run("update repos set fork_of=null where fork_of=?", r.id);
    q.run("delete from repos where id=?", r.id);
  });
  fs.rmSync(dir, { recursive: true, force: true });
  audit(actor, "repo.delete", { id: r.id, name: r.name }, `${r.owner}/${r.name}`);
}

export function addCollaborator(actor: Actor, r: Repo, user: string, role: string) {
  requireAdmin(r, actor);
  if (!["read", "write", "admin"].includes(role)) throw bad("ロールが不正です");
  const u = q.get<{ id: number }>("select id from accounts where name=? and kind='user'", user);
  if (!u) throw notFound("ユーザーが見つかりません");
  if (u.id === r.owner_id) throw bad("オーナーは追加できません");
  q.run("insert into collaborators(repo_id,user_id,role) values(?,?,?) on conflict(repo_id,user_id) do update set role=excluded.role", r.id, u.id, role);
  audit(actor, "collaborator.set", r, `${user}:${role}`);
}
export function removeCollaborator(actor: Actor, r: Repo, user: string) {
  requireAdmin(r, actor);
  q.run("delete from collaborators where repo_id=? and user_id=(select id from accounts where name=?)", r.id, user);
  audit(actor, "collaborator.remove", r, user);
}
export function listCollaborators(r: Repo) {
  return q.all<{ name: string; role: string }>("select a.name, c.role from collaborators c join accounts a on a.id=c.user_id where c.repo_id=? order by a.name", r.id);
}

export function addProtection(actor: Actor, r: Repo, pattern: string) {
  requireAdmin(r, actor);
  if (!PATTERN_RE.test(pattern)) throw bad("パターンが不正です（英数字 . _ - / * ? のみ）");
  q.run("insert or ignore into protected_branches(repo_id,pattern) values(?,?)", r.id, pattern);
  syncGitConfig(r);
  audit(actor, "protection.add", r, pattern);
}
export function removeProtection(actor: Actor, r: Repo, pattern: string) {
  requireAdmin(r, actor);
  q.run("delete from protected_branches where repo_id=? and pattern=?", r.id, pattern);
  syncGitConfig(r);
  audit(actor, "protection.remove", r, pattern);
}
export function listProtection(r: Repo): string[] {
  return q.all<{ pattern: string }>("select pattern from protected_branches where repo_id=? order by pattern", r.id).map((x) => x.pattern);
}
export function isProtected(r: Repo, branch: string): boolean {
  return listProtection(r).some((p) => globMatch(p, branch));
}
export function globMatch(p: string, s: string): boolean {
  const re = new RegExp("^" + p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
  return re.test(s);
}

export function forkRepo(actor: Actor, src: Repo, a: { owner?: string; name?: string }): Repo {
  requireHuman(actor);
  requireRead(src, actor);
  const ownerName = a.owner || actor.name;
  const o = ownerFor(actor, ownerName);
  const name = a.name || src.name;
  if (!REPO_NAME_RE.test(name) || name.endsWith(".git")) throw bad("リポジトリ名が不正です");
  if (q.get("select 1 from repos where owner_id=? and name=?", o.id, name)) throw conflict("同じ名前のリポジトリがあります");
  const dir = path.join(REPOS_DIR, o.name, `${name}.git`);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const c = git(path.dirname(dir), ["clone", "--bare", "--no-hardlinks", "-q", repoDir(src), dir]);
  if (c.code !== 0) throw new Error(c.err);
  git(dir, ["remote", "remove", "origin"]);
  git(dir, ["fetch", "-q", repoDir(src), "refs/notes/kodomo:refs/notes/kodomo"]);
  configureRepoDir(dir);
  const id = tx(() => {
    const id = q.run(
      "insert into repos(owner_id,name,description,visibility,default_branch,fork_of,created_at) values(?,?,?,?,?,?,?)",
      o.id, name, src.description, "private", src.default_branch, src.id, now()).id;
    q.run("insert into protected_branches(repo_id,pattern) values(?,?)", id, src.default_branch);
    seedLabels(id);
    return id;
  });
  const r = getRepoById(id)!;
  syncGitConfig(r);
  audit(actor, "repo.fork", r, `from ${src.owner}/${src.name}`);
  return r;
}

// ---- 組織 ----
export function createOrg(actor: Actor, name: string) {
  requireHuman(actor);
  requireUnscoped(actor);
  validateName(name, "組織名");
  if (q.get("select 1 from accounts where name=?", name)) throw conflict("その名前は使われています");
  const id = tx(() => {
    const id = q.run("insert into accounts(name,kind,created_at) values(?,?,?)", name, "org", now()).id;
    q.run("insert into org_members(org_id,user_id,role) values(?,?,'owner')", id, actor.userId!);
    return id;
  });
  audit(actor, "org.create", null, name);
  return { id, name };
}
function mustOrgOwner(actor: Actor, org: string) {
  requireHuman(actor);
  requireUnscoped(actor);
  const o = q.get<{ id: number }>("select id from accounts where name=? and kind='org'", org);
  if (!o) throw notFound("組織が見つかりません");
  const m = q.get<{ role: string }>("select role from org_members where org_id=? and user_id=?", o.id, actor.userId!);
  if (m?.role !== "owner") throw forbidden("組織のオーナーのみ可能です");
  return o.id;
}
export function setOrgMember(actor: Actor, org: string, user: string, role: string) {
  const id = mustOrgOwner(actor, org);
  if (!["owner", "member"].includes(role)) throw bad("ロールが不正です");
  const u = q.get<{ id: number }>("select id from accounts where name=? and kind='user'", user);
  if (!u) throw notFound("ユーザーが見つかりません");
  q.run("insert into org_members(org_id,user_id,role) values(?,?,?) on conflict(org_id,user_id) do update set role=excluded.role", id, u.id, role);
  audit(actor, "org.member.set", null, `${org}: ${user}:${role}`);
}
export function removeOrgMember(actor: Actor, org: string, user: string) {
  const id = mustOrgOwner(actor, org);
  const owners = q.get<{ n: number }>("select count(*) n from org_members where org_id=? and role='owner'", id)!.n;
  const target = q.get<{ role: string; user_id: number }>("select role,user_id from org_members where org_id=? and user_id=(select id from accounts where name=?)", id, user);
  if (target?.role === "owner" && owners <= 1) throw bad("最後のオーナーは外せません");
  q.run("delete from org_members where org_id=? and user_id=(select id from accounts where name=?)", id, user);
  audit(actor, "org.member.remove", null, `${org}: ${user}`);
}
export function orgMembers(org: string) {
  return q.all<{ name: string; role: string }>("select a.name, m.role from org_members m join accounts a on a.id=m.user_id where m.org_id=(select id from accounts where name=? and kind='org') order by a.name", org);
}
export function orgsOf(userId: number) {
  return q.all<{ name: string; role: string }>("select a.name, m.role from org_members m join accounts a on a.id=m.org_id where m.user_id=? order by a.name", userId);
}
export function getAccount(name: string) {
  return q.get<{ id: number; name: string; kind: "user" | "org"; created_at: number }>("select id,name,kind,created_at from accounts where name=?", name);
}

export function repoSizeKb(r: Repo): number {
  const o = spawnDu(repoDir(r));
  return o;
}
import { spawnSync } from "node:child_process";
function spawnDu(dir: string): number {
  const r = spawnSync("du", ["-sk", dir], { encoding: "utf8" });
  return parseInt(r.stdout.split("\t")[0] ?? "0", 10) || 0;
}
export { requireLogin, ADMIN };
