import type { Route } from "./api";
import { auditForUser } from "./audit";
import { requireHuman, requireLogin } from "./auth";
import { q } from "./db";
import { commentIssue, createIssue, getIssue, issueComments, listIssues, setIssueState } from "./issues";
import { listNotifications, markAllRead } from "./notify";
import {
  addComment, addContext, addLineComment, addReview, closePr, dismissReview, lineComments, createPr, editPr, evaluate, getPr, listPrs, mergePr, type Pr, prEvents, syncPr,
} from "./prs";
import { mustRepo, type Repo } from "./repos";
import { filterNumbers, itemAssignees, itemLabels } from "./labels";

const S = "([^/]+)";
const N = "(\\d+)";
const prPage = (r: Repo, n: number) => `/r/${r.owner}/${r.name}/pulls/${n}`;
const issuePage = (r: Repo, n: number) => `/r/${r.owner}/${r.name}/issues/${n}`;

function prJson(pr: Pr, repo: Repo, full = false) {
  const author = q.get<{ name: string }>("select name from accounts where id=?", pr.author_id)?.name;
  const head = q.get<{ o: string; n: string }>("select a.name o, r.name n from repos r join accounts a on a.id=r.owner_id where r.id=?", pr.head_repo_id);
  const base = {
    number: pr.number, title: pr.title, intent: pr.intent, body: pr.body, state: pr.state, author, author_kind: pr.author_kind,
    head: { repo: head ? `${head.o}/${head.n}` : null, branch: pr.head_branch, sha: pr.head_sha }, base: pr.base_branch,
    merge_sha: pr.merge_sha, merge_requested: !!pr.merge_requested_by, created_at: pr.created_at, updated_at: pr.updated_at,
    labels: itemLabels(repo, pr.number).map((l) => l.name), assignees: itemAssignees(repo, pr.number),
  };
  if (!full) return base;
  const ev = evaluate(pr, repo);
  return {
    ...base,
    verification: { self: ev.verification.self, ci: ev.verification.ci, status: ev.verification.status, intent_note: ev.verification.note?.intent ?? null },
    gates: { approvals: ev.approvals, changes_requested: ev.changes, stale_approvals: ev.stale, required: ev.required, mergeable: ev.mergeable, reasons: ev.reasons, can_merge: ev.canMerge },
    events: prEvents(pr).map((e) => ({ type: e.type, state: e.state, actor: e.actor_name, actor_kind: e.actor_kind, ts: e.ts, sha: e.sha, body: e.body })),
    line_comments: lineComments(pr).map((e) => ({ path: e.path, line: e.line, side: e.side, outdated: e.outdated, author: e.actor_name, body: e.body })),
  };
}
const open = (c: { m: string[]; actor: any }) => {
  const repo = mustRepo(c.m[0], c.m[1], c.actor);
  return { repo, pr: syncPr(getPr(repo, Number(c.m[2])), repo) };
};

