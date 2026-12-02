import { loadRepo, RepoHeader } from "@/lib/repoctx";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ e?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  const { repo, actor, isAdmin } = await loadRepo(owner, name);
  return (
    <RepoHeader repo={repo} tab="issues" isAdmin={isAdmin} e={sp.e}>
      {!actor.userId ? <p>ログインが必要です。</p> : (
        <form method="post" action={`/api/repos/${repo.owner}/${repo.name}/issues`}>
          <input type="hidden" name="_back" value={`/r/${repo.owner}/${repo.name}/issues/new`} />
          <p><input name="title" placeholder="タイトル" style={{ width: "70%" }} required /></p>
          <p><textarea name="body" placeholder="本文（@ユーザー名 で通知）" /></p>
          <button>作成</button>
        </form>
      )}
    </RepoHeader>
  );
}
