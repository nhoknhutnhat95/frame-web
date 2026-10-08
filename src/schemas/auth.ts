import { z } from "@/schemas/zod";

/**
 * What a login name has to look like, said wherever one is refused.
 *
 * The interface calls the thing a person signs in with "tên đăng nhập". It is
 * still an address underneath — Better Auth keys an account on one, and an
 * invitation finds its account by it — but no mail is ever sent to it, so to
 * the people using the app it is only ever the name they type to get in. The
 * label alone would invite "tuan", which is refused; this says the shape rather
 * than calling the name invalid.
 */
export const LOGIN_NAME_SHAPE = "Tên đăng nhập phải có dạng ban@congty.com";

export const loginNameSchema = z.email(LOGIN_NAME_SHAPE).trim().toLowerCase();

export const signUpSchema = z
  .object({
    name: z.string().trim().min(1, "Nhập tên của bạn").max(80, "Tên không quá 80 ký tự"),
    email: loginNameSchema,
    password: z
      .string()
      .min(8, "Mật khẩu cần ít nhất 8 ký tự")
      .max(200, "Mật khẩu không quá 200 ký tự"),
  })
  .strict();

export const signInSchema = z
  .object({
    email: loginNameSchema,
    password: z.string().min(1, "Nhập mật khẩu của bạn").max(200),
  })
  .strict();

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(120),
});

export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;
