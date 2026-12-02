import { audit } from "./audit";
import { type Actor, requireLogin } from "./auth";
import { q } from "./db";
import { bad, conflict, notFound } from "./errors";
import { notify } from "./notify";
import { accessLevel, READ, type Repo, requireWrite } from "./perm";

export type Label = { id: number; name: string; color: string; description: string };
const COLOR_RE = /^[0-9a-fA-F]{6}$/;
const LABEL_RE = /^[^\s,][^,\n]{0,49}$/;

/** 作成直後のリポジトリにも使える既定のラベル */
export const DEFAULT_LABELS: [string, string, string][] = [
  ["bug", "d73a4a", "不具合"], ["enhancement", "a2eeef", "新機能・改善"], ["documentation", "0075ca", "文書"],
  ["question", "d876e3", "質問"], ["good first issue", "7057ff", "初めての人向け"],
];

export function listLabels(repo: Repo): Label[] {
  return q.all<Label>("select id,name,color,description from labels where repo_id=? order by name", repo.id);
}
function mustLabel(repo: Repo, name: string): Label {
  const l = q.get<Label>("select id,name,color,description from labels where repo_id=? and name=?", repo.id, name);
  if (!l) throw notFound(`ラベル「${name}」がありません`);
  return l;
}
export function createLabel(actor: Actor, repo: Repo, a: { name?: string; color?: string; description?: string }) {
  requireWrite(repo, actor);
  const name = String(a.name ?? "").trim();
  if (!LABEL_RE.test(name)) throw bad("ラベル名が不正です（50文字まで、カンマ不可）");
  const color = String(a.color ?? "8c959f").replace(/^#/, "");
  if (!COLOR_RE.test(color)) throw bad("色は 6 桁の16進数です（例: d73a4a）");
  if (q.get("select 1 from labels where repo_id=? and name=?", repo.id, name)) throw conflict("同じ名前のラベルがあります");
  q.run("insert into labels(repo_id,name,color,description) values(?,?,?,?)", repo.id, name, color.toLowerCase(), String(a.description ?? "").slice(0, 200));
  audit(actor, "label.create", repo, name);
  return mustLabel(repo, name);
}
export function deleteLabel(actor: Actor, repo: Repo, name: string) {
  requireWrite(repo, actor);
  const l = mustLabel(repo, name);
  q.run("delete from labels where id=?", l.id);
  audit(actor, "label.delete", repo, name);
}
export function seedLabels(repoId: number) {
  for (const [n, c, d] of DEFAULT_LABELS) q.run("insert or ignore into labels(repo_id,name,color,description) values(?,?,?,?)", repoId, n, c, d);
}

// ---- Issue / PR への付与（番号は Issue と PR で共通） ----
export function itemLabels(repo: Repo, number: number): Label[] {
  return q.all<Label>("select l.id,l.name,l.color,l.description from item_labels i join labels l on l.id=i.label_id where i.repo_id=? and i.number=? order by l.name", repo.id, number);
}
export function itemAssignees(repo: Repo, number: number): string[] {
  return q.all<{ name: string }>("select a.name from assignees x join accounts a on a.id=x.user_id where x.repo_id=? and x.number=? order by a.name", repo.id, number).map((r) => r.name);
}
export function addItemLabel(actor: Actor, repo: Repo, number: number, name: string) {
  requireWrite(repo, actor);
  const l = mustLabel(repo, name);
  const r = q.run("insert or ignore into item_labels(repo_id,number,label_id) values(?,?,?)", repo.id, number, l.id);
  if (r.changes) audit(actor, "label.add", repo, `#${number} ${l.name}`);
}
export function removeItemLabel(actor: Actor, repo: Repo, number: number, name: string) {
  requireWrite(repo, actor);
  const l = mustLabel(repo, name);
  q.run("delete from item_labels where repo_id=? and number=? and label_id=?", repo.id, number, l.id);
  audit(actor, "label.remove", repo, `#${number} ${l.name}`);
}
/** JSON API 用: ラベルをまとめて置き換える */
export function setItemLabels(actor: Actor, repo: Repo, number: number, names: string[]) {
  requireWrite(repo, actor);
  const ls = names.map((n) => mustLabel(repo, String(n)));
  q.run("delete from item_labels where repo_id=? and number=?", repo.id, number);
  for (const l of ls) q.run("insert or ignore into item_labels(repo_id,number,label_id) values(?,?,?)", repo.id, number, l.id);
  audit(actor, "label.set", repo, `#${number} ${ls.map((l) => l.name).join(",")}`);
}
export function addAssignee(actor: Actor, repo: Repo, number: number, user: string, url: string) {
  requireLogin(actor);
  requireWrite(repo, actor);
  const u = q.get<{ id: number; name: string }>("select id,name from accounts where name=? and kind='user'", user);
  if (!u) throw notFound("ユーザーが見つかりません");
  if (accessLevel(repo, { userId: u.id, name: u.name, kind: "human", via: "none" }) < READ) throw bad("このリポジトリを読めないユーザーは担当者にできません");
  if (q.get<{ n: number }>("select count(*) n from assignees where repo_id=? and number=?", repo.id, number)!.n >= 10) throw bad("担当者は10人までです");
  const r = q.run("insert or ignore into assignees(repo_id,number,user_id) values(?,?,?)", repo.id, number, u.id);
  if (r.changes) {
    audit(actor, "assignee.add", repo, `#${number} ${u.name}`);
    notify([u.id], `${actor.name} があなたを #${number} の担当者にしました`, url, actor.kind === "human" ? actor.userId : null);
  }
}
export function removeAssignee(actor: Actor, repo: Repo, number: number, user: string) {
  requireLogin(actor);
  requireWrite(repo, actor);
  q.run("delete from assignees where repo_id=? and number=? and user_id=(select id from accounts where name=?)", repo.id, number, user);
  audit(actor, "assignee.remove", repo, `#${number} ${user}`);
}

/** 一覧の絞り込み: ラベル名・担当者名で番号の集合を返す（条件なしなら null） */
export function filterNumbers(repo: Repo, f: { label?: string | null; assignee?: string | null }): Set<number> | null {
  let set: Set<number> | null = null;
  const and = (ns: number[]) => { const s = new Set(ns); set = set ? new Set([...set].filter((x) => s.has(x))) : s; };
  if (f.label) and(q.all<{ number: number }>("select i.number from item_labels i join labels l on l.id=i.label_id where i.repo_id=? and l.name=?", repo.id, f.label).map((r) => r.number));
  if (f.assignee) and(q.all<{ number: number }>("select x.number from assignees x join accounts a on a.id=x.user_id where x.repo_id=? and a.name=?", repo.id, f.assignee).map((r) => r.number));
  return set;
}
