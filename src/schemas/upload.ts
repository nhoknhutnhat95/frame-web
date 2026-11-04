import { z } from "@/schemas/zod";
import { objectIdSchema } from "@/schemas/common";

export const uploadSessionStatusSchema = z.enum([
  "created",
  "uploading",
  "assembling",
  "completed",
  "cancelled",
  "expired",
  "error",
]);

export const createUploadSessionSchema = z
  .object({
    projectId: objectIdSchema,
    /** Existing video to add a version to; omit to create a new video. */
    videoId: objectIdSchema.optional(),
    folderId: z.union([objectIdSchema, z.literal("root")]).nullish(),
    /** Title for the new video when videoId is omitted. */
    videoTitle: z.string().trim().min(1).max(200).optional(),
    /**
     * Tags for the new card, when this upload creates one.
     *
     * Set here rather than afterwards so a card is never briefly untagged: the
     * board groups and filters by tag, and an asset that appears without its
     * tags and gains them a moment later moves under the reader.
     */
    tagIds: z.array(objectIdSchema).max(20).optional(),
    /** Required when adding a version to an existing video. */
    changeSummary: z.string().trim().max(1000).default(""),
    basedOnAssetId: objectIdSchema.optional(),
    fileName: z.string().trim().min(1).max(255),
    mimeType: z.string().trim().min(1).max(120).toLowerCase(),
    byteSize: z.number().int().positive(),
    lastModified: z.number().int().nonnegative().optional(),
  })
  .strict();

export const chunkIndexSchema = z.coerce.number().int().min(0).max(200_000);

export type UploadSessionStatus = z.infer<typeof uploadSessionStatusSchema>;
export type CreateUploadSessionInput = z.infer<typeof createUploadSessionSchema>;

export interface UploadSessionResponse {
  uploadId: string;
  assetId: string;
  chunkSize: number;
  totalChunks: number;
  receivedChunks: number[];
  receivedBytes: number;
  status: UploadSessionStatus;
  expiresAt: string;
  /**
   * The card the upload fills. Sent when the session is opened, which is when
   * a new card is made.
   */
  videoId?: string;
}
