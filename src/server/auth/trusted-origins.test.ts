import { describe, expect, it } from "vitest";
import { trustedOriginsFor, type OriginConfig } from "@/server/auth/trusted-origins";

/**
 * Who may talk to the sign-in endpoint.
 *
 * A list that is too short locks a real deployment out of its own login page;
 * one that is too long is a cross-origin hole in the only endpoint that hands
 * out sessions. Both failures are quiet until somebody is standing in front of
 * them, so they are worth pinning down here.
 */

function configuration(overrides: Partial<OriginConfig> = {}): OriginConfig {
  return {
    NODE_ENV: "production",
    BETTER_AUTH_URL: "https://review.example.com",
    PUBLIC_APP_URL: "https://review.example.com",
    MOBILE_APP_SCHEME: "framer://",
    EXTRA_TRUSTED_ORIGINS: [],
    ...overrides,
  };
}

describe("the origins the auth endpoints trust", () => {
  it("is what the app is configured with, plus the mobile scheme", () => {
    expect(trustedOriginsFor(configuration())).toEqual([
      "https://review.example.com",
      "framer://",
    ]);
  });

  /**
   * The case this variable exists for: one installation answering to a second
   * public name, which is neither of the URLs it is configured with.
   */
  it("takes the further names the installation answers to", () => {
    const origins = trustedOriginsFor(
      configuration({ EXTRA_TRUSTED_ORIGINS: ["https://mbcap.plusstudio.vn"] }),
    );

    expect(origins).toContain("https://mbcap.plusstudio.vn");
  });

  it("trusts nothing in production that was not named", () => {
    const origins = trustedOriginsFor(configuration());

    // The loopback spellings below are a development convenience and have no
    // business being trusted by a server on the internet.
    expect(origins).not.toContain("https://localhost");
    expect(origins).not.toContain("https://127.0.0.1");
  });

  /**
   * Development is served on a LAN address, reached over localhost by the
   * browser on the same machine and over 127.0.0.1 by Playwright. All three
   * are the same server, and being refused by one of them is a morning gone.
   */
  it("adds the loopback spellings outside production, extras included", () => {
    const origins = trustedOriginsFor(
      configuration({
        NODE_ENV: "development",
        BETTER_AUTH_URL: "http://192.168.1.126:3000",
        PUBLIC_APP_URL: "http://192.168.1.126:3000",
        EXTRA_TRUSTED_ORIGINS: ["https://mbcap.plusstudio.vn"],
      }),
    );

    expect(origins).toContain("http://192.168.1.126:3000");
    expect(origins).toContain("http://localhost:3000");
    expect(origins).toContain("http://127.0.0.1:3000");
    expect(origins).toContain("https://mbcap.plusstudio.vn");
  });

  it("says each origin once, however many ways it was configured", () => {
    const origins = trustedOriginsFor(
      configuration({ EXTRA_TRUSTED_ORIGINS: ["https://review.example.com"] }),
    );

    expect(origins).toEqual([...new Set(origins)]);
  });
});
