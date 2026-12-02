import { notFound } from "next/navigation";
import { defaultRef, readBlob, resolveRef } from "@/lib/browse";
import { Crumbs, enc } from "@/lib/codeview";
import { Markdown } from "@/lib/markdown";
import { loadRepo, RepoHeader } from "@/lib/repoctx";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ ref?: string; path?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  const { repo, dir, isAdmin } = await loadRepo(owner, name);
  const refName = sp.ref || defaultRef(repo);
  const sha = refName ? resolveRef(dir, refName) : null;
  const b = sha && sp.path ? readBlob(dir, sha, sp.path) : null;
  if (!refName || !b) notFound();
  const base = `/r/${repo.owner}/${repo.name}`;
  const isMd = /\.(md|markdown)$/i.test(sp.path!);
  return (
    <RepoHeader repo={repo} tab="code" isAdmin={isAdmin}>
      <Crumbs base={base} refName={refName} path={sp.path!} />
      <p className="muted">{b.size} バイト · <a href={`${base}/commits?ref=${enc(refName)}`}>履歴</a></p>
      {b.binary ? <p className="card">バイナリファイルのため表示しません。</p>
        : isMd ? <div className="card"><Markdown text={b.text} /></div>
        : <pre>{b.text.split("\n").map((l, i) => `${String(i + 1).padStart(4)}  ${l}`).join("\n")}</pre>}
      {b.truncated && <p className="muted">大きいため先頭のみ表示しています。</p>}
    </RepoHeader>
  );
}