export const collabRoutes: Route[] = [
  ["GET", new RegExp(`^/repos/${S}/${S}/pulls$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const f = filterNumbers(r, { label: c.url.searchParams.get("label"), assignee: c.url.searchParams.get("assignee") });
    return { json: listPrs(r, c.url.searchParams.get("state") ?? undefined).filter((p) => !f || f.has(p.number)).map((p) => prJson(p, r)) };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/pulls$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const pr = createPr(c.actor, r, { title: c.body.title, intent: c.body.intent, body: c.body.body, head: String(c.body.head ?? ""), base: c.body.base || undefined, head_repo: c.body.head_repo || undefined });
    return { json: prJson(pr, r), status: 201, to: prPage(r, pr.number) };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/pulls/${N}$`), (c) => { const { repo, pr } = open(c); return { json: prJson(pr, repo, true) }; }],
  ["PATCH", new RegExp(`^/repos/${S}/${S}/pulls/${N}$`), (c) => {
    const { repo, pr } = open(c);
    return { json: prJson(editPr(c.actor, repo, pr, c.body), repo), to: prPage(repo, pr.number) };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/pulls/${N}/reviews$`), (c) => {
    const { repo, pr } = open(c);
    addReview(c.actor, repo, pr, { state: c.body.state, body: c.body.body });
    return { to: prPage(repo, pr.number) };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/pulls/${N}/comments$`), (c) => {
    const { repo, pr } = open(c);
    if (c.body.path !== undefined && c.body.path !== "") {
      addLineComment(c.actor, repo, pr, c.body);
      return { status: 201, to: `${prPage(repo, pr.number)}#diff` };
    }
    addComment(c.actor, repo, pr, String(c.body.body ?? ""));
    return { to: prPage(repo, pr.number) };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/pulls/${N}/comments$`), (c) => {
    const { pr } = open(c);
    return { json: lineComments(pr).map((e) => ({ id: e.id, path: e.path, line: e.line, side: e.side, sha: e.sha, outdated: e.outdated, body: e.body, author: e.actor_name, author_kind: e.actor_kind, ts: e.ts })) };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/pulls/${N}/reviews/dismiss$`), (c) => {
    const { repo, pr } = open(c);
    dismissReview(c.actor, repo, pr, { user: c.body.user, reason: c.body.reason });
    return { to: prPage(repo, pr.number) };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/pulls/${N}/context$`), (c) => {
    const { repo, pr } = open(c);
    addContext(c.actor, repo, pr, String(c.body.kind ?? "note"), String(c.body.body ?? ""));
    return { to: prPage(repo, pr.number) };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/pulls/${N}/merge$`), (c) => {
    const { repo, pr } = open(c);
    const r = mergePr(c.actor, repo, pr, { method: c.body.method, delete_branch: c.body.delete_branch });
    return { json: r, status: "requested" in r && r.requested ? 202 : 200, to: prPage(repo, pr.number) };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/pulls/${N}/close$`), (c) => { const { repo, pr } = open(c); closePr(c.actor, repo, pr); return { to: prPage(repo, pr.number) }; }],
  ["POST", new RegExp(`^/repos/${S}/${S}/pulls/${N}/reopen$`), (c) => { const { repo, pr } = open(c); closePr(c.actor, repo, pr, true); return { to: prPage(repo, pr.number) }; }],

  ["GET", new RegExp(`^/repos/${S}/${S}/issues$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const f = filterNumbers(r, { label: c.url.searchParams.get("label"), assignee: c.url.searchParams.get("assignee") });
    return { json: listIssues(r, c.url.searchParams.get("state") ?? undefined).filter((i) => !f || f.has(i.number)).map((i) => ({ ...i, labels: itemLabels(r, i.number).map((l) => l.name), assignees: itemAssignees(r, i.number) })) };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/issues$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const i = createIssue(c.actor, r, c.body);
    return { json: i, status: 201, to: issuePage(r, i.number) };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/issues/${N}$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const i = getIssue(r, Number(c.m[2]));
    return { json: { ...i, labels: itemLabels(r, i.number).map((l) => l.name), assignees: itemAssignees(r, i.number), comments: issueComments(i) } };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/issues/${N}/comments$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const i = getIssue(r, Number(c.m[2]));
    commentIssue(c.actor, r, i, String(c.body.body ?? ""));
    return { to: issuePage(r, i.number) };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/issues/${N}/(close|reopen)$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const i = getIssue(r, Number(c.m[2]));
    setIssueState(c.actor, r, i, c.m[3] === "close" ? "closed" : "open");
    return { to: issuePage(r, i.number) };
  }],

  ["GET", /^\/notifications$/, (c) => { requireLogin(c.actor); return { json: listNotifications(c.actor.userId!) }; }],
  ["POST", /^\/notifications\/read$/, (c) => { requireLogin(c.actor); markAllRead(c.actor.userId!); return { to: "/notifications" }; }],
  ["GET", /^\/audit$/, (c) => { requireHuman(c.actor); return { json: auditForUser(c.actor.userId!) }; }],
];
