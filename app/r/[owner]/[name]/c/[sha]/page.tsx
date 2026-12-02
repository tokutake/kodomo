import { notFound } from "next/navigation";
import { commitDetail } from "@/lib/browse";
import { SHA_RE } from "@/lib/gitx";
import { commitStatus } from "@/lib/intent";
import { Diff, loadRepo, RepoHeader } from "@/lib/repoctx";
import { q } from "@/lib/db";
import { Badge } from "@/lib/ui";

export default async function Page({ params }: { params: Promise<{ owner: string; name: string; sha: string }> }) {
  const { owner, name, sha } = await params;
  const { repo, dir, isAdmin } = await loadRepo(owner, name);
  if (!SHA_RE.test(sha)) notFound();
  const c = commitDetail(dir, sha);
  if (!c) notFound();
  const st = commitStatus(repo, c.full);
  const ci = q.get<{ id: number; status: string; output: string }>("select id,status,output from ci_runs where repo_id=? and sha=? order by id desc limit 1", repo.id, c.full);
  return (
    <RepoHeader repo={repo} tab="commits" isAdmin={isAdmin}>
      <h2>{c.subject}</h2>
      <p className="muted"><code>{c.full.slice(0, 10)}</code> · {c.author} · {new Date(c.date * 1000).toLocaleString("ja-JP")}</p>
      <div className="card">
        {st.note ? (
          <>
            <div className="intent">{st.note.intent}</div>
            <p className="muted">自己申告（git notes）の記録。検証は <Badge s={st.self} /></p>
            <ul>{(st.note.checks ?? []).map((k, i) => (
              <li key={i}><Badge s={k.exit === 0 ? "ok" : "fail"} /> <code>{k.command}</code>{k.tail ? <pre>{k.tail}</pre> : null}</li>
            ))}</ul>
          </>
        ) : <p className="muted">意図の記録はありません。<code>bin/kodomo record {c.full.slice(0, 7)} --intent &quot;...&quot;</code></p>}
        <p>サーバー CI: <Badge s={st.ci} /></p>
        {ci?.output ? <pre>{ci.output}</pre> : null}
      </div>
      {c.body && <pre>{c.body}</pre>}
      <Diff text={c.diff} />
    </RepoHeader>
  );
}
