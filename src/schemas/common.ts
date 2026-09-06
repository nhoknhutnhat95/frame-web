import { z } from "@/schemas/zod";

/** Reusable primitives for request validation at every API boundary. */

export const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, "Mã không hợp lệ");

export const trimmedString = (max: number) => z.string().trim().max(max);

/** Opaque pagination cursor (an ISO date plus id, base64url encoded). */
export const cursorSchema = z.string().trim().min(1).max(200);

export const paginationSchema = z.object({
  cursor: cursorSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export type Pagination = z.infer<typeof paginationSchema>;
