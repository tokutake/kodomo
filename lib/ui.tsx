import { headers } from "next/headers";
import type { ReactNode } from "react";
import { ANON, type Actor, actorFromHeaders } from "./auth";

export async function getActor(): Promise<Actor> {
  try {
    return actorFromHeaders((await headers()) as unknown as Headers);
  } catch {
    return ANON;
  }
}

export function Flash({ e }: { e?: string | string[] }) {
  const m = Array.isArray(e) ? e[0] : e;
  return m ? <p className="flash">{m}</p> : null;
}

/** 状態変更はすべて /api への POST フォーム。back は失敗時に戻る先 */
export function Form({ action, back, method, children, confirm }: {
  action: string; back: string; method?: "DELETE" | "PATCH" | "PUT"; children: ReactNode; confirm?: string;
}) {
  return (
    <form method="post" action={action} className="inline" onSubmit={undefined}>
      {method ? <input type="hidden" name="_method" value={method} /> : null}
      <input type="hidden" name="_back" value={back} />
      {children}
      {confirm ? <span className="muted"> </span> : null}
    </form>
  );
}

export function ago(ts: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (s < 60) return `${s}秒前`;
  if (s < 3600) return `${Math.floor(s / 60)}分前`;
  if (s < 86400) return `${Math.floor(s / 3600)}時間前`;
  return `${Math.floor(s / 86400)}日前`;
}

export function Badge({ s }: { s: string }) {
  return <span className={`badge ${s === "-" || s === "none" ? "dash" : s}`}>{s}</span>;
}
