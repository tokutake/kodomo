import type { Actor } from "./auth";
import { q } from "./db";
import { forbidden, HttpError, notFound } from "./errors";

export type Repo = {
  id: number; owner_id: number; owner: string; name: string; description: string;
  visibility: "public" | "private"; default_branch: string; fork_of: number | null;
  require_checks: number; required_approvals: number; ci_enabled: number; quota_mb: number; created_at: number;
};

export const READ = 1, WRITE = 2, ADMIN = 3;

export function accessLevel(repo: Repo, actor: Actor): number {
  let lvl = repo.visibility === "public" ? READ : 0;
  if (actor.userId) {
    if (repo.owner_id === actor.userId) lvl = ADMIN;
    else {
      const owner = q.get<{ kind: string }>("select kind from accounts where id=?", repo.owner_id);
      if (owner?.kind === "org") {
        const m = q.get<{ role: string }>("select role from org_members where org_id=? and user_id=?", repo.owner_id, actor.userId);
        if (m) lvl = Math.max(lvl, m.role === "owner" ? ADMIN : WRITE);
      }
      const c = q.get<{ role: string }>("select role from collaborators where repo_id=? and user_id=?", repo.id, actor.userId);
      if (c) lvl = Math.max(lvl, c.role === "admin" ? ADMIN : c.role === "write" ? WRITE : READ);
    }
  }
  // リポジトリを限定したトークンは、範囲外では匿名と同じ（公開リポジトリの読み取りのみ）
  if (actor.scope && !actor.scope.includes(repo.id)) lvl = repo.visibility === "public" ? READ : 0;
  // AI エージェントは管理権限を持たない（上限は書き込み）
  if (actor.kind === "agent") lvl = Math.min(lvl, WRITE);
  return lvl;
}

/** 読めない非公開リポジトリは存在を隠すため 404 */
export function requireRead(repo: Repo, actor: Actor) {
  if (accessLevel(repo, actor) < READ) throw notFound("リポジトリが見つかりません");
}
export function requireWrite(repo: Repo, actor: Actor) {
  requireRead(repo, actor);
  if (!actor.userId) throw new HttpError(401, "ログインが必要です");
  if (accessLevel(repo, actor) < WRITE) throw forbidden("書き込み権限がありません");
}
/** 管理操作は人のみ・管理者のみ */
export function requireAdmin(repo: Repo, actor: Actor) {
  requireRead(repo, actor);
  if (!actor.userId) throw new HttpError(401, "ログインが必要です");
  if (actor.kind !== "human") throw forbidden("管理操作は人のみ可能です（AI エージェントでは実行できません）");
  if (accessLevel(repo, actor) < ADMIN) throw forbidden("管理者権限が必要です");
}
