import { notFound } from "next/navigation";
import { commitDetail, readNote, repoPath, SHA_RE } from "@/lib/git";

export const dynamic = "force-dynamic";

export default async function Commit({ params }: { params: Promise<{ name: string; sha: string }> }) {
  const { name, sha } = await params;
  const path = repoPath(name);
  if (!path || !SHA_RE.test(sha)) notFound();
  const c = commitDetail(path, sha);
  if (!c) notFound();
  const note = readNote(path, c.full);
  return (
    <>
      <h1>{c.subject}</h1>
      <p className="muted"><code>{c.full.slice(0, 10)}</code> · {c.author} · {c.date}</p>
      <div className="card">
        {note ? (
          <>
            <div className="intent">{note.intent}</div>
            <p className="muted">記録日時: {note.recorded_at ?? "-"}</p>
            <ul>
              {(note.checks ?? []).length ? note.checks!.map((k, i) => (
                <li key={i}>
                  <span className={`badge ${k.exit === 0 ? "ok" : "fail"}`}>exit {k.exit}</span> <code>{k.command}</code>
                  {k.tail ? <pre>{k.tail}</pre> : null}
                </li>
              )) : <li className="muted">検証は記録されていません</li>}
            </ul>
          </>
        ) : (
          <p className="muted">意図の記録はありません。<code>bin/kodomo record {c.full.slice(0, 7)} --intent &quot;...&quot;</code> で追加できます。</p>
        )}
      </div>
      <h2>差分</h2>
      <pre>{c.diff}</pre>
    </>
  );
}
