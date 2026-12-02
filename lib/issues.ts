import { audit } from "./audit";
import { type Actor, requireLogin } from "./auth";
import { now, q } from "./db";
import { bad, forbidden, notFound } from "./errors";
import { mentions, notify } from "./notify";
import { accessLevel, type Repo, requireRead, WRITE } from "./perm";
import { ex, writers } from "./prs";
import { emit } from "./webhooks";

export type Issue = { id: number; repo_id: number; number: number; title: string; body: string; author_id: number; author_kind: string; state: "open" | "closed"; created_at: number; updated_at: number };
const url = (r: Repo, n: number) => `/r/${r.owner}/${r.name}/issues/${n}`;

export function listIssues(repo: Repo, state?: string) {
  return q.all<Issue & { author: string }>(
    "select i.*, a.name as author from issues i join accounts a on a.id=i.author_id where i.repo_id=?1 and (?2 is null or i.state=?2) order by i.number desc", repo.id, state ?? null);
}
export function getIssue(repo: Repo, n: number): Issue {
  const i = q.get<Issue>("select * from issues where repo_id=? and number=?", repo.id, n);
  if (!i) throw notFound("Issue が見つかりません");
  return i;
}
export function issueComments(i: Issue) {
  return q.all<{ id: number; author_name: string; author_kind: string; body: string; ts: number }>("select * from issue_comments where issue_id=? order by id", i.id);
}
export function createIssue(actor: Actor, repo: Repo, a: { title?: string; body?: string }): Issue {
  requireLogin(actor);
  requireRead(repo, actor);
  const title = (a.title ?? "").trim();
  if (!title) throw bad("タイトルが必要です");
  const number = q.get<{ n: number }>("select coalesce(max(number),0)+1 n from issues where repo_id=?", repo.id)!.n;
  const id = q.run("insert into issues(repo_id,number,title,body,author_id,author_kind,created_at,updated_at) values(?,?,?,?,?,?,?,?)",
    repo.id, number, title.slice(0, 200), (a.body ?? "").slice(0, 20000), actor.userId!, actor.kind, now(), now()).id;
  audit(actor, "issue.create", repo, `#${number}`);
  notify([...writers(repo), ...mentions(title + " " + (a.body ?? ""))], `${actor.name} が Issue #${number} を作成: ${title}`, url(repo, number), ex(actor));
  emit(repo, "issues", { action: "opened", number, title, by: actor.name });
  return q.get<Issue>("select * from issues where id=?", id)!;
}
export function commentIssue(actor: Actor, repo: Repo, i: Issue, body: string) {
  requireLogin(actor);
  requireRead(repo, actor);
  if (!body.trim()) throw bad("本文が必要です");
  q.run("insert into issue_comments(issue_id,author_id,author_name,author_kind,body,ts) values(?,?,?,?,?,?)", i.id, actor.userId!, actor.name, actor.kind, body.slice(0, 20000), now());
  q.run("update issues set updated_at=? where id=?", now(), i.id);
  audit(actor, "issue.comment", repo, `#${i.number}`);
  notify([i.author_id, ...mentions(body)], `${actor.name} が Issue #${i.number} にコメントしました`, url(repo, i.number), ex(actor));
}
export function setIssueState(actor: Actor, repo: Repo, i: Issue, state: "open" | "closed") {
  requireLogin(actor);
  requireRead(repo, actor);
  if (i.author_id !== actor.userId && !(accessLevel(repo, actor) >= WRITE && actor.kind === "human")) throw forbidden("作者か書き込み権限のある人のみ可能です");
  q.run("update issues set state=?, updated_at=? where id=?", state, now(), i.id);
  audit(actor, state === "closed" ? "issue.close" : "issue.reopen", repo, `#${i.number}`);
  notify([i.author_id], `Issue #${i.number} が ${actor.name} により${state === "closed" ? "クローズ" : "再オープン"}されました`, url(repo, i.number), ex(actor));
}
