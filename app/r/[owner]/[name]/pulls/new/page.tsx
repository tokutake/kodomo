import { listBranches } from "@/lib/browse";
import { q } from "@/lib/db";
import { loadRepo, RepoHeader } from "@/lib/repoctx";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ base?: string; head?: string; e?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  const { repo, dir, actor, isAdmin } = await loadRepo(owner, name);
  const base = `/r/${repo.owner}/${repo.name}`;
  const branches = listBranches(dir).map((b) => b.name);
  const forks = actor.userId ? q.all<{ o: string; n: string }>("select a.name o, r.name n from repos r join accounts a on a.id=r.owner_id where r.fork_of=? and r.owner_id=?", repo.id, actor.userId) : [];
  if (!actor.userId) return <RepoHeader repo={repo} tab="pulls" isAdmin={false}><p>ログインが必要です。</p></RepoHeader>;
  return (
    <RepoHeader repo={repo} tab="pulls" isAdmin={isAdmin} e={sp.e}>
      <h2>新しいプルリクエスト</h2>
      <p className="muted">レビューは「意図」に対して行われます。差分ではなく、何をしたいかを先に書いてください。</p>
      <form method="post" action={`/api/repos/${repo.owner}/${repo.name}/pulls`}>
        <input type="hidden" name="_back" value={`${base}/pulls/new`} />
        <p>base: <select name="base" defaultValue={sp.base ?? repo.default_branch}>{branches.map((b) => <option key={b}>{b}</option>)}</select>
          {" ← head: "}
          {forks.length > 0 && <select name="head_repo"><option value="">{repo.owner}/{repo.name}</option>{forks.map((f) => <option key={f.o + f.n} value={`${f.o}/${f.n}`}>{f.o}/{f.n}</option>)}</select>}{" "}
          <input name="head" defaultValue={sp.head ?? ""} placeholder="ブランチ名" list="bl" required /><datalist id="bl">{branches.map((b) => <option key={b} value={b} />)}</datalist></p>
        <p><textarea name="intent" placeholder="意図（必須）: この変更で何を実現したいか" required /></p>
        <p><input name="title" placeholder="タイトル（省略可）" style={{ width: "70%" }} /></p>
        <p><textarea name="body" placeholder="補足（省略可）" /></p>
        <button>作成</button>
      </form>
    </RepoHeader>
  );
}
