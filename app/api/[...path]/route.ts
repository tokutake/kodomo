import { dispatch, type Route } from "@/lib/api";
import { browseRoutes } from "@/lib/routes-browse";
import { collabRoutes } from "@/lib/routes-collab";
import { coreRoutes } from "@/lib/routes-core";
import { opsRoutes } from "@/lib/routes-ops";
import { extraRoutes } from "@/lib/routes-extra";

export const dynamic = "force-dynamic";

const routes: Route[] = [...coreRoutes, ...browseRoutes, ...collabRoutes, ...opsRoutes, ...extraRoutes];

async function h(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return dispatch(req, "/" + (await params).path.join("/"), routes);
}
export { h as GET, h as POST, h as PATCH, h as PUT, h as DELETE };
