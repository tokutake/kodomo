import type { Route } from "./api";
import { compare, defaultRef, listBranches, listCommits, listTags, listTree, readBlob, readme, resolveRef, searchRepo } from "./browse";
import { bad, notFound } from "./errors";
import { mustRepo, listRepos, repoDir } from "./repos";

const S = "([^/]+)";
export const browseRoutes: Route[] = [
  ["GET", new RegExp(`^/repos/${S}/${S}/branches$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    return { json: { branches: listBranches(repoDir(r)), tags: listTags(repoDir(r)), default: defaultRef(r) } };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/tree$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const ref = c.url.searchParams.get("ref") || defaultRef(r) || "";
    const sha = resolveRef(repoDir(r), ref);
    if (!sha) throw notFound("ref が見つかりません");
    const t = listTree(repoDir(r), sha, c.url.searchParams.get("path") ?? "");
    if (!t) throw notFound("パスが見つかりません");
    return { json: { ref, sha, entries: t } };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/blob$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const ref = c.url.searchParams.get("ref") || defaultRef(r) || "";
    const sha = resolveRef(repoDir(r), ref);
    const b = sha ? readBlob(repoDir(r), sha, c.url.searchParams.get("path") ?? "") : null;
    if (!b) throw notFound("ファイルが見つかりません");
    return { json: b };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/readme$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const sha = resolveRef(repoDir(r), defaultRef(r) || "");
    return { json: (sha && readme(repoDir(r), sha)) || null };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/commits$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const sha = resolveRef(repoDir(r), c.url.searchParams.get("ref") || defaultRef(r) || "");
    return { json: sha ? listCommits(repoDir(r), sha, 50) : [] };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/compare$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const base = c.url.searchParams.get("base") ?? "", head = c.url.searchParams.get("head") ?? "";
    const x = compare(repoDir(r), base, head);
    if (!x) throw notFound("ref が見つかりません");
    return { json: { ahead: x.ahead, behind: x.behind, commits: x.commits, stat: x.stat } };
  }],
  ["GET", /^\/search$/, (c) => {
    const qs = c.url.searchParams.get("q") ?? "";
    if (!qs.trim()) throw bad("q が必要です");
    return { json: listRepos(c.actor).slice(0, 40).flatMap((r) => searchRepo(r, qs, 15)) };
  }],
];
