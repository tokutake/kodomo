import { itemAssignees, itemLabels, type Label, listLabels } from "./labels";
import type { Repo } from "./perm";

/** 背景色に対して読める文字色 */
function fg(hex: string) {
  const n = parseInt(hex, 16);
  const l = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return l > 150 ? "#1f2328" : "#fff";
}
export function LabelChip({ l, href }: { l: Pick<Label, "name" | "color">; href?: string }) {
  const style = { background: `#${l.color}`, color: fg(l.color) };
  return href ? <a className="label" style={style} href={href}>{l.name}</a> : <span className="label" style={style}>{l.name}</span>;
}

/** Issue / PR の横に出すラベルと担当者の欄。編集は書き込み権限のある人のみ */
export function ItemSide({ repo, kind, number, canWrite }: { repo: Repo; kind: "issues" | "pulls"; number: number; canWrite: boolean }) {
  const labels = itemLabels(repo, number), people = itemAssignees(repo, number);
  const all = listLabels(repo).filter((l) => !labels.some((x) => x.id === l.id));
  const api = `/api/repos/${repo.owner}/${repo.name}/${kind}/${number}`;
  const me = `/r/${repo.owner}/${repo.name}/${kind}/${number}`;
  const list = `/r/${repo.owner}/${repo.name}/${kind}`;
  const Del = ({ path, label }: { path: string; label: string }) => (
    <form method="post" action={`${api}/${path}`} className="inline">
      <input type="hidden" name="_method" value="DELETE" /><input type="hidden" name="_back" value={me} />
      <button className="plain x" title={`${label} を外す`}>×</button>
    </form>
  );
  return (
    <div className="side">
      <h4>ラベル</h4>
      <div>{labels.map((l) => (
        <span key={l.id}><LabelChip l={l} href={`${list}?label=${encodeURIComponent(l.name)}`} />{canWrite && <Del path={`labels/${encodeURIComponent(l.name)}`} label={l.name} />} </span>
      ))}{!labels.length && <span className="muted">なし</span>}</div>
      {canWrite && all.length > 0 && (
        <form method="post" action={`${api}/labels`}>
          <input type="hidden" name="_back" value={me} />
          <select name="label">{all.map((l) => <option key={l.id} value={l.name}>{l.name}</option>)}</select> <button className="plain">付ける</button>
        </form>
      )}
      <h4>担当者</h4>
      <div>{people.map((p) => (
        <span key={p}><a href={`${list}?assignee=${encodeURIComponent(p)}`}>{p}</a>{canWrite && <Del path={`assignees/${encodeURIComponent(p)}`} label={p} />} </span>
      ))}{!people.length && <span className="muted">なし</span>}</div>
      {canWrite && (
        <form method="post" action={`${api}/assignees`}>
          <input type="hidden" name="_back" value={me} />
          <input name="user" placeholder="ユーザー名" required size={12} /> <button className="plain">追加</button>
        </form>
      )}
    </div>
  );
}

/** 一覧の行に出すラベル */
export function RowLabels({ repo, kind, number }: { repo: Repo; kind: "issues" | "pulls"; number: number }) {
  const ls = itemLabels(repo, number), people = itemAssignees(repo, number);
  const list = `/r/${repo.owner}/${repo.name}/${kind}`;
  if (!ls.length && !people.length) return null;
  return (
    <span> {ls.map((l) => <LabelChip key={l.id} l={l} href={`${list}?label=${encodeURIComponent(l.name)}`} />)}
      {people.length > 0 && <span className="muted"> 担当: {people.join(", ")}</span>}</span>
  );
}
