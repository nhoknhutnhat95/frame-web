import { z } from "zod";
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
}
