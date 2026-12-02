import { searchRepo } from "@/lib/browse";
import { enc } from "@/lib/codeview";
import { listRepos } from "@/lib/repos";
import { getActor } from "@/lib/ui";

export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const a = await getActor();
  const repos = q.trim() ? listRepos(a) : [];
  const nameHits = q.trim() ? listRepos(a, { query: q }) : [];
  const groups = repos.slice(0, 40).map((r) => ({ r, hits: searchRepo(r, q, 15) })).filter((g) => g.hits.length);
  return (
    <>
      <h1>検索</h1>
      <form method="get" action="/search"><input name="q" defaultValue={q} style={{ width: "50%" }} /> <button>検索</button></form>
      {q && !groups.length && !nameHits.length && <p className="muted">見つかりませんでした</p>}
      {nameHits.length > 0 && <><h2>リポジトリ</h2><ul>{nameHits.map((r) => <li key={r.id}><a href={`/r/${r.owner}/${r.name}`}>{r.owner}/{r.name}</a> <span className="muted">{r.description}</span></li>)}</ul></>}
      {groups.map(({ r, hits }) => (
        <div key={r.id}>
          <h2><a href={`/r/${r.owner}/${r.name}`}>{r.owner}/{r.name}</a></h2>
          <table><tbody>{hits.map((h, i) => (
            <tr key={i}><td><span className="muted">{h.kind === "code" ? "コード" : h.kind === "commit" ? "コミット" : "意図"}</span></td>
              <td>{h.kind === "code" ? <a href={`/r/${h.repo}/blob?ref=${enc(h.ref)}&path=${enc(h.path!)}`}>{h.path}:{h.line}</a> : <a href={`/r/${h.repo}/c/${h.sha}`}><code>{h.sha.slice(0, 7)}</code></a>}</td>
              <td><code>{h.text}</code></td></tr>))}</tbody></table>
        </div>
      ))}
    </>
  );
}
