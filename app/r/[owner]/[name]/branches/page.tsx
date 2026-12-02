import { listBranches, listTags } from "@/lib/browse";
import { enc } from "@/lib/codeview";
import { isProtected } from "@/lib/repos";
import { loadRepo, RepoHeader } from "@/lib/repoctx";
import { ago } from "@/lib/ui";

export default async function Page({ params }: { params: Promise<{ owner: string; name: string }> }) {
  const { owner, name } = await params;
  const { repo, dir, isAdmin } = await loadRepo(owner, name);
  const base = `/r/${repo.owner}/${repo.name}`;
  const bs = listBranches(dir), ts = listTags(dir);
  return (
    <RepoHeader repo={repo} tab="branches" isAdmin={isAdmin}>
      <h2>ブランチ</h2>
      <table><tbody>{bs.map((b) => (
        <tr key={b.name}>
          <td><a href={`${base}?ref=${enc(b.name)}`}>{b.name}</a> {isProtected(repo, b.name) && <span className="muted">🔒保護</span>}{b.name === repo.default_branch && <span className="muted"> 既定</span>}</td>
          <td className="muted">{b.subject}</td><td className="muted">{b.author} · {ago(b.date)}</td>
          <td>{b.name !== repo.default_branch && <a href={`${base}/compare?base=${enc(repo.default_branch)}&head=${enc(b.name)}`}>比較</a>}</td>
        </tr>))}
        {!bs.length && <tr><td className="muted">ブランチがありません</td></tr>}</tbody></table>
      <h2>タグ</h2>
      <table><tbody>{ts.map((t) => <tr key={t.name}><td><a href={`${base}?ref=${enc(t.name)}`}>{t.name}</a></td><td className="muted">{t.subject}</td><td className="muted">{ago(t.date)}</td></tr>)}
        {!ts.length && <tr><td className="muted">タグがありません</td></tr>}</tbody></table>
    </RepoHeader>
  );
}
