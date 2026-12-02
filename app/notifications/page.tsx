import { listNotifications } from "@/lib/notify";
import { ago, getActor } from "@/lib/ui";

export default async function Page() {
  const a = await getActor();
  if (!a.userId) return <p>ログインが必要です。<a href="/login">ログイン</a></p>;
  const ns = listNotifications(a.userId) as { id: number; text: string; url: string; ts: number; read: number }[];
  return (
    <>
      <h1>通知</h1>
      <form method="post" action="/api/notifications/read"><input type="hidden" name="_back" value="/notifications" /><button className="plain">すべて既読にする</button></form>
      <table><tbody>{ns.map((n) => (
        <tr key={n.id} style={{ fontWeight: n.read ? 400 : 700 }}><td><a href={n.url}>{n.text}</a></td><td className="muted">{ago(n.ts)}</td></tr>
      ))}{!ns.length && <tr><td className="muted">通知はありません</td></tr>}</tbody></table>
    </>
  );
}
