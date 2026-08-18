import { z } from "zod";

export const assetStatusSchema = z.enum([
  "uploading",
  "assembling",
  "processing",
  "ready",
  "error",
  "deleted",
]);

export const assetSortSchema = z
  .enum(["name-asc", "name-desc", "updated-desc", "updated-asc"])
  .default("updated-desc");

export const updateAssetSchema = z
  .object({ displayName: z.string().trim().min(1).max(200) })
  .strict();

export const listAssetsQuerySchema = z.object({
  sort: assetSortSchema.optional(),
  cursor: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export type AssetStatus = z.infer<typeof assetStatusSchema>;
export type AssetSort = z.infer<typeof assetSortSchema>;
