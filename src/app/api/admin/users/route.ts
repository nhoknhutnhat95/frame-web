import { z } from "@/schemas/zod";
import { requireAdmin } from "@/server/admin/admin-role";
import { createUser, listUsers } from "@/server/admin/admin-service";
import { handleRouteError, jsonCreated, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    return jsonOk({ items: await listUsers() });
  } catch (error) {
    return handleRouteError(error, { action: "admin.user.list" });
  }
}

const createUserSchema = z.object({
  name: z.string().min(1).max(200),
  // Its shape is the service's to judge: a refusal from here reaches the
  // dialog as "Dữ liệu không hợp lệ", which does not say what a login name has
  // to look like.
  username: z.string().max(320),
  // No minimum. An administrator handing somebody their first password is not
  // the same act as a person choosing their own, and the installation this was
  // built for wanted short ones.
  password: z.string().min(1).max(200),
  isAdmin: z.boolean().default(false),
  // A client's account: what it starts opens to everybody else (D160).
  isClient: z.boolean().default(false),
});

export async function POST(request: Request) {
  try {
    const admin = await requireAdmin();
    const input = createUserSchema.parse(await readJsonBody(request));

    const user = await createUser({ ...input, createdBy: admin.id });
    return jsonCreated(user);
  } catch (error) {
    return handleRouteError(error, { action: "admin.user.create" });
  }
}
