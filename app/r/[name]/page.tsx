import { notFound } from "next/navigation";
import { branches, log, noteStatus, readNote, repoPath } from "@/lib/git";

export const dynamic = "force-dynamic";

export default async function Repo({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const path = repoPath(name);
  if (!path) notFound();
  const rows = log(path).map((e) => {
    const note = readNote(path, e.full);
    return { ...e, note, st: noteStatus(note) };
  });
  const bs = branches(path);
  return (
    <>
      <h1>{name}</h1>
      <p>ブランチ: {bs.length ? bs.map((b) => <code key={b}>{b} </code>) : <span className="muted">なし</span>}</p>
      {rows.length ? (
        <table>
          <thead><tr><th>コミット</th><th>意図（無ければ件名）</th><th>検証</th><th>作者</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.full}>
                <td><a href={`/r/${name}/c/${r.full}`}><code>{r.short}</code></a></td>
                <td>{r.note ? <span className="intent">{r.note.intent}</span> : <span className="muted">{r.subject}</span>}</td>
                <td><span className={`badge ${r.st === "-" ? "dash" : r.st}`}>{r.st}</span></td>
                <td>{r.author}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="muted">コミットがありません</p>}
    </>
  );
}
