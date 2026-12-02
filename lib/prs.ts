import crypto from "node:crypto";
import { audit } from "./audit";
import { type Actor, requireLogin } from "./auth";
import { nextNumber, now, q } from "./db";
import { bad, conflict, forbidden, HttpError, notFound } from "./errors";
import { git, validRef } from "./gitx";
import { combined, commitStatus, ciStatus, noteStatus, readNote, type St } from "./intent";
import { mentions, notify } from "./notify";
import { accessLevel, ADMIN, READ, type Repo, requireRead, requireWrite, WRITE } from "./perm";
import { getRepo, getRepoById, isProtected, repoDir } from "./repos";
import { triggerCi } from "./ci";
import { emit } from "./webhooks";
import { closingRefs } from "./refs";

export type Pr = {
  id: number; repo_id: number; number: number; title: string; intent: string; body: string;
  author_id: number; author_kind: string; head_repo_id: number; head_branch: string; base_branch: string;
  head_sha: string; state: "open" | "merged" | "closed"; merge_sha: string | null;
  merge_requested_by: number | null; merge_requested_at: number | null; created_at: number; updated_at: number;
};
export type PrEvent = {
  id: number; pr_id: number; ts: number; actor_id: number | null; actor_name: string; actor_kind: string;
  type: string; state: string | null; sha: string | null; meta: string; body: string;
};

/** 通知から除外する本人。AI の操作は人の本人通知を消さない */
export const ex = (a: Actor) => (a.kind === "human" ? a.userId : null);
export const intentHash = (s: string) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
const pullRef = (n: number) => `refs/pull/${n}/head`;

export function getPr(repo: Repo, number: number): Pr {
  const p = q.get<Pr>("select * from prs where repo_id=? and number=?", repo.id, number);
  if (!p) throw notFound("プルリクエストが見つかりません");
  return p;
}
export function listPrs(repo: Repo, state?: string) {
  return q.all<Pr>("select * from prs where repo_id=?1 and (?2 is null or state=?2) order by number desc", repo.id, state ?? null);
}
function addEvent(pr: Pr, actor: Actor | null, type: string, o: { state?: string; sha?: string; meta?: string; body?: string } = {}) {
  q.run(
    "insert into pr_events(pr_id,ts,actor_id,actor_name,actor_kind,type,state,sha,meta,body) values(?,?,?,?,?,?,?,?,?,?)",
    pr.id, now(), actor?.userId ?? null, actor?.name ?? "system", actor?.kind ?? "human", type, o.state ?? null, o.sha ?? null, o.meta ?? "", (o.body ?? "").slice(0, 20000),
  );
  q.run("update prs set updated_at=? where id=?", now(), pr.id);
}
export function prEvents(pr: Pr) {
  return q.all<PrEvent>("select * from pr_events where pr_id=? order by id", pr.id);
}

/** 通知を受ける人: オーナー、組織メンバー、書き込み権限のある共同編集者 */
export function writers(repo: Repo): number[] {
  const ids = new Set<number>();
  const owner = q.get<{ kind: string }>("select kind from accounts where id=?", repo.owner_id);
  if (owner?.kind === "user") ids.add(repo.owner_id);
  else for (const m of q.all<{ user_id: number }>("select user_id from org_members where org_id=?", repo.owner_id)) ids.add(m.user_id);
  for (const c of q.all<{ user_id: number }>("select user_id from collaborators where repo_id=? and role in ('write','admin')", repo.id)) ids.add(c.user_id);
  return [...ids];
}
export function admins(repo: Repo): number[] {
  const ids = new Set<number>();
  const owner = q.get<{ kind: string }>("select kind from accounts where id=?", repo.owner_id);
  if (owner?.kind === "user") ids.add(repo.owner_id);
  else for (const m of q.all<{ user_id: number }>("select user_id from org_members where org_id=? and role='owner'", repo.owner_id)) ids.add(m.user_id);
  for (const c of q.all<{ user_id: number }>("select user_id from collaborators where repo_id=? and role='admin'", repo.id)) ids.add(c.user_id);
  return [...ids];
}
const prUrl = (r: Repo, n: number) => `/r/${r.owner}/${r.name}/pulls/${n}`;

