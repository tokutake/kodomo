import type { ReactNode } from "react";
import "./globals.css";
import { unreadCount } from "@/lib/notify";
import { getActor } from "@/lib/ui";

export const metadata = { title: "kodomo" };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: ReactNode }) {
  const a = await getActor();
  const unread = a.userId ? unreadCount(a.userId) : 0;
  return (
    <html lang="ja">
      <body>
        <header>
          <a className="brand" href="/">kodomo</a>
          <form action="/search" method="get"><input name="q" placeholder="検索（コード・コミット・意図）" /></form>
          <span className="sp" />
          {a.userId ? (
            <>
              <a href="/new">＋ 新規</a>
              <a href="/notifications">通知{unread ? `(${unread})` : ""}</a>
              <a href="/settings">設定</a>
              <a href={`/u/${a.name}`}>{a.name}</a>
              <form action="/api/logout" method="post"><button className="plain">ログアウト</button></form>
            </>
          ) : (
            <><a href="/login">ログイン</a><a href="/signup">登録</a></>
          )}
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
