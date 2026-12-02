import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { accessLevel, ADMIN, WRITE } from "./perm";
import { getRepo, repoDir } from "./repos";
import { getActor, Flash } from "./ui";
import { starInfo } from "./stars";
import type { Repo } from "./perm";

export async function loadRepo(owner: string, name: string) {
  const actor = await getActor();
  const repo = getRepo(owner, name);
  if (!repo || accessLevel(repo, actor) < 1) notFound();
  const level = accessLevel(repo, actor);
  return { actor, repo, dir: repoDir(repo), level, canWrite: level >= WRITE, isAdmin: level >= ADMIN && actor.kind === "human" };
}

export async function cloneUrl(owner: string, name: string) {
  const h = await headers();
  return `http://${h.get("host") ?? "localhost"}/git/${owner}/${name}.git`;
}

export async function RepoHeader({ repo, tab, isAdmin, e, children }: { repo: Repo; tab: string; isAdmin: boolean; e?: string; children?: ReactNode }) {
  const base = `/r/${repo.owner}/${repo.name}`;
  const actor = await getActor();
  const st = starInfo(repo, actor);
  const tabs: [string, string, string][] = [["code", "コード", base], ["commits", "コミット", `${base}/commits`], ["branches", "ブランチ", `${base}/branches`], ["pulls", "プルリクエスト", `${base}/pulls`], ["issues", "Issue", `${base}/issues`], ["releases", "リリース", `${base}/releases`]];
  if (isAdmin) tabs.push(["settings", "設定", `${base}/settings`]);
  return (
    <>
      <h1><a href={`/u/${repo.owner}`}>{repo.owner}</a> / {repo.name} <span className="muted" style={{ fontSize: ".6em" }}>{repo.visibility === "public" ? "公開" : "非公開"}{repo.fork_of ? "・フォーク" : ""}</span>
        <span className="star">
          {actor.userId ? (
            <form method="post" action={`/api/repos/${repo.owner}/${repo.name}/star`} className="inline">
              {st.starred && <input type="hidden" name="_method" value="DELETE" />}<input type="hidden" name="_back" value={base} />
              <button className="plain">{st.starred ? "★ スター済み" : "☆ スター"}</button>
            </form>
          ) : <span>☆</span>} <a href={`${base}/stargazers`}>{st.count}</a>
        </span></h1>
      {repo.description && <p className="muted">{repo.description}</p>}
      <nav className="tabs">{tabs.map(([k, l, h]) => <a key={k} href={h} className={k === tab ? "cur" : ""}>{l}</a>)}</nav>
      <Flash e={e} />
      {children}
    </>
  );
}

export function Diff({ text }: { text: string }) {
  const lines = text.split("\n").slice(0, 4000);
  return (
    <pre className="diff">
      {lines.map((l, i) => (
        <div key={i} className={l.startsWith("+") && !l.startsWith("+++") ? "add" : l.startsWith("-") && !l.startsWith("---") ? "del" : l.startsWith("@@") ? "hunk" : ""}>{l || " "}</div>
      ))}
    </pre>
  );
}
