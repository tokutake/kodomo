import { defaultRef, listBranches, listCommits, listTags, resolveRef } from "@/lib/browse";
import { enc } from "@/lib/codeview";
import { combined, commitStatus } from "@/lib/intent";
import { loadRepo, RepoHeader } from "@/lib/repoctx";
import { ago, Badge } from "@/lib/ui";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ ref?: string; page?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  const { repo, dir, isAdmin } = await loadRepo(owner, name);
  const base = `/r/${repo.owner}/${repo.name}`;
  const refName = sp.ref || defaultRef(repo);
  const sha = refName ? resolveRef(dir, refName) : null;
  const page = Math.max(1, Number(sp.page) || 1);
  const rows = sha ? listCommits(dir, sha, 30, (page - 1) * 30) : [];
  return (
    <RepoHeader repo={repo} tab="commits" isAdmin={isAdmin}>
      {refName && <form action={`${base}/commits`} method="get" className="inline"><RefPickerInline dir={dir} refName={refName} /></form>}
      <table>
        <thead><tr><th>コミット</th><th>意図（無ければ件名）</th><th>検証</th><th>作者</th><th>日時</th></tr></thead>
        <tbody>
          {rows.map((c) => {
            const st = commitStatus(repo, c.sha);
            return (
              <tr key={c.sha}>
                <td><a href={`${base}/c/${c.sha}`}><code>{c.short}</code></a></td>
                <td>{st.note ? <span className="intent">{st.note.intent}</span> : <span className="muted">{c.subject}</span>}</td>
                <td><Badge s={combined(st.self, st.ci)} /></td><td>{c.author}</td><td className="muted">{ago(c.date)}</td>
              </tr>
            );
          })}
          {!rows.length && <tr><td colSpan={5} className="muted">コミットがありません</td></tr>}
        </tbody>
      </table>
      <p>{page > 1 && <a href={`${base}/commits?ref=${enc(refName ?? "")}&page=${page - 1}`}>← 新しい方</a>}{" "}
        {rows.length === 30 && <a href={`${base}/commits?ref=${enc(refName ?? "")}&page=${page + 1}`}>古い方 →</a>}</p>
    </RepoHeader>
  );
}
function RefPickerInline({ dir, refName }: { dir: string; refName: string }) {
  const names = [...listBranches(dir).map((b) => b.name), ...listTags(dir).map((t) => t.name)];
  return <><select name="ref" defaultValue={refName}>{names.map((n) => <option key={n}>{n}</option>)}</select> <button className="plain">切り替え</button></>;
}
