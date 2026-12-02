import type { Actor } from "./auth";
import { now, q } from "./db";

export function audit(actor: Actor, action: string, repo: { id: number; name: string } | null, detail = "") {
  q.run(
    "insert into audit(ts,actor_id,actor_name,actor_kind,action,repo_id,repo_name,detail) values(?,?,?,?,?,?,?,?)",
    now(), actor.userId, actor.name, actor.kind, action, repo?.id ?? null, repo?.name ?? null, detail.slice(0, 2000),
  );
}
export function auditForRepo(repoId: number, limit = 200) {
  return q.all("select * from audit where repo_id=? order by id desc limit ?", repoId, limit);
}
export function auditForUser(userId: number, limit = 200) {
  return q.all("select * from audit where actor_id=? order by id desc limit ?", userId, limit);
}
