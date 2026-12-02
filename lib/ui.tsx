import { headers } from "next/headers";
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
