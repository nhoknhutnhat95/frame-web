import { z } from "zod";

export const signUpSchema = z
  .object({
    name: z.string().trim().min(1, "Enter your name").max(80),
    email: z.email("Enter a valid email address").trim().toLowerCase(),
    password: z.string().min(8, "Use at least 8 characters").max(200),
  })
  .strict();

export const signInSchema = z
  .object({
    email: z.email("Enter a valid email address").trim().toLowerCase(),
    password: z.string().min(1, "Enter your password").max(200),
  })
  .strict();

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(120),
  workspaceId: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{24}$/),
});

export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;
