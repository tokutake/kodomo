import { listRepos } from "@/lib/repos";
import { Badge, getActor } from "@/lib/ui";

export default async function Home() {
  const a = await getActor();
  const repos = listRepos(a);
  return (
    <>
      <h1>リポジトリ</h1>
      {!a.userId && <p className="muted">公開リポジトリのみ表示しています。<a href="/login">ログイン</a>すると自分のものも見られます。</p>}
      <table>
        <thead><tr><th>名前</th><th>説明</th><th>公開範囲</th></tr></thead>
        <tbody>
          {repos.map((r) => (
            <tr key={r.id}>
              <td><a href={`/r/${r.owner}/${r.name}`}>{r.owner}/{r.name}</a></td>
              <td>{r.description}</td>
              <td><span className="muted">{r.visibility === "public" ? "公開" : "非公開"}</span></td>
            </tr>
          ))}
          {!repos.length && <tr><td colSpan={3} className="muted">リポジトリがありません</td></tr>}
        </tbody>
      </table>
    </>
  );
}
export const dynamic = "force-dynamic";
