import { notFound } from "next/navigation";
import { listRepos, orgMembers, getAccount } from "@/lib/repos";
import { Flash, getActor } from "@/lib/ui";
import { starredBy } from "@/lib/stars";

export default async function Profile({ params, searchParams }: { params: Promise<{ owner: string }>; searchParams: Promise<{ e?: string }> }) {
  const { owner } = await params;
  const sp = await searchParams;
  const acc = getAccount(owner);
  if (!acc) notFound();
  const a = await getActor();
  const repos = listRepos(a, { owner: acc.name });
  const members = acc.kind === "org" ? orgMembers(acc.name) : [];
  const starred = acc.kind === "user" ? starredBy(acc.name, a) : [];
  const isOwner = members.some((m) => m.name === a.name && m.role === "owner") && a.kind === "human";
  return (
    <>
      <h1>{acc.name} <span className="muted">{acc.kind === "org" ? "（組織）" : ""}</span></h1>
      <Flash e={sp.e} />
      <h2>リポジトリ</h2>
      <ul>{repos.map((r) => <li key={r.id}><a href={`/r/${r.owner}/${r.name}`}>{r.name}</a> <span className="muted">{r.description}</span></li>)}
        {!repos.length && <li className="muted">なし</li>}</ul>
      {acc.kind === "user" && (
        <>
          <h2>スターしたリポジトリ</h2>
          <ul>{starred.map((r) => <li key={r.id}><a href={`/r/${r.owner}/${r.name}`}>{r.owner}/{r.name}</a> <span className="muted">{r.description}</span></li>)}
            {!starred.length && <li className="muted">なし</li>}</ul>
        </>
      )}
      {acc.kind === "org" && (
        <>
          <h2>メンバー</h2>
          <table><tbody>{members.map((m) => (
            <tr key={m.name}><td><a href={`/u/${m.name}`}>{m.name}</a></td><td>{m.role}</td>
              <td>{isOwner && (
                <form method="post" action={`/api/orgs/${acc.name}/members/${m.name}`} className="inline">
                  <input type="hidden" name="_method" value="DELETE" /><input type="hidden" name="_back" value={`/u/${acc.name}`} />
                  <button className="danger">外す</button></form>)}</td></tr>))}</tbody></table>
          {isOwner && (
            <form method="post" action={`/api/orgs/${acc.name}/members`}>
              <input type="hidden" name="_back" value={`/u/${acc.name}`} />
              <input name="user" placeholder="ユーザー名" required />{" "}
              <select name="role"><option>member</option><option>owner</option></select>{" "}
              <button>追加・更新</button>
            </form>
          )}
        </>
      )}
    </>
  );
}
