import { z } from "@/schemas/zod";
import { COMMENT_MAX_LENGTH, GUEST_NAME_MAX_LENGTH } from "@/lib/constants";
import { annotationSchema } from "@/schemas/annotation";

export const commentVisibilitySchema = z.enum(["project", "public"]);
/** Who the comment is addressed to. Replaces the MVP visibility flag. */
export const commentAudienceSchema = z.enum(["internal", "client", "public"]);
export const commentStatusSchema = z.enum(["open", "resolved"]);
export const commentSortSchema = z.enum(["timeline", "newest"]).default("timeline");
export const commentFilterSchema = z.enum(["open", "all"]).default("all");

/**
 * A comment carries text, a drawing, or both -- but never neither. `timeMs` is
 * range-checked against the asset duration by the service layer, which is the
 * only place that knows it.
 */
const commentBodyBase = {
  body: z.string().trim().max(COMMENT_MAX_LENGTH).default(""),
  timeMs: z
    .number()
    .int()
    .min(0)
    .max(24 * 60 * 60 * 1000),
  annotation: annotationSchema.nullable().optional(),
  /**
   * Where in a script the comment was left.
   *
   * The quote is sent with the offsets and stored beside them. Offsets only
   * mean anything against the exact text they were taken from, so when a later
   * version says something different the comment can still show what was
   * highlighted instead of pointing at whatever now sits in that range.
   */
  textAnchor: z
    .object({
      blockIndex: z.number().int().min(0).max(100_000),
      start: z.number().int().min(0).max(1_000_000),
      end: z.number().int().min(0).max(1_000_000),
      quote: z.string().max(2_000),
    })
    .strict()
    .refine((value) => value.end > value.start, {
      message: "Đoạn bôi phải phủ lên nội dung nào đó",
    })
    .nullable()
    .optional(),
};

const requireContent = <T extends { body: string; annotation?: unknown; textAnchor?: unknown }>(
  value: T,
) =>
  value.body.length > 0 ||
  (value.annotation != null && value.annotation !== undefined) ||
  (value.textAnchor != null && value.textAnchor !== undefined);

export const createCommentSchema = z
  .object({
    ...commentBodyBase,
    audience: commentAudienceSchema.default("internal"),
  })
  .strict()
  .refine(requireContent, {
    message: "Thêm bình luận, nét vẽ hoặc đoạn bôi trước khi gửi",
    path: ["body"],
  });

export const createGuestCommentSchema = z
  .object({
    ...commentBodyBase,
    guestName: z.string().trim().min(1, "Nhập tên của bạn").max(GUEST_NAME_MAX_LENGTH),
  })
  .strict()
  .refine(requireContent, {
    message: "Thêm bình luận, nét vẽ hoặc đoạn bôi trước khi gửi",
    path: ["body"],
  });

export const updateCommentSchema = z
  .object({
    body: z.string().trim().max(COMMENT_MAX_LENGTH).optional(),
    audience: commentAudienceSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "Không có thay đổi nào được gửi" });

export const listCommentsQuerySchema = z.object({
  sort: commentSortSchema.optional(),
  status: commentFilterSchema.optional(),
});

export type CommentVisibility = z.infer<typeof commentVisibilitySchema>;
export type CommentAudience = z.infer<typeof commentAudienceSchema>;
export type CommentStatus = z.infer<typeof commentStatusSchema>;
export type CommentSort = z.infer<typeof commentSortSchema>;
export type CommentFilter = z.infer<typeof commentFilterSchema>;
export type CreateCommentInput = z.infer<typeof createCommentSchema>;
export type CreateGuestCommentInput = z.infer<typeof createGuestCommentSchema>;
export type UpdateCommentInput = z.infer<typeof updateCommentSchema>;
