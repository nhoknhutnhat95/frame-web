import { describe, expect, it } from "vitest";
import {
  LOGIN_NAME_SHAPE,
  isLoginName,
  loginNameSchema,
  normalizeLoginName,
  signInSchema,
  signUpSchema,
} from "@/schemas/auth";

/**
 * What a login name is.
 *
 * One function, used by the forms, by the two services that make or invite a
 * name, and by Better Auth's own check at the door. They have to agree: a name
 * one of them lets through and another refuses is an account nobody can get
 * into, or an invitation nobody can accept.
 */
describe("a login name", () => {
  it("is two to thirty of: unaccented letters, digits, dot, underscore, hyphen", () => {
    for (const name of ["an", "tuan", "ngoc.anh", "khach_01", "tuan-do", "A1", "x".repeat(30)]) {
      expect(isLoginName(name), name).toBe(true);
    }
  });

  it("is not an address, and not anything an address needs", () => {
    for (const name of ["tuan@congty.com", "tuan@", "@tuan", "tuan+phim"]) {
      expect(isLoginName(name), name).toBe(false);
    }
  });

  it("is not a single letter, more than thirty, spaced or accented", () => {
    for (const name of ["", "a", "x".repeat(31), "tuan anh", " tuan", "tuấn", "đức", "tuan\n"]) {
      expect(isLoginName(name), JSON.stringify(name)).toBe(false);
    }
  });

  it("is the same account whatever the capitals or the spaces around it", () => {
    expect(normalizeLoginName("  Ngoc.Anh ")).toBe("ngoc.anh");
    expect(loginNameSchema.parse("  Ngoc.Anh ")).toBe("ngoc.anh");
  });

  it("is refused in one sentence that gives the rule", () => {
    const refused = loginNameSchema.safeParse("tuan@congty.com");
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.message).toBe(LOGIN_NAME_SHAPE);
    // Every part of the rule is in the sentence, so nobody has to guess.
    for (const part of ["2–30", "không dấu", "số", "dấu chấm", "gạch dưới", "gạch nối"]) {
      expect(LOGIN_NAME_SHAPE, part).toContain(part);
    }
  });
});

describe("the two forms", () => {
  it("holds a new account's name to the rule", () => {
    const made = signUpSchema.parse({
      name: " Tuấn ",
      username: " Tuan.Do ",
      password: "12345678",
    });
    expect(made).toEqual({ name: "Tuấn", username: "tuan.do", password: "12345678" });
    expect(
      signUpSchema.safeParse({ name: "Tuấn", username: "tuan@congty.com", password: "12345678" })
        .success,
    ).toBe(false);
  });

  it("asks sign-in only that something was typed", () => {
    // An account from before login names is still let in by its old address,
    // so the form must not turn one away on its shape before the server sees it.
    expect(signInSchema.parse({ username: " cu@congty.com ", password: "x" }).username).toBe(
      "cu@congty.com",
    );
    expect(signInSchema.safeParse({ username: "", password: "x" }).success).toBe(false);
  });

  it("has no field for an address", () => {
    // `.strict()`: a form still sending one is a form that was not updated.
    expect(
      signUpSchema.safeParse({
        name: "Tuấn",
        username: "tuan",
        email: "tuan@congty.com",
        password: "12345678",
      }).success,
    ).toBe(false);
  });
});
