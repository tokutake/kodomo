import type { ReactNode } from "react";

const safeHref = (u: string) => (/^(https?:|mailto:|\/|#)/i.test(u) ? u : undefined);

function inline(s: string, key = "i", base?: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\([^)\s]+\))|((?<![\w&/])#\d+\b)|((?<![\w@])@[A-Za-z0-9][A-Za-z0-9_-]{0,38})/g;
  let last = 0, n = 0, m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const t = m[0], k = `${key}${n++}`;
    if (t.startsWith("`")) out.push(<code key={k}>{t.slice(1, -1)}</code>);
    else if (t.startsWith("**")) out.push(<strong key={k}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("*")) out.push(<em key={k}>{t.slice(1, -1)}</em>);
    else if (t.startsWith("#")) out.push(base ? <a key={k} href={`${base}/issues/${t.slice(1)}`}>{t}</a> : t);
    else if (t.startsWith("@")) out.push(<a key={k} href={`/u/${t.slice(1)}`}>{t}</a>);
    else {
      const mm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t)!;
      const href = safeHref(mm[2]);
      out.push(href ? <a key={k} href={href} rel="nofollow noopener">{mm[1]}</a> : mm[1]);
    }
    last = m.index + t.length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

/** HTML を一切通さない最小限の Markdown 表示（React の要素だけを返す） */
/** base（/r/owner/name）を渡すと #N が Issue / PR へのリンクになる */
export function Markdown({ text, base }: { text: string; base?: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^```/.test(l)) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(<pre key={k++}>{buf.join("\n")}</pre>);
    } else if (/^#{1,6}\s/.test(l)) {
      const lvl = /^#+/.exec(l)![0].length;
      const Tag = `h${Math.min(lvl + 1, 6)}` as "h2";
      out.push(<Tag key={k++}>{inline(l.replace(/^#+\s+/, ""), "h", base)}</Tag>);
      i++;
    } else if (/^\s*[-*]\s+/.test(l)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ""));
      out.push(<ul key={k++}>{items.map((t, j) => <li key={j}>{inline(t, `l${j}`, base)}</li>)}</ul>);
    } else if (/^\s*\d+\.\s+/.test(l)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+\.\s+/, ""));
      out.push(<ol key={k++}>{items.map((t, j) => <li key={j}>{inline(t, `o${j}`, base)}</li>)}</ol>);
    } else if (/^>\s?/.test(l)) {
      const buf: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, ""));
      out.push(<blockquote key={k++}>{inline(buf.join(" "), "q", base)}</blockquote>);
    } else if (/^\s*$/.test(l)) {
      i++;
    } else {
      const buf: string[] = [];
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^(```|#{1,6}\s|\s*[-*]\s+|\s*\d+\.\s+|>)/.test(lines[i])) buf.push(lines[i++]);
      out.push(<p key={k++}>{inline(buf.join(" "), "p", base)}</p>);
    }
  }
  return <div className="md">{out}</div>;
}
