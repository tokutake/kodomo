import { createRepo } from "@/lib/git";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let name = "";
  try {
    const j = await req.json();
    name = String(j?.name ?? "");
  } catch {
    return new Response("JSON が不正です", { status: 400 });
  }
  const { status, message } = createRepo(name);
  return new Response(message, { status });
}