// ---- 検証の状態（自己申告の notes と サーバーCI を分けて持つ） ----
export function prVerification(pr: Pr, base: Repo) {
  const head = getRepoById(pr.head_repo_id);
  const note = head ? readNote(repoDir(head), pr.head_sha) : null;
  const self: St = noteStatus(note);
  const ciRows = [ciStatus(base.id, pr.head_sha), head ? ciStatus(head.id, pr.head_sha) : { status: "none" as const }];
  const ci = ciRows.find((r) => r.status !== "none")?.status ?? "none";
  return { note, self, ci, status: combined(self, ci) };
}

// ---- 作成・同期 ----
function fetchHead(base: Repo, head: Repo, branch: string, number: number): string | null {
  const bdir = repoDir(base), hdir = repoDir(head);
  if (head.id === base.id) {
    const r = git(bdir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
    if (r.code !== 0) return null;
    git(bdir, ["update-ref", pullRef(number), r.out.trim()]);
    return r.out.trim();
  }
  const f = git(bdir, ["fetch", "-q", "--no-tags", hdir, `+refs/heads/${branch}:${pullRef(number)}`]);
  if (f.code !== 0) return null;
  return git(bdir, ["rev-parse", pullRef(number)]).out.trim();
}

/** head ブランチの最新を取り込み、動いていれば記録する（承認は sha 違いで自動的に無効になる） */
export function syncPr(pr: Pr, base: Repo): Pr {
  if (pr.state !== "open") return pr;
  const head = getRepoById(pr.head_repo_id);
  if (!head) return pr;
  const sha = fetchHead(base, head, pr.head_branch, pr.number);
  if (sha && sha !== pr.head_sha) {
    q.run("update prs set head_sha=? where id=?", sha, pr.id);
    addEvent(pr, null, "push", { sha, body: `head が更新されました: ${sha.slice(0, 7)}（以前の承認は無効になります）` });
    const np = q.get<Pr>("select * from prs where id=?", pr.id)!;
    if (pr.head_repo_id === base.id) triggerCi(base, sha);
    notify([pr.author_id, ...writers(base)], `PR #${pr.number} が更新されました: ${pr.title}`, prUrl(base, pr.number), null);
    return np;
  }
  return pr;
}

export type NewPr = { title?: string; intent?: string; body?: string; head: string; base?: string; head_repo?: string };

export function createPr(actor: Actor, base: Repo, a: NewPr): Pr {
  requireLogin(actor);
  requireRead(base, actor);
  const intent = (a.intent ?? "").trim();
  if (!intent) throw bad("意図（何をしたいか）が必要です");
  if (intent.length > 1000) throw bad("意図は1000文字までです");
  const title = (a.title ?? "").trim() || intent.slice(0, 80);
  let head = base;
  if (a.head_repo && a.head_repo !== `${base.owner}/${base.name}`) {
    const [o, n] = a.head_repo.split("/");
    const h = o && n ? getRepo(o, n) : undefined;
    if (!h || accessLevel(h, actor) < READ) throw notFound("head のリポジトリが見つかりません");
    if (h.fork_of !== base.id && base.fork_of !== h.id) throw bad("head は base のフォークである必要があります");
    head = h;
  }
  const baseBranch = a.base || base.default_branch;
  if (!validRef(a.head) || !validRef(baseBranch)) throw bad("ブランチ名が不正です");
  if (head.id === base.id && a.head === baseBranch) throw bad("head と base が同じです");
  const bdir = repoDir(base);
  if (git(bdir, ["rev-parse", "--verify", "--quiet", `refs/heads/${baseBranch}^{commit}`]).code !== 0) throw notFound("base ブランチが見つかりません");
  if (q.get("select 1 from prs where repo_id=? and state='open' and head_repo_id=? and head_branch=? and base_branch=?", base.id, head.id, a.head, baseBranch))
    throw conflict("同じブランチのプルリクエストが既にあります");
  const number = nextNumber(base.id);
  const sha = fetchHead(base, head, a.head, number);
  if (!sha) throw notFound("head ブランチが見つかりません");
  const ahead = Number(git(bdir, ["rev-list", "--count", `refs/heads/${baseBranch}..${pullRef(number)}`]).out.trim());
  if (!ahead) {
    git(bdir, ["update-ref", "-d", pullRef(number)]);
    throw bad("base との差分がありません");
  }
  const id = q.run(
    "insert into prs(repo_id,number,title,intent,body,author_id,author_kind,head_repo_id,head_branch,base_branch,head_sha,created_at,updated_at) values(?,?,?,?,?,?,?,?,?,?,?,?,?)",
    base.id, number, title.slice(0, 200), intent, (a.body ?? "").slice(0, 20000), actor.userId!, actor.kind, head.id, a.head, baseBranch, sha, now(), now()).id;
  const pr = q.get<Pr>("select * from prs where id=?", id)!;
  addEvent(pr, actor, "opened", { sha, meta: intentHash(intent) });
  audit(actor, "pr.create", base, `#${number} ${a.head} -> ${baseBranch}`);
  if (head.id === base.id) triggerCi(base, sha);
  const v = prVerification(pr, base);
  if (v.status === "fail") {
    // 検証が失敗している変更は、人のレビューには回さない（作者にだけ知らせる）
    notify([actor.userId], `PR #${number} は検証が失敗しているためレビュー待ちになりません`, prUrl(base, number));
  } else {
    notify([...writers(base), ...mentions(intent + " " + (a.body ?? ""))], `${actor.name}${actor.kind === "agent" ? "（AI）" : ""} が PR #${number} を作成: ${pr.title}`, prUrl(base, number), ex(actor));
  }
  emit(base, "pull_request", { action: "opened", number, title: pr.title, intent, by: actor.name, by_kind: actor.kind });
  return pr;
}

export function editPr(actor: Actor, base: Repo, pr: Pr, a: { title?: string; intent?: string; body?: string }): Pr {
  requireLogin(actor);
  requireRead(base, actor);
  const isAuthor = pr.author_id === actor.userId;
  if (!isAuthor && !(accessLevel(base, actor) >= WRITE && actor.kind === "human")) throw forbidden("作者か書き込み権限のある人のみ編集できます");
  if (pr.state !== "open") throw bad("クローズ済みの PR は編集できません");
  const sets: string[] = [], vals: (string | number)[] = [];
  if (a.title !== undefined) { sets.push("title=?"); vals.push(String(a.title).slice(0, 200)); }
  if (a.body !== undefined) { sets.push("body=?"); vals.push(String(a.body).slice(0, 20000)); }
  let intentChanged = false;
  if (a.intent !== undefined) {
    const i = String(a.intent).trim();
    if (!i) throw bad("意図は空にできません");
    if (i !== pr.intent) { sets.push("intent=?"); vals.push(i.slice(0, 1000)); intentChanged = true; }
  }
  if (sets.length) q.run(`update prs set ${sets.join(",")} where id=?`, ...vals, pr.id);
  if (intentChanged) addEvent(pr, actor, "intent", { meta: intentHash(String(a.intent).trim()), body: `意図を変更しました:\n${String(a.intent).trim()}\n（以前の承認は無効になります）` });
  audit(actor, "pr.edit", base, `#${pr.number}`);
  return q.get<Pr>("select * from prs where id=?", pr.id)!;
}

export type Review = "approved" | "changes_requested" | "commented";
export function addReview(actor: Actor, base: Repo, pr: Pr, a: { state?: string; body?: string }) {
  requireLogin(actor);
  requireRead(base, actor);
  const state = (a.state ?? "commented") as Review;
  if (!["approved", "changes_requested", "commented"].includes(state)) throw bad("レビューの種類が不正です");
  const body = (a.body ?? "").trim();
  if (state === "commented" && !body) throw bad("コメント本文が必要です");
  if (pr.state !== "open") throw bad("クローズ済みの PR にはレビューできません");
  const fresh = syncPr(pr, base);
  if (state !== "commented") {
    if (actor.kind !== "human") throw forbidden("承認・変更依頼は人のみ可能です。AI エージェントはコメントのみできます");
    requireWrite(base, actor);
    // 自分の PR は承認できない。ただし AI エージェントが作った PR は、持ち主である人が承認できる
    if (state === "approved" && fresh.author_id === actor.userId && fresh.author_kind !== "agent") throw forbidden("自分の PR は承認できません");
    const v = prVerification(fresh, base);
    if (v.status === "fail") throw conflict("検証が失敗している変更はレビューに回せません。先に検証を通してください");
  }
  addEvent(fresh, actor, "review", { state, sha: fresh.head_sha, meta: intentHash(fresh.intent), body });
  audit(actor, `pr.review.${state}`, base, `#${pr.number}`);
  notify([pr.author_id, ...mentions(body)], `${actor.name} が PR #${pr.number} に${state === "approved" ? "承認" : state === "changes_requested" ? "変更依頼" : "コメント"}しました`, prUrl(base, pr.number), ex(actor));
}

export function addComment(actor: Actor, base: Repo, pr: Pr, body: string) {
  addReview(actor, base, pr, { state: "commented", body });
}

/** PR が変更したファイルの一覧（行コメントの対象チェックに使う） */
export function changedFiles(base: Repo, pr: Pr): string[] {
  const r = git(repoDir(base), ["diff", "--name-only", "-z", `refs/heads/${pr.base_branch}...${pr.state === "open" ? pullRef(pr.number) : pr.head_sha}`]);
  return r.code === 0 ? r.out.split("\0").filter(Boolean) : [];
}

export type LineRef = { path: string; line: number; side: "new" | "old" };
export type LineComment = PrEvent & LineRef & { outdated: boolean };
/** 差分の特定の行へのコメント。head の sha と一緒に保存し、head が動いたら「古い」と表示する */
export function addLineComment(actor: Actor, base: Repo, pr: Pr, a: { path?: string; line?: number | string; side?: string; body?: string }) {
  requireLogin(actor);
  requireRead(base, actor);
  if (pr.state !== "open") throw bad("クローズ済みの PR にはコメントできません");
  const body = String(a.body ?? "").trim();
  if (!body) throw bad("コメント本文が必要です");
  const path = String(a.path ?? "");
  const line = Number(a.line);
  const side = a.side === "old" ? "old" : "new";
  if (!Number.isInteger(line) || line < 1) throw bad("行番号が不正です");
  const fresh = syncPr(pr, base);
  if (!changedFiles(base, fresh).includes(path)) throw bad("この PR で変更されていないファイルです");
  addEvent(fresh, actor, "line_comment", { sha: fresh.head_sha, meta: JSON.stringify({ path, line, side }), body });
  audit(actor, "pr.line_comment", base, `#${pr.number} ${path}:${line}`);
  notify([pr.author_id, ...mentions(body)], `${actor.name} が PR #${pr.number} の ${path}:${line} にコメントしました`, prUrl(base, pr.number), ex(actor));
}
export function lineComments(pr: Pr): LineComment[] {
  return prEvents(pr).filter((e) => e.type === "line_comment").map((e) => {
    let m: Partial<LineRef> = {};
    try { m = JSON.parse(e.meta); } catch {}
    return { ...e, path: String(m.path ?? ""), line: Number(m.line ?? 0), side: m.side === "old" ? "old" : "new", outdated: e.sha !== pr.head_sha } as LineComment;
  });
}

/** レビュー（変更依頼・承認）の取り下げ。本人か、リポジトリの管理者（人）のみ */
export function dismissReview(actor: Actor, base: Repo, pr: Pr, a: { user?: string; reason?: string }) {
  requireLogin(actor);
  if (actor.kind !== "human") throw forbidden("レビューの取り下げは人のみ可能です");
  requireRead(base, actor);
  if (pr.state !== "open") throw bad("オープンではありません");
  const target = q.get<{ id: number; name: string }>("select id,name from accounts where name=? and kind='user'", String(a.user ?? actor.name));
  if (!target) throw notFound("ユーザーが見つかりません");
  if (target.id !== actor.userId && accessLevel(base, actor) < ADMIN) throw forbidden("他人のレビューを取り下げられるのは管理者のみです");
  const cur = activeReviews(pr).get(target.id);
  if (!cur) throw bad("取り下げるレビューがありません");
  const reason = String(a.reason ?? "").trim();
  if (target.id !== actor.userId && !reason) throw bad("他人のレビューを取り下げるときは理由が必要です");
  addEvent(pr, actor, "dismiss", { state: cur.state ?? undefined, meta: String(target.id), body: `${target.name} の${cur.state === "approved" ? "承認" : "変更依頼"}を取り下げました${reason ? `: ${reason}` : ""}` });
  audit(actor, "pr.review.dismiss", base, `#${pr.number} ${target.name}`);
  notify([pr.author_id, target.id], `${actor.name} が PR #${pr.number} の ${target.name} のレビューを取り下げました`, prUrl(base, pr.number), ex(actor));
}

/** 人ごとの最新の「承認」か「変更依頼」（取り下げられたものは除く） */
export function activeReviews(pr: Pr, events = prEvents(pr)): Map<number, PrEvent> {
  const latest = new Map<number, PrEvent>();
  for (const e of events) {
    if (e.type === "review" && e.actor_id && (e.state === "approved" || e.state === "changes_requested")) latest.set(e.actor_id, e);
    else if (e.type === "dismiss") latest.delete(Number(e.meta));
  }
  return latest;
}

/** 経緯の記録: AI への指示、採用しなかった案、判断など。履歴にコミットの結果だけでなく理由を残す */
export const CONTEXT_KINDS: Record<string, string> = { instruction: "指示", rejected: "却下した案", decision: "判断", note: "メモ" };
export function addContext(actor: Actor, base: Repo, pr: Pr, kind: string, body: string) {
  requireLogin(actor);
  requireRead(base, actor);
  if (!CONTEXT_KINDS[kind]) throw bad(`種類は ${Object.keys(CONTEXT_KINDS).join(" / ")} のいずれかです`);
  if (!body.trim()) throw bad("本文が必要です");
  if (pr.author_id !== actor.userId && accessLevel(base, actor) < WRITE) throw forbidden("作者か書き込み権限のある人のみ記録できます");
  addEvent(pr, actor, "context", { state: kind, body });
  audit(actor, "pr.context", base, `#${pr.number} ${kind}`);
}

// ---- マージの判定 ----
export function evaluate(pr: Pr, base: Repo) {
  const v = prVerification(pr, base);
  const events = prEvents(pr);
  const latest = activeReviews(pr, events);
  const approvals: string[] = [], changes: string[] = [], stale: string[] = [];
  const ih = intentHash(pr.intent);
  for (const [uid, e] of latest) {
    const eligible = e.actor_kind === "human" && accessLevel(base, { userId: uid, name: e.actor_name, kind: "human", via: "none" }) >= WRITE && (uid !== pr.author_id || pr.author_kind === "agent");
    if (e.state === "changes_requested") changes.push(e.actor_name);
    else if (eligible) (e.sha === pr.head_sha && e.meta === ih ? approvals : stale).push(e.actor_name);
  }
  const bdir = repoDir(base);
  let mergeable: boolean | null = null;
  if (pr.state === "open") {
    const m = git(bdir, ["merge-tree", "--write-tree", `refs/heads/${pr.base_branch}`, pullRef(pr.number)]);
    mergeable = m.code === 0 ? true : m.code === 1 ? false : null;
  }
  const reasons: string[] = [];
  if (pr.state !== "open") reasons.push("オープンではありません");
  if (v.status === "fail") reasons.push("検証が失敗しています");
  if (base.require_checks && v.ci !== "ok") reasons.push("サーバー CI の成功が必要です（このリポジトリの設定。自己申告の検証では満たせません）");
  if (changes.length) reasons.push(`変更依頼が残っています: ${changes.join(", ")}`);
  if (approvals.length < base.required_approvals) reasons.push(`承認が足りません（${approvals.length}/${base.required_approvals}）${stale.length ? `。無効になった承認: ${stale.join(", ")}` : ""}`);
  if (mergeable === false) reasons.push("コンフリクトがあります");
  return { verification: v, approvals, changes, stale, required: base.required_approvals, mergeable, reasons, canMerge: pr.state === "open" && reasons.length === 0 };
}

export function mergePr(actor: Actor, base: Repo, pr0: Pr, a: { method?: string; delete_branch?: boolean | string } = {}) {
  requireLogin(actor);
  requireWrite(base, actor);
  if (pr0.state !== "open") throw bad("オープンではありません");
  const pr = syncPr(pr0, base);
  const ev = evaluate(pr, base);
  if (actor.kind !== "human") {
    // 要確認の操作: AI は直接マージできず、人に確認を依頼する
    q.run("update prs set merge_requested_by=?, merge_requested_at=? where id=?", actor.userId!, now(), pr.id);
    addEvent(pr, actor, "merge_request", { body: ev.canMerge ? "マージ可能です。人の確認をお願いします" : `マージ条件は未達です: ${ev.reasons.join(" / ")}` });
    notify(admins(base), `${actor.name}（AI）が PR #${pr.number} のマージを依頼しました`, prUrl(base, pr.number), ex(actor));
    audit(actor, "pr.merge_request", base, `#${pr.number}`);
    return { merged: false, requested: true, canMerge: ev.canMerge, reasons: ev.reasons };
  }
  if (!ev.canMerge) throw conflict(`マージできません: ${ev.reasons.join(" / ")}`);
  const method = a.method === "squash" ? "squash" : a.method === "rebase" ? "rebase" : "merge";
  const dir = repoDir(base);
  const baseRef = `refs/heads/${pr.base_branch}`;
  const oldBase = git(dir, ["rev-parse", baseRef]).out.trim();
  const mt = git(dir, ["merge-tree", "--write-tree", baseRef, pullRef(pr.number)]);
  if (mt.code !== 0) throw conflict("コンフリクトがあります");
  const tree = mt.out.split("\n")[0].trim();
  const ident = { GIT_AUTHOR_NAME: actor.name, GIT_AUTHOR_EMAIL: `${actor.name}@kodomo.local`, GIT_COMMITTER_NAME: actor.name, GIT_COMMITTER_EMAIL: `${actor.name}@kodomo.local` };
  const approvedBy = ev.approvals.map((n) => `Approved-by: ${n}`).join("\n");
  const msg = `${method === "squash" ? "" : "Merge "}PR #${pr.number}: ${pr.title}\n\nIntent: ${pr.intent}\n\n${approvedBy}\n`;
  let sha: string;
  if (method === "rebase") {
    sha = rebaseOnto(dir, oldBase, pr.head_sha, ident);
  } else {
    const parents = method === "squash" ? ["-p", oldBase] : ["-p", oldBase, "-p", pr.head_sha];
    const c = git(dir, ["commit-tree", tree, ...parents, "-m", msg], { env: ident });
    if (c.code !== 0) throw new HttpError(500, "マージコミットを作れませんでした");
    sha = c.out.trim();
  }
  const u = git(dir, ["update-ref", baseRef, sha, oldBase]);
  if (u.code !== 0) throw conflict("base ブランチが同時に更新されました。もう一度お試しください");
  // 履歴を意図から辿れるよう、マージコミットに意図を残す
  git(dir, ["notes", "--ref=kodomo", "add", "-f", "-m", JSON.stringify({ intent: pr.intent, checks: [], recorded_at: new Date().toISOString(), pr: pr.number }), sha], { env: ident });
  q.run("update prs set state='merged', merge_sha=?, merge_requested_by=null where id=?", sha, pr.id);
  addEvent(pr, actor, "merge", { sha, state: method, body: `${{ squash: "スカッシュ", rebase: "リベース", merge: "マージ" }[method]}しました: ${sha.slice(0, 7)}` });
  if ((a.delete_branch === true || a.delete_branch === "1" || a.delete_branch === "on") && pr.head_repo_id === base.id && !isProtected(base, pr.head_branch) && pr.head_branch !== base.default_branch)
    git(dir, ["update-ref", "-d", `refs/heads/${pr.head_branch}`]);
  audit(actor, "pr.merge", base, `#${pr.number} ${method} ${sha.slice(0, 7)}`);
  if (pr.base_branch === base.default_branch) closeLinkedIssues(actor, base, pr);
  notify([pr.author_id, ...writers(base)], `PR #${pr.number} が ${actor.name} によりマージされました`, prUrl(base, pr.number), ex(actor));
  emit(base, "pull_request", { action: "merged", number: pr.number, merge_sha: sha, by: actor.name });
  return { merged: true, sha, method };
}

export function closePr(actor: Actor, base: Repo, pr: Pr, reopen = false) {
  requireLogin(actor);
  requireRead(base, actor);
  const isAuthor = pr.author_id === actor.userId;
  if (!isAuthor && !(accessLevel(base, actor) >= WRITE && actor.kind === "human")) throw forbidden("作者か書き込み権限のある人のみ可能です");
  if (reopen) {
    if (pr.state !== "closed") throw bad("クローズ済みの PR のみ再オープンできます");
    q.run("update prs set state='open' where id=?", pr.id);
    const np = syncPr({ ...pr, state: "open" }, base);
    addEvent(np, actor, "reopen");
  } else {
    if (pr.state !== "open") throw bad("オープンではありません");
    q.run("update prs set state='closed' where id=?", pr.id);
    addEvent(pr, actor, "close");
  }
  audit(actor, reopen ? "pr.reopen" : "pr.close", base, `#${pr.number}`);
  emit(base, "pull_request", { action: reopen ? "reopened" : "closed", number: pr.number, by: actor.name });
}

/** push 後: そのブランチを head にする PR を最新化する */
export function syncPrsForPush(repo: Repo, branches: string[]) {
  for (const p of q.all<Pr>("select * from prs where state='open' and head_repo_id=?", repo.id)) {
    if (!branches.includes(p.head_branch)) continue;
    const base = getRepoById(p.repo_id);
    if (base) syncPr(p, base);
  }
}
export { commitStatus };

/** 既定ブランチへのマージで、PR の本文・意図・タイトルに "closes #N" と書かれた Issue を閉じる */
function closeLinkedIssues(actor: Actor, base: Repo, pr: Pr) {
  for (const n of closingRefs(`${pr.title}\n${pr.intent}\n${pr.body}`)) {
    const i = q.get<{ id: number; state: string; author_id: number }>("select id,state,author_id from issues where repo_id=? and number=?", base.id, n);
    if (!i || i.state !== "open") continue;
    q.run("update issues set state='closed', updated_at=? where id=?", now(), i.id);
    q.run("insert into issue_comments(issue_id,author_id,author_name,author_kind,body,ts) values(?,?,?,?,?,?)",
      i.id, actor.userId!, actor.name, actor.kind, `PR #${pr.number} のマージによりクローズしました`, now());
    audit(actor, "issue.close", base, `#${n} by PR #${pr.number}`);
    notify([i.author_id], `Issue #${n} が PR #${pr.number} のマージでクローズされました`, `/r/${base.owner}/${base.name}/issues/${n}`, ex(actor));
    emit(base, "issues", { action: "closed", number: n, by: actor.name, pr: pr.number });
  }
}
/** この Issue を閉じる予定（または閉じた）PR */
export function linkedPrs(base: Repo, issueNumber: number) {
  return q.all<Pr>("select * from prs where repo_id=? and (title||intent||body) like ? order by number", base.id, `%#${issueNumber}%`)
    .filter((p) => closingRefs(`${p.title}\n${p.intent}\n${p.body}`).includes(issueNumber));
}

/**
 * PR のコミットを1つずつ base の上に積み直す（作業ツリーを使わない）。
 * 作者と日時・メッセージは元のまま、コミッターはマージした人。自己申告の記録（notes）も新しいコミットへ写す
 */
function rebaseOnto(dir: string, onto: string, head: string, committer: Record<string, string>): string {
  const commits = git(dir, ["rev-list", "--reverse", "--topo-order", `${onto}..${head}`]).out.split("\n").filter(Boolean);
  if (!commits.length) throw bad("積み直すコミットがありません");
  if (commits.length > 500) throw bad("コミットが多すぎます（500まで）。スカッシュを使ってください");
  let cur = onto;
  for (const c of commits) {
    const parents = git(dir, ["rev-list", "--parents", "-n", "1", c]).out.trim().split(" ").slice(1);
    if (parents.length !== 1) throw conflict("マージコミットを含むためリベースできません。マージかスカッシュを使ってください");
    const mt = git(dir, ["merge-tree", "--write-tree", `--merge-base=${parents[0]}`, cur, c]);
    if (mt.code !== 0) throw conflict(`コミット ${c.slice(0, 7)} を積み直すとコンフリクトします。マージかスカッシュを使ってください`);
    const tree = mt.out.split("\n")[0].trim();
    const info = git(dir, ["log", "-1", "--format=%an%x00%ae%x00%ad%x00%B", "--date=raw", c]).out.split("\0");
    const env = { ...committer, GIT_AUTHOR_NAME: info[0], GIT_AUTHOR_EMAIL: info[1], GIT_AUTHOR_DATE: info[2] };
    const r = git(dir, ["commit-tree", tree, "-p", cur], { env, input: (info[3] ?? "").replace(/\n+$/, "") + "\n" });
    if (r.code !== 0) throw new HttpError(500, "コミットを作れませんでした");
    const next = r.out.trim();
    git(dir, ["notes", "--ref=kodomo", "copy", "-f", c, next], { env: committer });
    cur = next;
  }
  return cur;
}
