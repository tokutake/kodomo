import { orgsOf } from "@/lib/repos";
import { Flash, getActor } from "@/lib/ui";

export default async function New({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  const sp = await searchParams;
  const a = await getActor();
  if (!a.userId) return <p>ログインが必要です。<a href="/login">ログイン</a></p>;
  const orgs = orgsOf(a.userId).filter((o) => o.role === "owner");
  return (
    <>
      <h1>新しいリポジトリ</h1>
      <Flash e={sp.e} />
      <form method="post" action="/api/repos">
        <input type="hidden" name="_back" value="/new" />
        <p>オーナー: <select name="owner"><option>{a.name}</option>{orgs.map((o) => <option key={o.name}>{o.name}</option>)}</select></p>
        <p><input name="name" placeholder="リポジトリ名" required /></p>
        <p><input name="description" placeholder="説明" style={{ width: "60%" }} /></p>
        <p><label><input type="radio" name="visibility" value="private" defaultChecked /> 非公開</label>{" "}
          <label><input type="radio" name="visibility" value="public" /> 公開</label></p>
        <button>作成</button>
      </form>
      <h2>新しい組織</h2>
      <form method="post" action="/api/orgs">
        <input type="hidden" name="_back" value="/new" />
        <input name="name" placeholder="組織名" required /> <button>作成</button>
      </form>
    </>
  );
}
