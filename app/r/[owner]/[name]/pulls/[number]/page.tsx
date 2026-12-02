import { notFound } from "next/navigation";
import { git } from "@/lib/gitx";
import { accessLevel, WRITE } from "@/lib/perm";
import { CONTEXT_KINDS, evaluate, getPr, prEvents, syncPr } from "@/lib/prs";
import { Diff, loadRepo, RepoHeader } from "@/lib/repoctx";
import { ago, Badge } from "@/lib/ui";
import { Markdown } from "@/lib/markdown";
import { repoDir } from "@/lib/repos";
import { limitText } from "@/lib/browse";

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string; number: string }>; searchParams: Promise<{ e?: string }> }) {
  const { owner, name, number } = await params;
  const sp = await searchParams;
  const { repo, actor, isAdmin } = await loadRepo(owner, name);
  if (!/^\d+$/.test(number)) notFound();
  let pr;
  try { pr = syncPr(getPr(repo, Number(number)), repo); } catch { notFound(); }
  const ev = evaluate(pr, repo);
  const events = prEvents(pr);
  const base = `/r/${repo.owner}/${repo.name}`;
  const me = `${base}/pulls/${pr.number}`;
  const api = `/api/repos/${repo.owner}/${repo.name}/pulls/${pr.number}`;
  const isWriter = accessLevel(repo, actor) >= WRITE;
  const isHuman = actor.kind === "human";
  const isAuthor = actor.userId === pr.author_id;
  const diff = limitText(git(repoDir(repo), ["diff", "--no-color", `refs/heads/${pr.base_branch}...refs/pull/${pr.number}/head`]).out);
  const v = ev.verification;
  const F = (extra: React.ReactNode, action: string, label: string, cls = "") => (
    <form method="post" action={`${api}/${action}`} className="inline"><input type="hidden" name="_back" value={me} />{extra}<button className={cls}>{label}</button></form>
  );
  return (
    <RepoHeader repo={repo} tab="pulls" isAdmin={isAdmin} e={sp.e}>
      <h2>#{pr.number} {pr.title} <Badge s={pr.state} /> <Badge s={pr.author_kind} /></h2>
      <div className="card">
        <div className="intent">{pr.intent}</div>
        <p className="muted">{pr.head_branch} → {pr.base_branch} · head <code>{pr.head_sha.slice(0, 7)}</code> · 作成 {ago(pr.created_at)}</p>
        <p>検証: 自己申告 <Badge s={v.self} /> / サーバー CI <Badge s={v.ci} /> {v.note && <span className="muted">（意図の記録: {v.note.intent}）</span>}</p>
        {pr.state === "open" && (
          ev.canMerge ? <p><span className="badge ok">マージ可能</span> 承認 {ev.approvals.join(", ")}</p>
            : <><p><span className="badge fail">マージ不可</span></p><ul>{ev.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul></>
        )}
        {ev.approvals.length > 0 && !ev.canMerge && <p className="muted">有効な承認: {ev.approvals.join(", ")}</p>}
        {pr.merge_requested_by ? <p className="flash">AI エージェントがマージを依頼しています。人の確認が必要です。</p> : null}
        {pr.state === "merged" && <p>マージコミット <a href={`${base}/c/${pr.merge_sha}`}><code>{pr.merge_sha?.slice(0, 7)}</code></a></p>}
      </div>
      {pr.body && <div className="card"><Markdown text={pr.body} /></div>}

      {actor.userId && pr.state === "open" && (
        <div className="grid">
          <div>
            <h3>レビュー</h3>
            <form method="post" action={`${api}/reviews`}>
              <input type="hidden" name="_back" value={me} />
              <textarea name="body" placeholder="コメント" />
              <p><select name="state"><option value="commented">コメント</option>{isHuman && isWriter && <><option value="approved">この意図を承認</option><option value="changes_requested">変更を依頼</option></>}</select> <button>送信</button></p>
              {!isHuman && <p className="muted">AI エージェントはコメントのみ可能です。</p>}
            </form>
          </div>
          <div>
            <h3>マージ</h3>
            {isWriter ? (
              <form method="post" action={`${api}/merge`}>
                <input type="hidden" name="_back" value={me} />
                <select name="method"><option value="merge">マージコミット</option><option value="squash">スカッシュ</option></select>{" "}
                <label><input type="checkbox" name="delete_branch" value="1" /> ブランチ削除</label>{" "}
                <button className={isHuman ? "" : "plain"}>{isHuman ? "マージ" : "マージを依頼（人の確認が必要）"}</button>
              </form>
            ) : <p className="muted">書き込み権限が必要です。</p>}
            {(isAuthor || (isWriter && isHuman)) && <>
              {F(null, "close", "クローズ", "plain")}
            </>}
          </div>
        </div>
      )}
      {actor.userId && pr.state === "closed" && (isAuthor || (isWriter && isHuman)) && F(null, "reopen", "再オープン", "plain")}

      {actor.userId && pr.state === "open" && (isAuthor || isHuman) && (isAuthor || isWriter) && (
        <details><summary>意図・タイトルを編集（編集すると承認は無効になります）</summary>
          <form method="post" action={api}>
            <input type="hidden" name="_method" value="PATCH" /><input type="hidden" name="_back" value={me} />
            <textarea name="intent" defaultValue={pr.intent} /><p><input name="title" defaultValue={pr.title} style={{ width: "70%" }} /></p><button className="plain">更新</button>
          </form></details>
      )}

      <h3>経緯の記録</h3>
      <p className="muted">指示・却下した案・判断の理由を残します。コミットの結果だけでは分からない「なぜ」を後から辿れます。</p>
      {events.filter((e) => e.type === "context").map((e) => (
        <div key={e.id} className="event context"><b>{CONTEXT_KINDS[e.state ?? "note"] ?? e.state}</b> <Badge s={e.actor_kind} /> {e.actor_name} <span className="muted">{ago(e.ts)}</span><pre>{e.body}</pre></div>
      ))}
      {actor.userId && (isAuthor || isWriter) && (
        <form method="post" action={`${api}/context`}>
          <input type="hidden" name="_back" value={me} />
          <select name="kind">{Object.entries(CONTEXT_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>{" "}
          <input name="body" placeholder="内容" style={{ width: "60%" }} required /> <button className="plain">記録</button>
        </form>
      )}

      <h3>タイムライン</h3>
      {events.filter((e) => e.type !== "context").map((e) => (
        <div key={e.id} className={`event ${e.type}`}>
          <b>{e.actor_name}</b> <Badge s={e.actor_kind} />{" "}
          {e.type === "review" ? <Badge s={e.state ?? "commented"} /> : <span className="muted">{{ opened: "作成", push: "更新", merge: "マージ", close: "クローズ", reopen: "再オープン", intent: "意図の変更", merge_request: "マージ依頼" }[e.type] ?? e.type}</span>}
          {" "}<span className="muted">{ago(e.ts)}</span>
          {e.body && <div>{e.body}</div>}
        </div>
      ))}
      <h3>差分</h3>
      <Diff text={diff} />
    </RepoHeader>
  );
}
