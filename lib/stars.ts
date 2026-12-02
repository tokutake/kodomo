import { type Actor, requireLogin } from "./auth";
import { now, q } from "./db";
import { accessLevel, READ, type Repo, requireRead } from "./perm";
import { getRepoById } from "./repos";

export function star(actor: Actor, repo: Repo, on: boolean) {
  requireLogin(actor);
  requireRead(repo, actor);
  if (on) q.run("insert or ignore into stars(user_id,repo_id,ts) values(?,?,?)", actor.userId!, repo.id, now());
  else q.run("delete from stars where user_id=? and repo_id=?", actor.userId!, repo.id);
  return starInfo(repo, actor);
}
export function starInfo(repo: Repo, actor: Actor) {
  const count = q.get<{ n: number }>("select count(*) n from stars where repo_id=?", repo.id)!.n;
  const starred = !!(actor.userId && q.get("select 1 from stars where repo_id=? and user_id=?", repo.id, actor.userId));
  return { count, starred };
}
export function stargazers(repo: Repo) {
  return q.all<{ name: string; ts: number }>("select a.name, s.ts from stars s join accounts a on a.id=s.user_id where s.repo_id=? order by s.ts desc", repo.id);
}
/** そのユーザーがスターしたリポジトリのうち、見ている人が読めるもの */
export function starredBy(userName: string, viewer: Actor): Repo[] {
  const ids = q.all<{ repo_id: number }>("select s.repo_id from stars s join accounts a on a.id=s.user_id where a.name=? order by s.ts desc", userName);
  return ids.map((x) => getRepoById(x.repo_id)).filter((r): r is Repo => !!r && accessLevel(r, viewer) >= READ);
}
