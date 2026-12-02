import { git, gitBuf, validPath, validRef } from "./gitx";
import { readNote } from "./intent";
import type { Repo } from "./perm";
import { repoDir } from "./repos";

export function resolveRef(dir: string, ref: string): string | null {
  if (!validRef(ref)) return null;
  for (const cand of [ref, `refs/heads/${ref}`, `refs/tags/${ref}`]) {
    const r = git(dir, ["rev-parse", "--verify", "--quiet", `${cand}^{commit}`]);
    if (r.code === 0) return r.out.trim();
  }
  return null;
}
export function listBranches(dir: string) {
  const f = "%(refname:short)%09%(objectname)%09%(committerdate:unix)%09%(authorname)%09%(subject)";
  return git(dir, ["for-each-ref", "--sort=-committerdate", `--format=${f}`, "refs/heads"]).out
    .split("\n").filter(Boolean).map((l) => {
      const [name, sha, date, author, ...s] = l.split("\t");
      return { name, sha, date: Number(date), author, subject: s.join("\t") };
    });
}
export function listTags(dir: string) {
  const f = "%(refname:short)%09%(*objectname)%09%(objectname)%09%(creatordate:unix)%09%(subject)";
  return git(dir, ["for-each-ref", "--sort=-creatordate", `--format=${f}`, "refs/tags"]).out
    .split("\n").filter(Boolean).map((l) => {
      const [name, peeled, sha, date, ...s] = l.split("\t");
      return { name, sha: peeled || sha, date: Number(date), subject: s.join("\t") };
    });
}
export function defaultRef(repo: Repo): string | null {
  const dir = repoDir(repo);
  if (resolveRef(dir, `refs/heads/${repo.default_branch}`)) return repo.default_branch;
  return listBranches(dir)[0]?.name ?? null;
}

export type TreeEntry = { mode: string; type: "blob" | "tree" | "commit"; sha: string; size: number | null; name: string };
export function listTree(dir: string, sha: string, p: string): TreeEntry[] | null {
  if (!validPath(p)) return null;
  const r = git(dir, ["ls-tree", "-z", "-l", `${sha}:${p}`]);
  if (r.code !== 0) return null;
  const rows = r.out.split("\0").filter(Boolean).map((l) => {
    const m = /^(\d+) (\w+)\s+([0-9a-f]+)\s+(-|\d+)\t(.*)$/s.exec(l)!;
    return { mode: m[1], type: m[2] as TreeEntry["type"], sha: m[3], size: m[4] === "-" ? null : Number(m[4]), name: m[5] };
  });
  return rows.sort((a, b) => (a.type === "tree" ? 0 : 1) - (b.type === "tree" ? 0 : 1) || a.name.localeCompare(b.name));
}
export function readBlob(dir: string, sha: string, p: string, max = 512 * 1024) {
  if (!validPath(p) || !p) return null;
  const t = git(dir, ["cat-file", "-t", `${sha}:${p}`]);
  if (t.code !== 0 || t.out.trim() !== "blob") return null;
  const size = Number(git(dir, ["cat-file", "-s", `${sha}:${p}`]).out.trim());
  const buf = gitBuf(dir, ["cat-file", "blob", `${sha}:${p}`]).out;
  const head = buf.subarray(0, 8000);
  const binary = head.includes(0);
  return { size, binary, truncated: size > max, text: binary ? "" : buf.subarray(0, max).toString("utf8") };
}
export function readme(dir: string, sha: string) {
  const root = listTree(dir, sha, "") ?? [];
  const f = root.find((e) => e.type === "blob" && /^readme(\.md|\.markdown|\.txt)?$/i.test(e.name));
  if (!f) return null;
  const b = readBlob(dir, sha, f.name, 200 * 1024);
  return b && !b.binary ? { name: f.name, text: b.text } : null;
}

