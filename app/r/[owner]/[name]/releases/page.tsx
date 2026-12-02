import { enc } from "@/lib/codeview";
import { Markdown } from "@/lib/markdown";
import { listReleases } from "@/lib/releases";
import { loadRepo, RepoHeader } from "@/lib/repoctx";
import { ago, Badge } from "@/lib/ui";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ e?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  const { repo, actor, isAdmin, canWrite } = await loadRepo(owner, name);
  const base = `/r/${repo.owner}/${repo.name}`;
  const api = `/api/repos/${repo.owner}/${repo.name}/releases`;
  const rs = listReleases(repo);
  return (
    <RepoHeader repo={repo} tab="releases" isAdmin={isAdmin} e={sp.e}>
      <h2>リリース</h2>
      {rs.map((r, i) => (
        <div key={r.id} className="card" id={r.tag}>
          <h3>{r.title} {i === 0 && !r.prerelease && <span className="badge ok">最新</span>} {r.prerelease ? <span className="badge dash">プレリリース</span> : null}</h3>
          <p className="muted">
            タグ <a href={`${base}?ref=${enc(r.tag)}`}><code>{r.tag}</code></a>
            {r.sha && <> · <a href={`${base}/c/${r.sha}`}><code>{r.sha.slice(0, 7)}</code></a></>} · <Badge s={r.author_kind} /> {r.author_name} · {ago(r.created_at)}
          </p>
          {r.body && <Markdown text={r.body} base={base} />}
          {r.sha && <p>ソースコード: <a href={`${base}/archive/${enc(r.tag)}?format=tar.gz`}>tar.gz</a> · <a href={`${base}/archive/${enc(r.tag)}?format=zip`}>zip</a></p>}
          {canWrite && actor.kind === "human" && (
            <form method="post" action={`${api}/${enc(r.tag)}`} className="inline">
              <input type="hidden" name="_method" value="DELETE" /><input type="hidden" name="_back" value={`${base}/releases`} />
              <label><input type="checkbox" name="delete_tag" value="1" /> タグも削除</label> <button className="danger">リリースを削除</button>
            </form>
          )}
        </div>
      ))}
      {!rs.length && <p className="muted">リリースはまだありません。</p>}
      {canWrite && (
        <form method="post" action={api}>
          <input type="hidden" name="_back" value={`${base}/releases`} />
          <h3>新しいリリース</h3>
          <p><input name="tag" placeholder="タグ（例: v1.0.0）" required />{" "}
            <input name="target" placeholder={`タグがなければ作る場所（既定: ${repo.default_branch}）`} size={34} /></p>
          <p><input name="title" placeholder="タイトル" style={{ width: "70%" }} /></p>
          <p><textarea name="body" placeholder="変更点（Markdown）" /></p>
          <p><label><input type="checkbox" name="prerelease" value="1" /> プレリリース</label> <button>公開</button></p>
        </form>
      )}
    </RepoHeader>
  );
}
