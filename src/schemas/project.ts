import { z } from "zod";
import {
  PROJECT_ACCENTS,
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
} from "@/lib/constants";
import { objectIdSchema } from "@/schemas/common";

export const projectStatusSchema = z.enum(["active", "archived"]);
export const projectAccentSchema = z.enum(PROJECT_ACCENTS);

export const projectSortSchema = z
  .enum(["name-asc", "name-desc", "updated-desc", "updated-asc"])
  .default("updated-desc");

export const createProjectSchema = z
  .object({
    workspaceId: objectIdSchema,
    name: z.string().trim().min(1, "Name is required").max(PROJECT_NAME_MAX_LENGTH),
    description: z.string().trim().max(PROJECT_DESCRIPTION_MAX_LENGTH).default(""),
    accent: projectAccentSchema.default("violet"),
  })
  .strict();

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(PROJECT_NAME_MAX_LENGTH).optional(),
    description: z.string().trim().max(PROJECT_DESCRIPTION_MAX_LENGTH).optional(),
    accent: projectAccentSchema.optional(),
    status: projectStatusSchema.optional(),
    // Reviewers a new video inherits when the upload form leaves them blank.
    defaultInternalReviewerIds: z.array(z.string().trim().min(1)).max(20).optional(),
    defaultClientReviewerIds: z.array(z.string().trim().min(1)).max(20).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: "No changes supplied" });

export const deleteProjectSchema = z.object({ confirm: z.literal(true) }).strict();

export const listProjectsQuerySchema = z.object({
  workspaceId: objectIdSchema,
  status: projectStatusSchema.optional(),
  sort: projectSortSchema.optional(),
  cursor: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export type ProjectStatus = z.infer<typeof projectStatusSchema>;
export type ProjectSort = z.infer<typeof projectSortSchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
