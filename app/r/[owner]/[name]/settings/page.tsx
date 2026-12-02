import { notFound } from "next/navigation";
import { auditForRepo } from "@/lib/audit";
import { CI_ALLOWED, DEFAULT_QUOTA_MB } from "@/lib/config";
import { listCollaborators, listProtection, repoSizeKb } from "@/lib/repos";
import { loadRepo, RepoHeader } from "@/lib/repoctx";
import { ago, Badge } from "@/lib/ui";
import { q } from "@/lib/db";

type Aud = { id: number; ts: number; actor_name: string; actor_kind: string; action: string; detail: string };

export default async function Page({ params, searchParams }: { params: Promise<{ owner: string; name: string }>; searchParams: Promise<{ e?: string }> }) {
  const { owner, name } = await params;
  const sp = await searchParams;
  const { repo, isAdmin } = await loadRepo(owner, name);
  if (!isAdmin) notFound();
  const api = `/api/repos/${repo.owner}/${repo.name}`;
  const me = `/r/${repo.owner}/${repo.name}/settings`;
  const hidden = (m?: string) => <><input type="hidden" name="_back" value={me} />{m && <input type="hidden" name="_method" value={m} />}</>;
  const hooks = q.all<{ id: number; url: string; events: string }>("select id,url,events from webhooks where repo_id=?", repo.id);
  const used = repoSizeKb(repo);
  const aud = auditForRepo(repo.id, 100) as Aud[];
  return (
    <RepoHeader repo={repo} tab="settings" isAdmin e={sp.e}>
      <h2>基本</h2>
      <form method="post" action={api}>{hidden("PATCH")}
        <p><input name="description" defaultValue={repo.description} placeholder="説明" style={{ width: "70%" }} /></p>
        <p>公開範囲: <select name="visibility" defaultValue={repo.visibility}><option value="private">非公開</option><option value="public">公開</option></select>{" "}
          既定ブランチ: <input name="default_branch" defaultValue={repo.default_branch} /> <button>保存</button></p>
      </form>

      <h2>マージのポリシー</h2>
      <form method="post" action={api}>{hidden("PATCH")}
        <p>必要な承認数: <input name="required_approvals" type="number" min={0} max={10} defaultValue={repo.required_approvals} style={{ width: 60 }} />
          <span className="muted"> 承認は「意図」と head の sha に対して有効で、どちらかが変わると無効になります。作者本人の承認は数えません。</span></p>
        <p><input type="hidden" name="require_checks" value="0" /><label><input type="checkbox" name="require_checks" value="1" defaultChecked={!!repo.require_checks} /> サーバー CI の成功を必須にする（自己申告の検証では満たせません）</label></p>
        <p><input type="hidden" name="ci_enabled" value="0" /><label><input type="checkbox" name="ci_enabled" value="1" defaultChecked={!!repo.ci_enabled} disabled={!CI_ALLOWED && !repo.ci_enabled} /> CI を有効にする（<code>.kodomo/checks</code> のコマンドをこのサーバーで実行）</label>
          {!CI_ALLOWED && <span className="muted"> このサーバーでは無効です（KODOMO_ALLOW_CI=1 で起動が必要）</span>}</p>
        <p>容量の上限(MB, 0=無制限): <input name="quota_mb" type="number" min={0} defaultValue={repo.quota_mb} style={{ width: 90 }} />
          <span className="muted"> 現在 {(used / 1024).toFixed(1)} MB{DEFAULT_QUOTA_MB > 0 ? `／サイト上限 ${DEFAULT_QUOTA_MB} MB` : ""}</span></p>
        <button>保存</button>
      </form>

      <h2>ブランチ保護</h2>
      <p className="muted">保護されたブランチへの直接 push・削除は拒否され、プルリクエスト経由でのみ変更できます。</p>
      <ul>{listProtection(repo).map((p) => (
        <li key={p}><code>{p}</code> <form method="post" action={`${api}/protection`} className="inline">{hidden("DELETE")}<input type="hidden" name="pattern" value={p} /><button className="danger">解除</button></form></li>
      ))}</ul>
      <form method="post" action={`${api}/protection`}>{hidden()}<input name="pattern" placeholder="main / release/*" required /> <button>追加</button></form>

      <h2>共同編集者</h2>
      <table><tbody>{listCollaborators(repo).map((c) => (
        <tr key={c.name}><td>{c.name}</td><td>{c.role}</td><td><form method="post" action={`${api}/collaborators/${c.name}`} className="inline">{hidden("DELETE")}<button className="danger">外す</button></form></td></tr>
      ))}</tbody></table>
      <form method="post" action={`${api}/collaborators`}>{hidden()}<input name="user" placeholder="ユーザー名" required /> <select name="role"><option>read</option><option>write</option><option>admin</option></select> <button>追加・更新</button></form>

      <h2>Webhook</h2>
      <p className="muted">イベント: push / pull_request / issues。送信先はプライベートアドレス不可（サーバー設定で変更可）。</p>
      <table><tbody>{hooks.map((h) => (
        <tr key={h.id}><td><code>{h.url}</code></td><td className="muted">{h.events}</td><td><form method="post" action={`${api}/webhooks/${h.id}`} className="inline">{hidden("DELETE")}<button className="danger">削除</button></form></td></tr>
      ))}</tbody></table>
      <form method="post" action={`${api}/webhooks`}>{hidden()}<input name="url" placeholder="https://example.com/hook" style={{ width: "50%" }} required /> <input name="secret" placeholder="シークレット（任意）" /> <button>追加</button></form>

      <h2>名前の変更</h2>
      <form method="post" action={`${api}/rename`}>{hidden()}<input name="name" defaultValue={repo.name} required /> <button>変更</button></form>

      <h2>削除</h2>
      <form method="post" action={api}>{hidden("DELETE")}
        <input name="confirm" placeholder={`${repo.owner}/${repo.name} と入力`} required /> <button className="danger">リポジトリを削除</button></form>

      <h2>監査ログ</h2>
      <table><thead><tr><th>時刻</th><th>操作者</th><th>操作</th><th>詳細</th></tr></thead><tbody>{aud.map((a) => (
        <tr key={a.id}><td className="muted">{ago(a.ts)}</td><td><Badge s={a.actor_kind} /> {a.actor_name}</td><td><code>{a.action}</code></td><td className="muted">{a.detail}</td></tr>
      ))}</tbody></table>
    </RepoHeader>
  );
}
