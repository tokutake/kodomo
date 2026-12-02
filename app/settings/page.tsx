import { listTokens } from "@/lib/auth";
import { auditForUser } from "@/lib/audit";
import { listKeys } from "@/lib/ssh";
import { ago, Badge, Flash, getActor } from "@/lib/ui";

export default async function Settings({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const sp = await searchParams;
  const a = await getActor();
  if (!a.userId) return <p>ログインが必要です。<a href="/login">ログイン</a></p>;
  const tokens = listTokens(a);
  const keys = (a.kind === "human" ? listKeys(a) : []) as { id: number; title: string; fingerprint: string; kind: string }[];
  const aud = auditForUser(a.userId, 50) as { id: number; ts: number; actor_kind: string; action: string; repo_name: string | null; detail: string }[];
  return (
    <>
      <h1>設定</h1>
      <Flash e={sp.e} />
      <h2>アクセストークン</h2>
      <p className="muted">git の push / clone では、パスワード欄にトークンを入れます。<b>agent</b> は AI エージェント用で、マージ・承認・管理操作・ブランチ削除ができません。対象リポジトリを指定すると、それ以外のリポジトリには公開分の読み取りしかできません（AI に渡すトークンは限定を推奨）。</p>
      <table><thead><tr><th>名前</th><th>種別</th><th>対象</th><th>最終使用</th><th /></tr></thead><tbody>
        {tokens.map((t) => (
          <tr key={t.id}><td>{t.name}</td><td><span className={`badge ${t.kind}`}>{t.kind}</span></td><td>{t.repos ? t.repos.join(", ") : <span className="muted">すべて</span>}</td>
            <td>{t.last_used ? new Date(t.last_used * 1000).toLocaleString("ja-JP") : "-"}</td>
            <td><form method="post" action={`/api/tokens/${t.id}`} className="inline"><input type="hidden" name="_method" value="DELETE" /><button className="danger">削除</button></form></td></tr>
        ))}</tbody></table>
      <form method="post" action="/api/tokens">
        <input type="hidden" name="_back" value="/settings" />
        <input name="name" placeholder="トークン名" required />{" "}
        <select name="kind"><option value="human">human</option><option value="agent">agent</option></select>{" "}
        <input name="repos" placeholder="対象リポジトリ（例: alice/app, alice/lib。空ならすべて）" size={44} />{" "}
        <button>発行</button>
      </form>
      <h2>SSH 鍵</h2>
      <p className="muted">sshd を kodomo と連携させた環境で使います（README 参照）。<b>agent</b> の鍵は AI エージェント用の制限が付きます。</p>
      <table><tbody>{keys.map((k) => (
        <tr key={k.id}><td>{k.title}</td><td><code>{k.fingerprint}</code></td><td><span className={`badge ${k.kind}`}>{k.kind}</span></td>
          <td><form method="post" action={`/api/ssh-keys/${k.id}`} className="inline"><input type="hidden" name="_method" value="DELETE" /><button className="danger">削除</button></form></td></tr>
      ))}</tbody></table>
      <form method="post" action="/api/ssh-keys">
        <input type="hidden" name="_back" value="/settings" />
        <p><input name="title" placeholder="名前" /> <select name="kind"><option value="human">human</option><option value="agent">agent</option></select></p>
        <p><textarea name="key" placeholder="ssh-ed25519 AAAA..." required /></p>
        <button>鍵を追加</button>
      </form>
      <h2>自分の操作履歴</h2>
      <table><tbody>{aud.map((x) => (
        <tr key={x.id}><td className="muted">{ago(x.ts)}</td><td><Badge s={x.actor_kind} /></td><td><code>{x.action}</code></td><td>{x.repo_name}</td><td className="muted">{x.detail}</td></tr>
      ))}</tbody></table>
    </>
  );
}
