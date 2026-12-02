import { loadRepo, RepoHeader } from "@/lib/repoctx";
import { stargazers } from "@/lib/stars";
import { ago } from "@/lib/ui";

export default async function Page({ params }: { params: Promise<{ owner: string; name: string }> }) {
  const { owner, name } = await params;
  const { repo, isAdmin } = await loadRepo(owner, name);
  const xs = stargazers(repo);
  return (
    <RepoHeader repo={repo} tab="code" isAdmin={isAdmin}>
      <h2>スターした人</h2>
      <ul>{xs.map((x) => <li key={x.name}><a href={`/u/${x.name}`}>{x.name}</a> <span className="muted">{ago(x.ts)}</span></li>)}
        {!xs.length && <li className="muted">まだいません</li>}</ul>
    </RepoHeader>
  );
}
