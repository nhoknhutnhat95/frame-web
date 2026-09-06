import { z } from "@/schemas/zod";
import { objectIdSchema } from "@/schemas/common";

export const sharePermissionSchema = z.enum(["view", "comment"]);

export const createShareLinkSchema = z
  .object({
    assetId: objectIdSchema,
    permission: sharePermissionSchema.default("view"),
    expiresAt: z.iso.datetime().nullable().default(null),
  })
  .strict()
  .refine((value) => value.expiresAt == null || new Date(value.expiresAt).getTime() > Date.now(), {
    message: "Hạn phải nằm ở tương lai",
    path: ["expiresAt"],
  });

/** Share tokens are 32 random bytes, base64url encoded -> 43 characters. */
export const shareTokenSchema = z
  .string()
  .trim()
  .min(20)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/, "Link chia sẻ không hợp lệ");

export type SharePermission = z.infer<typeof sharePermissionSchema>;
export type CreateShareLinkInput = z.infer<typeof createShareLinkSchema>;
