import { spawn } from "node:child_process";
import { actorFromHeaders } from "@/lib/auth";
import { resolveRef } from "@/lib/browse";
import { HttpError } from "@/lib/errors";
import { accessLevel, READ } from "@/lib/perm";
import { getRepo, repoDir } from "@/lib/repos";

export const dynamic = "force-dynamic";

/** ソースコードのアーカイブ（git archive）。読めるリポジトリのみ */
export async function GET(req: Request, { params }: { params: Promise<{ owner: string; name: string; ref: string }> }) {
  const { owner, name, ref } = await params;
  let actor;
  try { actor = actorFromHeaders(req.headers); } catch (e) {
    return new Response(e instanceof HttpError ? e.message : "error", { status: 401 });
  }
  const repo = getRepo(owner, name);
  if (!repo || accessLevel(repo, actor) < READ) return new Response("not found", { status: 404 });
  const r = decodeURIComponent(ref);
  const sha = resolveRef(repoDir(repo), r);
  if (!sha) return new Response("not found", { status: 404 });
  const format = new URL(req.url).searchParams.get("format") === "zip" ? "zip" : "tar.gz";
  const prefix = `${repo.name}-${r.replace(/[^A-Za-z0-9._-]/g, "-")}`;
  const p = spawn("git", ["-C", repoDir(repo), "archive", `--format=${format}`, `--prefix=${prefix}/`, sha], { env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "/tmp" } as unknown as NodeJS.ProcessEnv });
  const stream = new ReadableStream({
    start(c) {
      p.stdout.on("data", (d: Buffer) => c.enqueue(new Uint8Array(d)));
      p.on("close", () => c.close());
      p.on("error", (e: Error) => c.error(e));
    },
    cancel() { p.kill(); },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": format === "zip" ? "application/zip" : "application/gzip",
      "Content-Disposition": `attachment; filename="${prefix}.${format}"`,
    },
  });
}
