import { listTokens } from "@/lib/auth";
import { Flash, getActor } from "@/lib/ui";

export default async function Settings({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const sp = await searchParams;
  const a = await getActor();
  if (!a.userId) return <p>ログインが必要です。<a href="/login">ログイン</a></p>;
  const tokens = listTokens(a) as { id: number; name: string; kind: string; created_at: number; last_used: number | null }[];
  return (
    <>
      <h1>設定</h1>
      <Flash e={sp.e} />
      <h2>アクセストークン</h2>
      <p className="muted">git の push / clone では、パスワード欄にトークンを入れます。<b>agent</b> は AI エージェント用で、マージ・承認・管理操作・ブランチ削除ができません。</p>
      <table><thead><tr><th>名前</th><th>種別</th><th>最終使用</th><th /></tr></thead><tbody>
        {tokens.map((t) => (
          <tr key={t.id}><td>{t.name}</td><td><span className={`badge ${t.kind}`}>{t.kind}</span></td>
            <td>{t.last_used ? new Date(t.last_used * 1000).toLocaleString("ja-JP") : "-"}</td>
            <td><form method="post" action={`/api/tokens/${t.id}`} className="inline"><input type="hidden" name="_method" value="DELETE" /><button className="danger">削除</button></form></td></tr>
        ))}</tbody></table>
      <form method="post" action="/api/tokens">
        <input type="hidden" name="_back" value="/settings" />
        <input name="name" placeholder="トークン名" required />{" "}
        <select name="kind"><option value="human">human</option><option value="agent">agent</option></select>{" "}
        <button>発行</button>
      </form>
    </>
  );
}
