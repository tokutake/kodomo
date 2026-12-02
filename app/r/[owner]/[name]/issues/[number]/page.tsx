import { notFound, redirect } from "next/navigation";
import { ItemSide } from "@/lib/itemside";
import { linkedPrs } from "@/lib/prs";
import { getIssue, issueComments } from "@/lib/issues";
import { Markdown } from "@/lib/markdown";
import { loadRepo, RepoHeader } from "@/lib/repoctx";
import { q } from "@/lib/db";
import { ago, Badge } from "@/lib/ui";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string; number: string }>; searchParams: Promise<{ e?: string }> }) {
  const { owner, name, number } = await params;
  const sp = await searchParams;
  const { repo, actor, isAdmin, canWrite } = await loadRepo(owner, name);
  if (!/^\d+$/.test(number)) notFound();
  let i;
  try { i = getIssue(repo, Number(number)); } catch {
    // GitHub と同じく、#N が PR ならそちらへ
    if (q.get("select 1 from prs where repo_id=? and number=?", repo.id, Number(number))) redirect(`/r/${repo.owner}/${repo.name}/pulls/${number}`);
    notFound();
  }
  const cs = issueComments(i);
  const rb = `/r/${repo.owner}/${repo.name}`;
  const prs = linkedPrs(repo, i.number);
  const author = q.get<{ name: string }>("select name from accounts where id=?", i.author_id)?.name;
  const me = `/r/${repo.owner}/${repo.name}/issues/${i.number}`;
  const api = `/api/repos/${repo.owner}/${repo.name}/issues/${i.number}`;
  return (
    <RepoHeader repo={repo} tab="issues" isAdmin={isAdmin} e={sp.e}>
      <h2>#{i.number} {i.title} <Badge s={i.state} /></h2>
      <p className="muted"><Badge s={i.author_kind} /> {author} · {ago(i.created_at)}</p>
      <ItemSide repo={repo} kind="issues" number={i.number} canWrite={canWrite} />
      {prs.length > 0 && <p>関連する PR: {prs.map((p) => <span key={p.id}><a href={`${rb}/pulls/${p.number}`}>#{p.number} {p.title}</a> <Badge s={p.state} /> </span>)}<span className="muted">（既定ブランチにマージされるとこの Issue は閉じます）</span></p>}
      <div className="card"><Markdown text={i.body || "（本文なし）"} base={rb} /></div>
      {cs.map((c) => <div key={c.id} className="event"><b>{c.author_name}</b> <Badge s={c.author_kind} /> <span className="muted">{ago(c.ts)}</span><Markdown text={c.body} base={rb} /></div>)}
      {actor.userId && (
        <>
          <form method="post" action={`${api}/comments`}><input type="hidden" name="_back" value={me} /><textarea name="body" placeholder="コメント" required /><button>コメント</button></form>
          <form method="post" action={`${api}/${i.state === "open" ? "close" : "reopen"}`} className="inline"><input type="hidden" name="_back" value={me} /><button className="plain">{i.state === "open" ? "クローズ" : "再オープン"}</button></form>
        </>
      )}
    </RepoHeader>
  );
}
