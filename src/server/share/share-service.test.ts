import { describe, expect, it } from "vitest";
import { ObjectId } from "mongodb";
import {
  generateShareToken,
  hashShareToken,
  isShareLinkUsable,
  shareTokenMatches,
} from "@/server/share/share-service";
import type { ShareLinkDocument } from "@/server/db/collections";

function makeLink(overrides: Partial<ShareLinkDocument> = {}): ShareLinkDocument {
  const now = new Date("2026-01-01T00:00:00.000Z");
  return {
    _id: new ObjectId(),
    workspaceId: new ObjectId(),
    projectId: new ObjectId(),
    assetId: new ObjectId(),
    createdBy: "user-1",
    tokenHash: hashShareToken("token"),
    permission: "view",
    expiresAt: null,
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("generateShareToken", () => {
  it("produces a url-safe token of the expected length", () => {
    const token = generateShareToken();
    // 32 random bytes, base64url encoded, unpadded.
    expect(token).toHaveLength(43);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("does not repeat", () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateShareToken()));
    expect(tokens.size).toBe(200);
  });
});

describe("hashShareToken", () => {
  it("returns a hex SHA-256 digest", () => {
    const hash = hashShareToken("hello");
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]+$/);
    expect(hash).toBe("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  });

  it("is deterministic and differs per token", () => {
    expect(hashShareToken("a")).toBe(hashShareToken("a"));
    expect(hashShareToken("a")).not.toBe(hashShareToken("b"));
  });

  it("never returns the raw token", () => {
    const token = generateShareToken();
    expect(hashShareToken(token)).not.toContain(token);
  });
});

describe("shareTokenMatches", () => {
  it("accepts the matching token", () => {
    const token = generateShareToken();
    expect(shareTokenMatches(token, hashShareToken(token))).toBe(true);
  });

  it("rejects a different token", () => {
    expect(shareTokenMatches(generateShareToken(), hashShareToken(generateShareToken()))).toBe(
      false,
    );
  });

  it("rejects a malformed stored hash without throwing", () => {
    expect(shareTokenMatches("token", "not-hex")).toBe(false);
    expect(shareTokenMatches("token", "")).toBe(false);
  });
});

describe("isShareLinkUsable", () => {
  const now = new Date("2026-06-01T12:00:00.000Z");

  it("accepts a link with no expiry", () => {
    expect(isShareLinkUsable(makeLink(), now)).toBe(true);
  });

  it("accepts a link that expires in the future", () => {
    const expiresAt = new Date(now.getTime() + 60_000);
    expect(isShareLinkUsable(makeLink({ expiresAt }), now)).toBe(true);
  });

  it("rejects a link that has expired", () => {
    const expiresAt = new Date(now.getTime() - 1);
    expect(isShareLinkUsable(makeLink({ expiresAt }), now)).toBe(false);
  });

  it("rejects a link expiring exactly now", () => {
    expect(isShareLinkUsable(makeLink({ expiresAt: new Date(now) }), now)).toBe(false);
  });

  it("rejects a revoked link even when it has not expired", () => {
    const link = makeLink({
      revokedAt: new Date(now.getTime() - 1000),
      expiresAt: new Date(now.getTime() + 60_000),
    });
    expect(isShareLinkUsable(link, now)).toBe(false);
  });
});
