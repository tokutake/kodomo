import { compare, defaultRef, listBranches } from "@/lib/browse";
import { enc } from "@/lib/codeview";
import { Diff, loadRepo, RepoHeader } from "@/lib/repoctx";
import { ago } from "@/lib/ui";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ base?: string; head?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  const { repo, dir, isAdmin, canWrite } = await loadRepo(owner, name);
  const base = `/r/${repo.owner}/${repo.name}`;
  const names = listBranches(dir).map((b) => b.name);
  const b = sp.base || defaultRef(repo) || "", h = sp.head || "";
  const cmp = b && h ? compare(dir, b, h) : null;
  return (
    <RepoHeader repo={repo} tab="branches" isAdmin={isAdmin}>
      <h2>比較</h2>
      <form method="get" action={`${base}/compare`}>
        <select name="base" defaultValue={b}>{names.map((n) => <option key={n}>{n}</option>)}</select> ← {" "}
        <select name="head" defaultValue={h}><option value="" />{names.map((n) => <option key={n}>{n}</option>)}</select>{" "}
        <button className="plain">比較</button>
      </form>
      {b && h && !cmp && <p className="flash">指定したブランチが見つかりません</p>}
      {cmp && (
        <>
          <p>{cmp.ahead} コミット先行 / {cmp.behind} コミット遅れ
            {canWrite && cmp.ahead > 0 && <> · <a href={`${base}/pulls/new?base=${enc(b)}&head=${enc(h)}`}>プルリクエストを作る</a></>}</p>
          <table><tbody>{cmp.commits.map((c) => <tr key={c.sha}><td><a href={`${base}/c/${c.sha}`}><code>{c.short}</code></a></td><td>{c.subject}</td><td className="muted">{c.author} · {ago(c.date)}</td></tr>)}</tbody></table>
          <pre>{cmp.stat}</pre>
          <Diff text={cmp.diff} />
        </>
      )}
    </RepoHeader>
  );
}