export type CommitRow = { sha: string; short: string; subject: string; author: string; date: number };
export function listCommits(dir: string, sha: string, n = 30, skip = 0): CommitRow[] {
  const r = git(dir, ["log", `-n${n}`, `--skip=${skip}`, "--format=%H%x09%h%x09%an%x09%ct%x09%s", sha]);
  return r.out.split("\n").filter(Boolean).map((l) => {
    const [s, short, author, date, ...sub] = l.split("\t");
    return { sha: s, short, author, date: Number(date), subject: sub.join("\t") };
  });
}
export function commitDetail(dir: string, sha: string) {
  const r = git(dir, ["rev-parse", "--verify", "--quiet", `${sha}^{commit}`]);
  if (r.code !== 0) return null;
  const full = r.out.trim();
  const meta = git(dir, ["show", "-s", "--no-color", "--format=%s%n%an <%ae>%n%ct%n%P%n%b", full]).out.split("\n");
  const diff = limitText(git(dir, ["show", "--no-color", "--format=", "--patch", "--stat", full]).out);
  return { full, subject: meta[0], author: meta[1], date: Number(meta[2]), parents: (meta[3] ?? "").split(" ").filter(Boolean), body: meta.slice(4).join("\n").trim(), diff };
}
export function limitText(s: string, max = 300_000) {
  return s.length > max ? s.slice(0, max) + "\n... (省略)" : s;
}
export function compare(dir: string, base: string, head: string) {
  const b = resolveRef(dir, base), h = resolveRef(dir, head);
  if (!b || !h) return null;
  const mb = git(dir, ["merge-base", b, h]).out.trim();
  const commits = listCommits(dir, `${b}..${h}`, 100);
  const counts = git(dir, ["rev-list", "--left-right", "--count", `${b}...${h}`]).out.trim().split(/\s+/).map(Number);
  const range = mb ? `${mb}..${h}` : `${b}..${h}`;
  const stat = git(dir, ["diff", "--no-color", "--stat", mb || b, h]).out;
  const diff = limitText(git(dir, ["diff", "--no-color", mb || b, h]).out);
  return { base: b, head: h, mergeBase: mb, commits, behind: counts[0] ?? 0, ahead: counts[1] ?? 0, stat, diff, range };
}

export type Hit = { kind: "code" | "commit" | "intent"; repo: string; ref: string; sha: string; path?: string; line?: number; text: string };
export function searchRepo(repo: Repo, qs: string, limit = 40): Hit[] {
  const dir = repoDir(repo);
  const full = `${repo.owner}/${repo.name}`;
  const hits: Hit[] = [];
  const ref = defaultRef(repo);
  if (!ref || !qs.trim() || qs.length > 200) return hits;
  const sha = resolveRef(dir, ref)!;
  const g = git(dir, ["grep", "-n", "-I", "-i", "-F", "--max-count=3", "-e", qs, sha, "--"]);
  for (const l of g.out.split("\n").filter(Boolean).slice(0, limit)) {
    const m = new RegExp(`^${sha}:(.*?):(\\d+):(.*)$`).exec(l);
    if (m) hits.push({ kind: "code", repo: full, ref, sha, path: m[1], line: Number(m[2]), text: m[3].slice(0, 300) });
  }
  const c = git(dir, ["log", `-n${limit}`, "-i", "-F", `--grep=${qs}`, "--format=%H%x09%s", sha]);
  for (const l of c.out.split("\n").filter(Boolean)) {
    const [s, ...sub] = l.split("\t");
    hits.push({ kind: "commit", repo: full, ref, sha: s, text: sub.join("\t") });
  }
  // 意図の検索: notes を走査（上限あり）
  const notes = git(dir, ["notes", "--ref=kodomo", "list"]).out.split("\n").filter(Boolean).slice(0, 1000);
  const ql = qs.toLowerCase();
  for (const l of notes) {
    const [, commit] = l.split(" ");
    if (!/^[0-9a-f]{40}$/.test(commit ?? "")) continue;
    const n = readNote(dir, commit);
    if (n && n.intent.toLowerCase().includes(ql)) hits.push({ kind: "intent", repo: full, ref, sha: commit, text: n.intent });
    if (hits.length > limit * 3) break;
  }
  return hits;
}
