import { now, q } from "./db";

export function notify(userIds: (number | null | undefined)[], text: string, url: string, exceptUser?: number | null) {
  for (const id of new Set(userIds)) {
    if (!id || id === exceptUser) continue;
    q.run("insert into notifications(user_id,ts,text,url) values(?,?,?,?)", id, now(), text.slice(0, 300), url);
  }
}
/** 本文中の @name を、実在するユーザーの id に変換 */
export function mentions(body: string): number[] {
  const out: number[] = [];
  for (const m of body.matchAll(/(?:^|\s)@([A-Za-z0-9][A-Za-z0-9_-]{0,38})/g)) {
    const u = q.get<{ id: number }>("select id from accounts where name=? and kind='user'", m[1]);
    if (u) out.push(u.id);
  }
  return out;
}
export function listNotifications(userId: number) {
  return q.all("select * from notifications where user_id=? order by id desc limit 100", userId);
}
export function unreadCount(userId: number): number {
  return q.get<{ n: number }>("select count(*) n from notifications where user_id=? and read=0", userId)?.n ?? 0;
}
export function markAllRead(userId: number) {
  q.run("update notifications set read=1 where user_id=?", userId);
}
