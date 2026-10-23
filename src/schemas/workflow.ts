import { z } from "@/schemas/zod";
import { objectIdSchema } from "@/schemas/common";
import { LINK_URL_MAX } from "@/lib/script-links";
import { OVERRIDE_REASON_MAX, OVERRIDE_REASON_MIN } from "@/server/workflow/transition-policy";

/**
 * Request validation for the Phase 2 workflow.
 *
 * Server-owned fields are absent by design: a client never sends a workflow
 * status, a version number, a deadline, an approver or a decision timestamp.
 * The only concurrency token it may send is the revision it last saw.
 */

export const projectRoleSchema = z.enum([
  "project_admin",
  "content_creator",
  "internal_reviewer",
  "client_reviewer",
  "viewer",
]);

const decisionNote = z.string().trim().max(2000).optional();
const overrideReason = z.string().trim().min(OVERRIDE_REASON_MIN).max(OVERRIDE_REASON_MAX);
const expectedRevision = z.number().int().min(0).optional();

export const internalDecisionSchema = z
  .object({
    decision: z.enum(["approve", "request_changes"]),
    note: decisionNote,
    overrideReason: overrideReason.optional(),
    expectedRevision,
  })
  .strict()
  // The note is the whole content of a change request: it is the instruction
  // the creator works from. The dialog has always insisted on it, but the
  // dialog is not the boundary.
  .refine((value) => value.decision !== "request_changes" || (value.note?.trim().length ?? 0) > 0, {
    message: "Nói rõ cần sửa gì",
    path: ["note"],
  });

export const clientDecisionSchema = z
  .object({
    decision: z.enum(["approve", "request_changes"]),
    note: decisionNote,
    overrideReason: overrideReason.optional(),
    expectedRevision,
  })
  .strict()
  .refine((value) => value.decision !== "request_changes" || (value.note?.trim().length ?? 0) > 0, {
    message: "Nói rõ cần sửa gì",
    path: ["note"],
  });

export const reopenSchema = z
  .object({
    reason: overrideReason,
    expectedRevision,
  })
  .strict();

export const reissueRequestSchema = z
  .object({
    reason: overrideReason,
  })
  .strict();

export const cancelRequestSchema = z.object({ reason: overrideReason }).strict();

/**
 * The address on a link card (D154). Only http and https, so a card can never
 * put a `javascript:` or a `data:` address behind something people click.
 */
export const linkUrlSchema = z
  .string()
  .trim()
  .max(LINK_URL_MAX, "Link này dài quá")
  .pipe(
    z.url({
      protocol: /^https?$/,
      error: "Cần một link đầy đủ, bắt đầu bằng http:// hoặc https://",
    }),
  );

export const createVideoSchema = z
  .object({
    folderId: z.union([objectIdSchema, z.literal("root")]).nullish(),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000).default(""),
    tagIds: z.array(objectIdSchema).max(20).default([]),
    internalReviewerIds: z.array(z.string().trim().min(1)).max(20).default([]),
    clientReviewerIds: z.array(z.string().trim().min(1)).max(20).default([]),
    /** Makes the card a link: no file, only this address (D154). */
    linkUrl: linkUrlSchema.optional(),
  })
  .strict();

/**
 * "root" is the project root, spelled out rather than left as null so a query
 * string can say it. Absent means "unchanged" on a PATCH, which is why moving
 * something back to the root has to be expressible.
 */
export const folderTargetSchema = z.union([objectIdSchema, z.literal("root")]);

export const updateVideoSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(2000).optional(),
    tagIds: z.array(objectIdSchema).max(20).optional(),
    internalReviewerIds: z.array(z.string().trim().min(1)).max(20).optional(),
    clientReviewerIds: z.array(z.string().trim().min(1)).max(20).optional(),
    lifecycleStatus: z.enum(["active", "archived"]).optional(),
    folderId: folderTargetSchema.nullish(),
    /** A new address for a link card; any other card refuses it. */
    linkUrl: linkUrlSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "Không có thay đổi nào được gửi" });

export const listVideosQuerySchema = z.object({
  folderId: z.string().trim().max(40).optional(),
  tagIds: z.string().optional(),
  status: z.string().optional(),
  search: z.string().trim().max(120).optional(),
  sort: z.string().optional(),
  cursor: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  groupBy: z.enum(["none", "tag", "status"]).optional(),
});

export const createFolderSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    parentFolderId: folderTargetSchema.nullish(),
  })
  .strict();

export const updateFolderSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    parentFolderId: folderTargetSchema.nullish(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "Không có thay đổi nào được gửi" });

export const moveItemsSchema = z
  .object({
    videoIds: z.array(objectIdSchema).max(200).optional(),
    folderIds: z.array(objectIdSchema).max(200).optional(),
    destinationFolderId: folderTargetSchema.nullish(),
  })
  .strict()
  .refine((value) => (value.videoIds?.length ?? 0) + (value.folderIds?.length ?? 0) > 0, {
    message: "Không có gì để chuyển",
  });

export const createTagSchema = z
  .object({
    name: z.string().trim().min(1).max(40),
    color: z.enum(["violet", "blue", "emerald", "amber", "rose", "cyan", "slate"]),
  })
  .strict();

export const updateTagSchema = z
  .object({
    name: z.string().trim().min(1).max(40).optional(),
    color: z.enum(["violet", "blue", "emerald", "amber", "rose", "cyan", "slate"]).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "Không có thay đổi nào được gửi" });

export const addMemberSchema = z
  .object({
    userId: z.string().trim().min(1),
    roles: z.array(projectRoleSchema).min(1).max(5),
  })
  .strict();

export const updateMemberSchema = z
  .object({
    roles: z.array(projectRoleSchema).min(1).max(5).optional(),
    status: z.enum(["active", "suspended"]).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "Không có thay đổi nào được gửi" });

export const createInvitationSchema = z
  .object({
    // Its shape is the service's to judge, so the refusal can say what a login
    // name has to look like instead of "Dữ liệu không hợp lệ".
    username: z.string().max(320),
    roles: z.array(projectRoleSchema).min(1).max(5),
  })
  .strict();

export const feedbackResolutionSchema = z
  .object({
    sourceCommentId: objectIdSchema,
    resolution: z.enum(["addressed", "not_addressed", "not_applicable"]),
    note: z.string().trim().max(1000).nullable().default(null),
  })
  .strict();

export const notificationUpdateSchema = z.object({ isRead: z.boolean() }).strict();

export type InternalDecisionInput = z.infer<typeof internalDecisionSchema>;
export type ClientDecisionInput = z.infer<typeof clientDecisionSchema>;
