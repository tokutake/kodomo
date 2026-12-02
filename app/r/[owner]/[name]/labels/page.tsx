import { LabelChip } from "@/lib/itemside";
import { listLabels } from "@/lib/labels";
import { loadRepo, RepoHeader } from "@/lib/repoctx";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ e?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  const { repo, isAdmin, canWrite } = await loadRepo(owner, name);
  const base = `/r/${repo.owner}/${repo.name}`;
  const api = `/api/repos/${repo.owner}/${repo.name}/labels`;
  const ls = listLabels(repo);
  return (
    <RepoHeader repo={repo} tab="issues" isAdmin={isAdmin} e={sp.e}>
      <h2>ラベル</h2>
      <table><tbody>{ls.map((l) => (
        <tr key={l.id}>
          <td><LabelChip l={l} /></td><td className="muted">{l.description}</td>
          <td><a href={`${base}/issues?label=${encodeURIComponent(l.name)}`}>Issue</a> · <a href={`${base}/pulls?label=${encodeURIComponent(l.name)}`}>PR</a></td>
          <td>{canWrite && (
            <form method="post" action={`${api}/${encodeURIComponent(l.name)}`} className="inline">
              <input type="hidden" name="_method" value="DELETE" /><input type="hidden" name="_back" value={`${base}/labels`} />
              <button className="danger">削除</button>
            </form>)}</td>
        </tr>
      ))}{!ls.length && <tr><td className="muted">ラベルがありません</td></tr>}</tbody></table>
      {canWrite && (
        <form method="post" action={api}>
          <input type="hidden" name="_back" value={`${base}/labels`} />
          <h3>新しいラベル</h3>
          <input name="name" placeholder="名前" required />{" "}
          <input name="color" placeholder="色（例: d73a4a）" defaultValue="8c959f" size={8} />{" "}
          <input name="description" placeholder="説明" />{" "}
          <button>作成</button>
        </form>
      )}
    </RepoHeader>
  );
}
