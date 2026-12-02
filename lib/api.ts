import { type Actor, actorFromHeaders, csrfOk } from "./auth";
import { HttpError } from "./errors";

export type Ctx = { req: Request; actor: Actor; m: string[]; body: Record<string, any>; url: URL; form: boolean };
export type Out = { json?: unknown; status?: number; to?: string; cookie?: string[]; text?: string } | void;
export type Route = [method: string, re: RegExp, fn: (c: Ctx) => Out | Promise<Out>];

const safeTo = (t: unknown): string | null =>
  typeof t === "string" && t.startsWith("/") && !t.startsWith("//") && !t.includes("\\") ? t : null;

async function readBody(req: Request): Promise<{ body: Record<string, any>; form: boolean }> {
  const ct = req.headers.get("content-type") ?? "";
  if (req.method === "GET" || req.method === "HEAD") return { body: {}, form: false };
  if (ct.includes("application/json")) {
    const t = await req.text();
    if (!t.trim()) return { body: {}, form: false };
    try {
      const j = JSON.parse(t);
      return { body: j && typeof j === "object" ? j : {}, form: false };
    } catch {
      throw new HttpError(400, "JSON が不正です");
    }
  }
  if (ct.includes("form")) {
    const fd = await req.formData();
    const body: Record<string, any> = {};
    for (const [k, v] of fd.entries()) if (typeof v === "string") body[k] = v;
    return { body, form: true };
  }
  return { body: {}, form: false };
}

export async function dispatch(req: Request, path: string, routes: Route[]): Promise<Response> {
  const url = new URL(req.url);
  let form = false;
  let body: Record<string, any> = {};
  try {
    ({ body, form } = await readBody(req));
    let method = req.method;
    if (form && method === "POST" && typeof body._method === "string") method = body._method.toUpperCase();
    const actor = actorFromHeaders(req.headers);
    if (!csrfOk(req, actor)) throw new HttpError(403, "不正なリクエスト元です");
    for (const [m, re, fn] of routes) {
      if (m !== method) continue;
      const mm = re.exec(path);
      if (!mm) continue;
      const out = (await fn({ req, actor, m: mm.slice(1).map(decodeURIComponent), body, url, form })) ?? {};
      const headers = new Headers();
      for (const c of out.cookie ?? []) headers.append("Set-Cookie", c);
      const to = form ? (safeTo(body._redirect) ?? out.to) : undefined;
      if (to) {
        headers.set("Location", to);
        return new Response(null, { status: 303, headers });
      }
      if (out.text !== undefined) {
        headers.set("Content-Type", "text/plain; charset=utf-8");
        return new Response(out.text, { status: out.status ?? 200, headers });
      }
      headers.set("Content-Type", "application/json");
      return new Response(JSON.stringify(out.json ?? { ok: true }), { status: out.status ?? 200, headers });
    }
    throw new HttpError(404, "エンドポイントが見つかりません");
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    const message = e instanceof HttpError ? e.message : "内部エラー";
    if (!(e instanceof HttpError)) console.error(e);
    if (form) {
      let back = safeTo(body._back);
      if (!back) {
        try {
          const r = new URL(req.headers.get("referer") ?? "");
          back = r.pathname;
        } catch {}
      }
      if (back) {
        const u = new URL(back, "http://x");
        u.searchParams.set("e", message);
        return new Response(null, { status: 303, headers: { Location: u.pathname + u.search } });
      }
    }
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (status === 401) h["WWW-Authenticate"] = 'Basic realm="kodomo"';
    return new Response(JSON.stringify({ error: message }), { status, headers: h });
  }
}
