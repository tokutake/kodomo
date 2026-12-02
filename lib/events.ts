import { audit } from "./audit";
import type { Actor } from "./auth";
import type { Repo } from "./perm";
import { triggerCi } from "./ci";
import { syncPrsForPush } from "./prs";
import { emit } from "./webhooks";

export type RefChange = { ref: string; old: string; new: string };
const ZERO = "0".repeat(40);

export function diffRefs(before: Map<string, string>, after: Map<string, string>): RefChange[] {
  const out: RefChange[] = [];
  for (const [ref, sha] of after) if (before.get(ref) !== sha) out.push({ ref, old: before.get(ref) ?? ZERO, new: sha });
  for (const [ref, sha] of before) if (!after.has(ref)) out.push({ ref, old: sha, new: ZERO });
  return out;
}

/** push の後処理。他の機能（PR・CI・Webhook・通知）はここに足していく */
export async function afterPush(repo: Repo, actor: Actor, changes: RefChange[]) {
  if (!changes.length) return;
  audit(actor, "git.push", repo, changes.map((c) => `${c.ref} ${c.old.slice(0, 7)}->${c.new.slice(0, 7)}`).join(", "));
  const branches = changes.filter((c) => c.ref.startsWith("refs/heads/") && c.new !== ZERO).map((c) => c.ref.slice(11));
  if (branches.length) syncPrsForPush(repo, branches);
  for (const c of changes) if (c.ref.startsWith("refs/heads/") && c.new !== ZERO) triggerCi(repo, c.new);
  emit(repo, "push", { pusher: actor.name, pusher_kind: actor.kind, changes: changes.map((c) => ({ ref: c.ref, before: c.old, after: c.new })) });
}
