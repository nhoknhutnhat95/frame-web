import { describe, expect, it } from "vitest";
import { z } from "@/schemas/zod";
import { signInSchema, signUpSchema } from "@/schemas/auth";

/**
 * The messages nobody wrote.
 *
 * Every schema carries two kinds: the ones written beside the constraint, and
 * the ones Zod supplies when none was. `interface-is-vietnamese.test.ts`
 * covers the first kind, by reading the source. The second kind is not in the
 * source at all, which is how "Invalid email address" and "Too big: expected
 * string to have <=80 characters" reached the sign-in form, where the field
 * error is `issue.message` verbatim.
 */

const messageOf = (result: { success: boolean; error?: z.ZodError }) =>
  result.success ? "" : (result.error?.issues[0]?.message ?? "");

const VIETNAMESE = /[àáâãèéêìíòóôõùúýăđĩũơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

describe("zod speaks Vietnamese", () => {
  it("says so in the messages it writes itself", () => {
    // No message given to any of these, so every word comes from the locale.
    for (const schema of [z.string().max(2), z.string().min(4), z.number(), z.email()]) {
      const message = messageOf(schema.safeParse("abc"));
      expect(message, message).toMatch(VIETNAMESE);
    }
  });

  it("configures the validator rather than one schema", () => {
    // Built here, from the re-export, and never handed a message: whatever it
    // answers with proves the configuration reaches anything importing `z`.
    const message = messageOf(z.object({ tuoi: z.number() }).safeParse({ tuoi: "x" }));
    expect(message).toMatch(VIETNAMESE);
  });

  it("answers the sign-in form in Vietnamese, written message or not", () => {
    // The screen that put this on the map. Each of these renders under a field.
    // Named the way the label names it, and saying the shape: the label alone
    // invites "tuan", and "không hợp lệ" would not say what is wrong with it.
    for (const name of ["tuan", "tuan@congty", "khong-phai-email"]) {
      expect(messageOf(signInSchema.safeParse({ email: name, password: "x" })), name).toBe(
        "Tên đăng nhập phải có dạng ban@congty.com",
      );
    }
    expect(
      messageOf(signUpSchema.safeParse({ name: "A", email: "tuan", password: "d".repeat(9) })),
    ).toBe("Tên đăng nhập phải có dạng ban@congty.com");
    expect(
      messageOf(signUpSchema.safeParse({ name: "A", email: "a@b.co", password: "ngan" })),
    ).toBe("Mật khẩu cần ít nhất 8 ký tự");

    // The one nobody wrote a message for until the locale existed.
    const tooLong = messageOf(
      signUpSchema.safeParse({ name: "n".repeat(200), email: "a@b.co", password: "d".repeat(9) }),
    );
    expect(tooLong, tooLong).toMatch(VIETNAMESE);
  });
});
