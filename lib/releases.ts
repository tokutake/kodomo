import { audit } from "./audit";
import { type Actor, requireHuman, requireLogin } from "./auth";
import { resolveRef } from "./browse";
import { now, q } from "./db";
import { bad, conflict, notFound } from "./errors";
import { git, validRef } from "./gitx";
import { notify } from "./notify";
import { type Repo, requireRead, requireWrite } from "./perm";
import { repoDir } from "./repos";
import { emit } from "./webhooks";

export type Release = {
  id: number; repo_id: number; tag: string; title: string; body: string; prerelease: number;
  author_name: string; author_kind: string; created_at: number;
};
const truthy = (v: unknown) => v === true || v === "1" || v === "on" || v === "true";

export function listReleases(repo: Repo) {
  const dir = repoDir(repo);
  return q.all<Release>("select * from releases where repo_id=? order by created_at desc, id desc", repo.id)
    .map((r) => ({ ...r, sha: resolveRef(dir, `refs/tags/${r.tag}`) }));
}
export function getRelease(repo: Repo, tag: string) {
  const r = q.get<Release>("select * from releases where repo_id=? and tag=?", repo.id, tag);
  if (!r) throw notFound("リリースが見つかりません");
  return { ...r, sha: resolveRef(repoDir(repo), `refs/tags/${r.tag}`) };
}

/** タグにタイトルと説明を付けたもの。タグがなければ target（既定はデフォルトブランチ）に作る */
export function createRelease(actor: Actor, repo: Repo, a: { tag?: string; target?: string; title?: string; body?: string; prerelease?: unknown }) {
  requireLogin(actor);
  requireWrite(repo, actor);
  const tag = String(a.tag ?? "").trim();
  if (!validRef(tag) || tag.includes("/")) throw bad("タグ名が不正です（例: v1.0.0）");
  if (q.get("select 1 from releases where repo_id=? and tag=?", repo.id, tag)) throw conflict("このタグのリリースは既にあります");
  const dir = repoDir(repo);
  let created = false;
  if (!resolveRef(dir, `refs/tags/${tag}`)) {
    if (git(dir, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}`]).code === 0) throw bad("タグがコミットを指していません");
    const target = String(a.target || repo.default_branch);
    const sha = resolveRef(dir, target);
    if (!sha) throw notFound("target のブランチかコミットが見つかりません");
    // 既存のタグは上書きしない（"" は「存在しないこと」を条件にする）
    if (git(dir, ["update-ref", `refs/tags/${tag}`, sha, ""]).code !== 0) throw conflict("タグを作れませんでした");
    created = true;
  }
  const title = String(a.title ?? "").trim() || tag;
  q.run("insert into releases(repo_id,tag,title,body,prerelease,author_id,author_name,author_kind,created_at) values(?,?,?,?,?,?,?,?,?)",
    repo.id, tag, title.slice(0, 200), String(a.body ?? "").slice(0, 50000), truthy(a.prerelease) ? 1 : 0, actor.userId, actor.name, actor.kind, now());
  audit(actor, "release.create", repo, `${tag}${created ? "（タグ作成）" : ""}`);
  const watchers = q.all<{ user_id: number }>("select user_id from stars where repo_id=?", repo.id).map((x) => x.user_id);
  notify(watchers, `${repo.owner}/${repo.name} のリリース ${title} が公開されました`, `/r/${repo.owner}/${repo.name}/releases`, actor.kind === "human" ? actor.userId : null);
  emit(repo, "release", { action: "published", tag, title, by: actor.name, by_kind: actor.kind });
  return getRelease(repo, tag);
}

/** リリースの削除は人のみ。タグも消すかは選べる（タグの削除は参照の削除なので AI には許さない） */
export function deleteRelease(actor: Actor, repo: Repo, tag: string, a: { delete_tag?: unknown } = {}) {
  requireHuman(actor);
  requireRead(repo, actor);
  requireWrite(repo, actor);
  getRelease(repo, tag);
  q.run("delete from releases where repo_id=? and tag=?", repo.id, tag);
  if (truthy(a.delete_tag)) git(repoDir(repo), ["update-ref", "-d", `refs/tags/${tag}`]);
  audit(actor, "release.delete", repo, `${tag}${truthy(a.delete_tag) ? "（タグも削除）" : ""}`);
  emit(repo, "release", { action: "deleted", tag, by: actor.name });
}
