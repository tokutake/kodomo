import { dispatch, type Route } from "@/lib/api";
import { coreRoutes } from "@/lib/routes-core";

export const dynamic = "force-dynamic";

const routes: Route[] = [...coreRoutes];

async function h(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return dispatch(req, "/" + (await params).path.join("/"), routes);
}
export { h as GET, h as POST, h as PATCH, h as PUT, h as DELETE };
