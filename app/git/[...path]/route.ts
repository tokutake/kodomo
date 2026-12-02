import { repoPath, serveGit } from "@/lib/git";

export const dynamic = "force-dynamic";

async function handle(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const name = (path[0] ?? "").replace(/\.git$/, "");
  if (!repoPath(name)) return new Response("not found", { status: 404 });
  const body = Buffer.from(await req.arrayBuffer());
  return serveGit(req, path.join("/"), body);
}

export { handle as GET, handle as POST, handle as HEAD };
