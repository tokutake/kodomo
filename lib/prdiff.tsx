import type { ReactNode } from "react";
import type { LineComment } from "./prs";
import { Markdown } from "./markdown";
import { ago, Badge } from "./ui";

type Row = { kind: "file" | "hunk" | "add" | "del" | "ctx" | "meta"; text: string; path: string; old?: number; new?: number };

/** unified diff を、ファイル・新旧の行番号つきの行に分ける */
export function parseDiff(text: string): Row[] {
  const rows: Row[] = [];
  let path = "", o = 0, n = 0, inHunk = false;
  for (const l of text.split("\n").slice(0, 6000)) {
    // ファイルの見出しは +++ の行で出すので、diff --git の行は表示しない
    if (l.startsWith("diff --git ")) { inHunk = false; continue; }
    if (!inHunk && l.startsWith("--- ")) { if (l !== "--- /dev/null") path = l.slice(4).replace(/^a\//, ""); continue; }
    if (!inHunk && l.startsWith("+++ ")) {
      if (l !== "+++ /dev/null") path = l.slice(4).replace(/^b\//, "");
      rows.push({ kind: "file", text: path, path });
      continue;
    }
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { o = Number(h[1]); n = Number(h[2]); inHunk = true; rows.push({ kind: "hunk", text: l, path }); continue; }
    if (!inHunk) { if (l.trim()) rows.push({ kind: "meta", text: l, path }); continue; }
    if (l.startsWith("+")) rows.push({ kind: "add", text: l, path, new: n++ });
    else if (l.startsWith("-")) rows.push({ kind: "del", text: l, path, old: o++ });
    // 空の文脈行は " " で来る。本当に空の行は出力の末尾なので数えない
    else if (l === "") continue;
    else if (l.startsWith(" ")) rows.push({ kind: "ctx", text: l, path, old: o++, new: n++ });
    else rows.push({ kind: "meta", text: l, path });
  }
  return rows.filter((r) => r.kind !== "meta" || !/^(index |new file|deleted file|similarity|rename |old mode|new mode)/.test(r.text) );
}

function CommentBox({ c }: { c: LineComment }) {
  return (
    <div className="lc">
      <b>{c.actor_name}</b> <Badge s={c.actor_kind} /> <span className="muted">{ago(c.ts)}{c.outdated ? "（古い差分へのコメント）" : ""}</span>
      <Markdown text={c.body} />
    </div>
  );
}

/** PR の差分。行番号をクリックするとその行にコメントするフォームが開く（JS 不要） */
export function PrDiff({ text, comments, target, me, action, canComment }: {
  text: string; comments: LineComment[]; target: { path: string; line: number; side: string } | null;
  me: string; action: string; canComment: boolean;
}) {
  const rows = parseDiff(text);
  const live = comments.filter((c) => !c.outdated);
  const at = (path: string, side: string, line?: number) => (line ? live.filter((c) => c.path === path && c.side === side && c.line === line) : []);
  const link = (r: Row, side: "old" | "new", line?: number): ReactNode => {
    if (!line) return null;
    if (!canComment) return line;
    const q = new URLSearchParams({ path: r.path, line: String(line), side });
    return <a href={`${me}?${q}#lc-form`} title="この行にコメント">{line}</a>;
  };
  const out: ReactNode[] = [];
  rows.forEach((r, i) => {
    if (r.kind === "file") { out.push(<tr key={i} className="file"><td colSpan={3}>{r.text}</td></tr>); return; }
    if (r.kind === "meta" || r.kind === "hunk") { out.push(<tr key={i} className="hunk"><td /><td /><td>{r.text}</td></tr>); return; }
    out.push(
      <tr key={i} className={r.kind}>
        <td className="ln">{link(r, "old", r.kind === "del" ? r.old : undefined) ?? (r.kind === "ctx" ? r.old : null)}</td>
        <td className="ln">{link(r, "new", r.new)}</td>
        <td className="code">{r.text || " "}</td>
      </tr>,
    );
    const here = [...at(r.path, "new", r.new), ...(r.kind === "del" ? at(r.path, "old", r.old) : [])];
    if (here.length) out.push(<tr key={`c${i}`} className="cm"><td colSpan={3}>{here.map((c) => <CommentBox key={c.id} c={c} />)}</td></tr>);
    const isTarget = target && target.path === r.path && ((target.side === "new" && target.line === r.new) || (target.side === "old" && r.kind === "del" && target.line === r.old));
    if (isTarget && canComment) {
      out.push(
        <tr key={`f${i}`} className="cm"><td colSpan={3}>
          <form method="post" action={action} id="lc-form">
            <input type="hidden" name="_back" value={me} />
            <input type="hidden" name="path" value={target.path} /><input type="hidden" name="line" value={target.line} /><input type="hidden" name="side" value={target.side} />
            <p className="muted">{`${target.path}:${target.line} にコメント`}</p>
            <textarea name="body" required autoFocus /> <button>行にコメント</button> <a href={`${me}#diff`}>取り消し</a>
          </form>
        </td></tr>,
      );
    }
  });
  const old = comments.filter((c) => c.outdated);
  return (
    <>
      <table className="diff2" id="diff"><tbody>{out}</tbody></table>
      {old.length > 0 && (
        <details><summary>古い差分へのコメント（{old.length}）</summary>
          {old.map((c) => <div key={c.id}><code>{c.path}:{c.line}</code> <span className="muted">@{c.sha?.slice(0, 7)}</span><CommentBox c={c} /></div>)}
        </details>
      )}
    </>
  );
}
