import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "kodomo" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja">
      <body>
        <header><a href="/">kodomo</a></header>
        <main>{children}</main>
      </body>
    </html>
  );
}
