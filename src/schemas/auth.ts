import { z } from "@/schemas/zod";

export const signUpSchema = z
  .object({
    name: z.string().trim().min(1, "Nhập tên của bạn").max(80, "Tên không quá 80 ký tự"),
    email: z.email("Email không hợp lệ").trim().toLowerCase(),
    password: z
      .string()
      .min(8, "Mật khẩu cần ít nhất 8 ký tự")
      .max(200, "Mật khẩu không quá 200 ký tự"),
  })
  .strict();

export const signInSchema = z
  .object({
    email: z.email("Email không hợp lệ").trim().toLowerCase(),
    password: z.string().min(1, "Nhập mật khẩu của bạn").max(200),
  })
  .strict();

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(120),
});

export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;
