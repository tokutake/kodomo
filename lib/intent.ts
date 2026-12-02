import { q } from "./db";
import { git } from "./gitx";
import type { Repo } from "./perm";
import { repoDir } from "./repos";

export type Check = { command: string; exit: number; tail?: string };
export type Note = { intent: string; checks?: Check[]; recorded_at?: string };

/** git notes に push された記録は誰でも書けるため「自己申告」として扱う */
export function readNote(dir: string, sha: string): Note | null {
  const { code, out } = git(dir, ["notes", "--ref=kodomo", "show", sha]);
  if (code !== 0) return null;
  try {
    const j = JSON.parse(out);
    if (j && typeof j.intent === "string") return j as Note;
  } catch {}
  return null;
}
export type St = "ok" | "fail" | "none";
export function noteStatus(n: Note | null): St {
  const c = n?.checks ?? [];
  if (!c.length) return "none";
  return c.every((x) => x.exit === 0) ? "ok" : "fail";
}
export type CiSt = "ok" | "fail" | "error" | "running" | "none";
export function ciStatus(repoId: number, sha: string): { status: CiSt; id?: number } {
  const r = q.get<{ id: number; status: CiSt }>("select id,status from ci_runs where repo_id=? and sha=? order by id desc limit 1", repoId, sha);
  return r ? { status: r.status, id: r.id } : { status: "none" };
}
export function commitStatus(repo: Repo, sha: string) {
  const note = readNote(repoDir(repo), sha);
  return { note, self: noteStatus(note), ci: ciStatus(repo.id, sha).status };
}
export function combined(self: St, ci: CiSt): "ok" | "fail" | "running" | "none" {
  if (self === "fail" || ci === "fail" || ci === "error") return "fail";
  if (ci === "running") return "running";
  if (ci === "ok") return "ok";
  return self === "ok" ? "ok" : "none";
}
