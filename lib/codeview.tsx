import { defaultRef, listBranches, listCommits, listTags, listTree, readme, resolveRef } from "./browse";
import { combined, commitStatus } from "./intent";
import { Markdown } from "./markdown";
import { cloneUrl, loadRepo, RepoHeader } from "./repoctx";
import { Badge, ago } from "./ui";

export const enc = encodeURIComponent;

export function RefPicker({ base, refName, path, dir }: { base: string; refName: string; path: string; dir: string }) {
  const bs = listBranches(dir).map((b) => b.name), ts = listTags(dir).map((t) => t.name);
  return (
    <form action={path ? `${base}/tree` : base} method="get" className="inline">
      {path ? <input type="hidden" name="path" value={path} /> : null}
      <select name="ref" defaultValue={refName}>
        {bs.map((b) => <option key={`b${b}`} value={b}>ブランチ: {b}</option>)}
        {ts.map((t) => <option key={`t${t}`} value={t}>タグ: {t}</option>)}
      </select>{" "}
      <button className="plain">切り替え</button>
    </form>
  );
}

export function Crumbs({ base, refName, path }: { base: string; refName: string; path: string }) {
  const parts = path ? path.split("/") : [];
  return (
    <p>
      <a href={`${base}?ref=${enc(refName)}`}>root</a>
      {parts.map((p, i) => {
        const sub = parts.slice(0, i + 1).join("/");
        return <span key={sub}> / <a href={`${base}/tree?ref=${enc(refName)}&path=${enc(sub)}`}>{p}</a></span>;
      })}
    </p>
  );
}

export async function CodeView({ owner, name, ref, path, e }: { owner: string; name: string; ref?: string; path: string; e?: string }) {
  const { repo, dir, canWrite, isAdmin, actor } = await loadRepo(owner, name);
  const base = `/r/${repo.owner}/${repo.name}`;
  const refName = ref || defaultRef(repo);
  const sha = refName ? resolveRef(dir, refName) : null;
  const url = await cloneUrl(repo.owner, repo.name);
  if (!refName || !sha) {
    return (
      <RepoHeader repo={repo} tab="code" isAdmin={isAdmin} e={e}>
        <div className="card">
          <p>{refName ? `ブランチ「${refName}」が見つかりません。` : "まだコミットがありません。"}</p>
          {canWrite && (
            <pre>{`git clone ${url}\ncd ${repo.name}\n# ... ファイルを追加してコミット ...\ngit push origin main   # 初回のみ main への直接 push が可能です`}</pre>
          )}
        </div>
      </RepoHeader>
    );
  }
  const entries = listTree(dir, sha, path);
  const last = listCommits(dir, sha, 1)[0];
  const st = last ? commitStatus(repo, last.sha) : null;
  const rd = !path ? readme(dir, sha) : null;
  return (
    <RepoHeader repo={repo} tab="code" isAdmin={isAdmin} e={e}>
      <div className="row">
        <RefPicker base={base} refName={refName} path={path} dir={dir} />
        <span className="sp" style={{ flex: 1 }} />
        {actor.userId && actor.kind === "human" && (
          <form method="post" action={`/api/repos/${repo.owner}/${repo.name}/fork`} className="inline">
            <input type="hidden" name="_back" value={base} /><button className="plain">フォーク</button>
          </form>
        )}
      </div>
      <p className="muted">クローン: <code>{url}</code></p>
      <Crumbs base={base} refName={refName} path={path} />
      {last && (
        <div className="card">
          <a href={`${base}/c/${last.sha}`}>{st?.note ? <b>{st.note.intent}</b> : last.subject}</a>{" "}
          <Badge s={combined(st!.self, st!.ci)} /> <span className="muted">{last.author} · {ago(last.date)} · <code>{last.short}</code></span>
        </div>
      )}
      {entries ? (
        <table>
          <tbody>
            {path && <tr><td colSpan={2}><a href={`${base}/tree?ref=${enc(refName)}&path=${enc(path.split("/").slice(0, -1).join("/"))}`}>..</a></td></tr>}
            {entries.map((en) => {
              const p = path ? `${path}/${en.name}` : en.name;
              return (
                <tr key={en.name}>
                  <td>{en.type === "tree" ? "📁 " : "📄 "}
                    <a href={en.type === "tree" ? `${base}/tree?ref=${enc(refName)}&path=${enc(p)}` : `${base}/blob?ref=${enc(refName)}&path=${enc(p)}`}>{en.name}</a></td>
                  <td className="muted">{en.size !== null ? `${en.size} B` : ""}</td>
                </tr>
              );
            })}
            {!entries.length && <tr><td className="muted">空のディレクトリ</td></tr>}
          </tbody>
        </table>
      ) : <p className="muted">パスが見つかりません</p>}
      {rd && (<div className="card"><h3>{rd.name}</h3><Markdown text={rd.text} /></div>)}
    </RepoHeader>
  );
}
