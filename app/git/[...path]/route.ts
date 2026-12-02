import { handleGit } from "@/lib/githttp";

export const dynamic = "force-dynamic";

async function h(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return handleGit(req, (await params).path);
}
export { h as GET, h as POST, h as HEAD };
