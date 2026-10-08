import { z } from "@/schemas/zod";

/**
 * The name an account signs in with.
 *
 * Not an address. Nothing here sends mail, so an address was only ever
 * something to type, and it read as a thing that had to be real: somewhere to
 * be reached, belonging to one person, ending in a domain. A login name is
 * whatever the account was given — `tuan`, `ngoc.anh`, `khach-01`.
 *
 * ASCII on purpose. A name with a diacritic in it can be typed two ways that
 * look identical and compare unequal, and the person locked out by that cannot
 * see why.
 *
 * Case is not part of it: `Tuan` and `tuan` are one account, stored lowered.
 */
export const LOGIN_NAME_MIN = 2;
export const LOGIN_NAME_MAX = 30;

const LOGIN_NAME = /^[a-z0-9._-]+$/i;

/** Said wherever a login name is refused for its shape. */
export const LOGIN_NAME_SHAPE =
  "Tên đăng nhập dài 2–30 ký tự, chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới và gạch nối";

export function normalizeLoginName(value: string): string {
  return value.trim().toLowerCase();
}

export function isLoginName(value: string): boolean {
  return value.length >= LOGIN_NAME_MIN && value.length <= LOGIN_NAME_MAX && LOGIN_NAME.test(value);
}

export const loginNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine(isLoginName, LOGIN_NAME_SHAPE);

export const signUpSchema = z
  .object({
    name: z.string().trim().min(1, "Nhập tên của bạn").max(80, "Tên không quá 80 ký tự"),
    username: loginNameSchema,
    password: z
      .string()
      .min(8, "Mật khẩu cần ít nhất 8 ký tự")
      .max(200, "Mật khẩu không quá 200 ký tự"),
  })
  .strict();

/**
 * Signing in asks only that something was typed.
 *
 * The shape is a rule about making a name, not about having one. An account
 * from before login names existed is still let in by the address it was made
 * with, and a name that is merely wrong is told so in the words a wrong
 * password gets, not corrected on its punctuation.
 */
export const signInSchema = z
  .object({
    username: z.string().trim().min(1, "Nhập tên đăng nhập").max(320),
    password: z.string().min(1, "Nhập mật khẩu của bạn").max(200),
  })
  .strict();

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(120),
});

export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;
