import { z } from "@/schemas/zod";
import { requireAdmin } from "@/server/admin/admin-role";
import { deleteUser, setAdmin, setClient, setPassword } from "@/server/admin/admin-service";
import { handleRouteError, jsonOk, readJsonBody } from "@/server/http/respond";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const patchSchema = z
  .object({
    isAdmin: z.boolean().optional(),
    isClient: z.boolean().optional(),
    password: z.string().min(1).max(200).optional(),
  })
  .refine(
    (value) =>
      value.isAdmin !== undefined || value.isClient !== undefined || value.password !== undefined,
    { message: "Không có gì để thay đổi" },
  );

export async function PATCH(request: Request, ctx: RouteContext<"/api/admin/users/[userId]">) {
  try {
    const admin = await requireAdmin();
    const { userId } = await ctx.params;
    const input = patchSchema.parse(await readJsonBody(request));

    // Order matters only in that both are recorded: each is its own line in the
    // audit log, because "made an administrator" and "given a new password" are
    // different things to have to answer for later.
    if (input.isAdmin !== undefined) await setAdmin(userId, input.isAdmin, admin.id);
    if (input.isClient !== undefined) await setClient(userId, input.isClient, admin.id);
    if (input.password !== undefined) await setPassword(userId, input.password, admin.id);

    return jsonOk({ ok: true });
  } catch (error) {
    return handleRouteError(error, { action: "admin.user.update" });
  }
}

/** Deletes an account by hiding it: nothing is erased (D157). */
export async function DELETE(_request: Request, ctx: RouteContext<"/api/admin/users/[userId]">) {
  try {
    const admin = await requireAdmin();
    const { userId } = await ctx.params;
    await deleteUser(userId, admin.id);
    return jsonOk({ ok: true });
  } catch (error) {
    return handleRouteError(error, { action: "admin.user.delete" });
  }
}
