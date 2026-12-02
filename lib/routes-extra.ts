import type { Route } from "./api";
import { q } from "./db";
import { notFound } from "./errors";
import {
  addAssignee, addItemLabel, createLabel, deleteLabel, itemAssignees, itemLabels, listLabels, removeAssignee, removeItemLabel, setItemLabels,
} from "./labels";
import { getAccount, mustRepo, type Repo } from "./repos";
import { star, stargazers, starInfo, starredBy } from "./stars";
import { createRelease, deleteRelease, getRelease, listReleases } from "./releases";

const S = "([^/]+)";
const N = "(\\d+)";
const K = "(issues|pulls)";

/** Issue か PR か（番号は共通）。URL の種類と実体が一致しなければ 404 */
export function mustItem(repo: Repo, kind: string, n: number) {
  const table = kind === "pulls" ? "prs" : "issues";
  if (!q.get(`select 1 from ${table} where repo_id=? and number=?`, repo.id, n)) throw notFound(kind === "pulls" ? "プルリクエストが見つかりません" : "Issue が見つかりません");
  return `/r/${repo.owner}/${repo.name}/${kind}/${n}`;
}

export const extraRoutes: Route[] = [
  // ---- リリース ----
  ["GET", new RegExp(`^/repos/${S}/${S}/releases$`), (c) => ({ json: listReleases(mustRepo(c.m[0], c.m[1], c.actor)) })],
  ["POST", new RegExp(`^/repos/${S}/${S}/releases$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    return { json: createRelease(c.actor, r, c.body), status: 201, to: `/r/${r.owner}/${r.name}/releases` };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/releases/${S}$`), (c) => ({ json: getRelease(mustRepo(c.m[0], c.m[1], c.actor), c.m[2]) })],
  ["DELETE", new RegExp(`^/repos/${S}/${S}/releases/${S}$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    deleteRelease(c.actor, r, c.m[2], c.body);
    return { to: `/r/${r.owner}/${r.name}/releases` };
  }],

  // ---- スター ----
  ["GET", new RegExp(`^/repos/${S}/${S}/star$`), (c) => ({ json: starInfo(mustRepo(c.m[0], c.m[1], c.actor), c.actor) })],
  ["POST", new RegExp(`^/repos/${S}/${S}/star$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    return { json: star(c.actor, r, true), to: `/r/${r.owner}/${r.name}` };
  }],
  ["DELETE", new RegExp(`^/repos/${S}/${S}/star$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    return { json: star(c.actor, r, false), to: `/r/${r.owner}/${r.name}` };
  }],
  ["GET", new RegExp(`^/repos/${S}/${S}/stargazers$`), (c) => ({ json: stargazers(mustRepo(c.m[0], c.m[1], c.actor)) })],
  ["GET", new RegExp(`^/users/${S}/starred$`), (c) => {
    if (!getAccount(c.m[0])) throw notFound("ユーザーが見つかりません");
    return { json: starredBy(c.m[0], c.actor).map((r) => ({ owner: r.owner, name: r.name, description: r.description })) };
  }],

  // ---- ラベル ----
  ["GET", new RegExp(`^/repos/${S}/${S}/labels$`), (c) => ({ json: listLabels(mustRepo(c.m[0], c.m[1], c.actor)) })],
  ["POST", new RegExp(`^/repos/${S}/${S}/labels$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    return { json: createLabel(c.actor, r, c.body), status: 201, to: `/r/${r.owner}/${r.name}/labels` };
  }],
  ["DELETE", new RegExp(`^/repos/${S}/${S}/labels/${S}$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    deleteLabel(c.actor, r, c.m[2]);
    return { to: `/r/${r.owner}/${r.name}/labels` };
  }],
  ["POST", new RegExp(`^/repos/${S}/${S}/${K}/${N}/labels$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const n = Number(c.m[3]);
    const to = mustItem(r, c.m[2], n);
    if (Array.isArray(c.body.labels)) setItemLabels(c.actor, r, n, c.body.labels);
    else addItemLabel(c.actor, r, n, String(c.body.label ?? ""));
    return { json: itemLabels(r, n), to };
  }],
  ["DELETE", new RegExp(`^/repos/${S}/${S}/${K}/${N}/labels/${S}$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const n = Number(c.m[3]);
    const to = mustItem(r, c.m[2], n);
    removeItemLabel(c.actor, r, n, c.m[4]);
    return { json: itemLabels(r, n), to };
  }],
  // ---- 担当者 ----
  ["POST", new RegExp(`^/repos/${S}/${S}/${K}/${N}/assignees$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const n = Number(c.m[3]);
    const to = mustItem(r, c.m[2], n);
    addAssignee(c.actor, r, n, String(c.body.user ?? ""), to);
    return { json: itemAssignees(r, n), to };
  }],
  ["DELETE", new RegExp(`^/repos/${S}/${S}/${K}/${N}/assignees/${S}$`), (c) => {
    const r = mustRepo(c.m[0], c.m[1], c.actor);
    const n = Number(c.m[3]);
    const to = mustItem(r, c.m[2], n);
    removeAssignee(c.actor, r, n, c.m[4]);
    return { json: itemAssignees(r, n), to };
  }],
];
