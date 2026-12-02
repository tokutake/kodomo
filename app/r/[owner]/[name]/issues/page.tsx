import { listIssues } from "@/lib/issues";
import { loadRepo, RepoHeader } from "@/lib/repoctx";
import { ago, Badge } from "@/lib/ui";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ state?: string; e?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  const { repo, isAdmin } = await loadRepo(owner, name);
  const base = `/r/${repo.owner}/${repo.name}`;
  const state = sp.state === "closed" ? "closed" : "open";
  const rows = listIssues(repo, state);
  return (
    <RepoHeader repo={repo} tab="issues" isAdmin={isAdmin} e={sp.e}>
      <div className="row"><a href={`${base}/issues?state=open`}>オープン</a><a href={`${base}/issues?state=closed`}>クローズ</a><span style={{ flex: 1 }} /><a href={`${base}/issues/new`}>新しい Issue</a></div>
      <table><tbody>{rows.map((i) => (
        <tr key={i.id}><td><a href={`${base}/issues/${i.number}`}>#{i.number} {i.title}</a></td><td><Badge s={i.author_kind} /> {i.author}</td><td className="muted">{ago(i.updated_at)}</td></tr>
      ))}{!rows.length && <tr><td className="muted">なし</td></tr>}</tbody></table>
    </RepoHeader>
  );
}
