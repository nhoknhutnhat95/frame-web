import { searchQuerySchema } from "@/schemas/auth";
import {
  listAccessibleProjectIds,
  listClientOnlyProjectIds,
} from "@/server/permissions/permission-service";
import { searchEverything } from "@/server/search/search-service";
import { requireSession } from "@/server/auth/session";
import { handleRouteError, jsonOk } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const input = searchQuerySchema.parse({
      q: url.searchParams.get("q") ?? "",
    });

    const user = await requireSession();

    // Being signed in is not permission to see every title. The scope is the
    // projects this person is a member of, resolved before the query runs.
    const [projectScope, clientOnlyProjectIds] = await Promise.all([
      listAccessibleProjectIds(user.id),
      listClientOnlyProjectIds(user.id),
    ]);

    const results = await searchEverything({
      query: input.q,
      projectScope,
      clientOnlyProjectIds,
    });

    return jsonOk(results);
  } catch (error) {
    return handleRouteError(error, { action: "search.query" });
  }
}
