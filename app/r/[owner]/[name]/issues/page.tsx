import { RowLabels } from "@/lib/itemside";
import { listIssues } from "@/lib/issues";
import { filterNumbers } from "@/lib/labels";
import { loadRepo, RepoHeader } from "@/lib/repoctx";
import { ago, Badge } from "@/lib/ui";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ state?: string; e?: string; label?: string; assignee?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  const { repo, isAdmin } = await loadRepo(owner, name);
  const base = `/r/${repo.owner}/${repo.name}`;
  const state = sp.state === "closed" ? "closed" : "open";
  const f = filterNumbers(repo, { label: sp.label, assignee: sp.assignee });
  const rows = listIssues(repo, state).filter((i) => !f || f.has(i.number));
  const keep = (s: string) => { const u = new URLSearchParams({ state: s }); if (sp.label) u.set("label", sp.label); if (sp.assignee) u.set("assignee", sp.assignee); return `${base}/issues?${u}`; };
  return (
    <RepoHeader repo={repo} tab="issues" isAdmin={isAdmin} e={sp.e}>
      <div className="row">
        <a href={keep("open")} style={{ fontWeight: state === "open" ? 700 : 400 }}>オープン</a><a href={keep("closed")} style={{ fontWeight: state === "closed" ? 700 : 400 }}>クローズ</a>
        {(sp.label || sp.assignee) && <span className="muted">絞り込み: {sp.label && `ラベル「${sp.label}」`} {sp.assignee && `担当 ${sp.assignee}`} <a href={`${base}/issues?state=${state}`}>解除</a></span>}
        <span style={{ flex: 1 }} /><a href={`${base}/labels`}>ラベル</a><a href={`${base}/issues/new`}>新しい Issue</a>
      </div>
      <table><tbody>{rows.map((i) => (
        <tr key={i.id}><td><a href={`${base}/issues/${i.number}`}>#{i.number} {i.title}</a><RowLabels repo={repo} kind="issues" number={i.number} /></td><td><Badge s={i.author_kind} /> {i.author}</td><td className="muted">{ago(i.updated_at)}</td></tr>
      ))}{!rows.length && <tr><td className="muted">なし</td></tr>}</tbody></table>
    </RepoHeader>
  );
}
