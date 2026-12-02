import { combined } from "@/lib/intent";
import { listPrs, prVerification } from "@/lib/prs";
import { loadRepo, RepoHeader } from "@/lib/repoctx";
import { RowLabels } from "@/lib/itemside";
import { filterNumbers } from "@/lib/labels";
import { ago, Badge } from "@/lib/ui";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ state?: string; e?: string; label?: string; assignee?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  const { repo, isAdmin } = await loadRepo(owner, name);
  const base = `/r/${repo.owner}/${repo.name}`;
  const state = ["open", "merged", "closed"].includes(sp.state ?? "") ? sp.state! : "open";
  const f = filterNumbers(repo, { label: sp.label, assignee: sp.assignee });
  const rows = listPrs(repo, state).filter((p) => !f || f.has(p.number));
  const keep = (s: string) => { const u = new URLSearchParams({ state: s }); if (sp.label) u.set("label", sp.label); if (sp.assignee) u.set("assignee", sp.assignee); return `${base}/pulls?${u}`; };
  return (
    <RepoHeader repo={repo} tab="pulls" isAdmin={isAdmin} e={sp.e}>
      <div className="row">
        {["open", "merged", "closed"].map((s) => <a key={s} href={keep(s)} style={{ fontWeight: s === state ? 700 : 400 }}>{s === "open" ? "オープン" : s === "merged" ? "マージ済み" : "クローズ"}</a>)}
        {(sp.label || sp.assignee) && <span className="muted">絞り込み: {sp.label && `ラベル「${sp.label}」`} {sp.assignee && `担当 ${sp.assignee}`} <a href={`${base}/pulls?state=${state}`}>解除</a></span>}
        <span style={{ flex: 1 }} />
        <a href={`${base}/labels`}>ラベル</a>
        <a href={`${base}/pulls/new`}>新しいプルリクエスト</a>
      </div>
      <table>
        <thead><tr><th>#</th><th>意図</th><th>検証</th><th>作者</th><th>更新</th></tr></thead>
        <tbody>{rows.map((p) => {
          const v = prVerification(p, repo);
          return (
            <tr key={p.id}>
              <td><a href={`${base}/pulls/${p.number}`}>#{p.number}</a></td>
              <td><span className="intent">{p.intent}</span><div className="muted">#{p.number} {p.title} · {p.head_branch} → {p.base_branch}<RowLabels repo={repo} kind="pulls" number={p.number} /></div></td>
              <td>{p.state === "open" ? <Badge s={combined(v.self, v.ci)} /> : <Badge s={p.state} />}</td>
              <td><Badge s={p.author_kind} /> </td><td className="muted">{ago(p.updated_at)}</td>
            </tr>
          );
        })}
        {!rows.length && <tr><td colSpan={5} className="muted">なし</td></tr>}</tbody>
      </table>
    </RepoHeader>
  );
}
