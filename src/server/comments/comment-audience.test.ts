import { describe, expect, it } from "vitest";
import {
  isClientResponse,
  readableAudiences,
  resolveWriteAudience,
} from "@/server/comments/comment-audience";
import { capabilitiesForProjectRole } from "@/server/permissions/role-definitions";
import { AppError } from "@/lib/errors";

/**
 * Regression tests for the client-privacy boundary.
 *
 * These exist because the first implementation filtered comments on the review
 * page but not in the API the player polls, so a client reviewer received
 * internal notes within seconds of opening the page.
 */

const clientOnly = {
  capabilities: capabilitiesForProjectRole("client_reviewer"),
  isClientReviewerOnly: true,
};

const creator = {
  capabilities: capabilitiesForProjectRole("content_creator"),
  isClientReviewerOnly: false,
};

const reviewer = {
  capabilities: capabilitiesForProjectRole("internal_reviewer"),
  isClientReviewerOnly: false,
};

const admin = {
  capabilities: capabilitiesForProjectRole("project_admin"),
  isClientReviewerOnly: false,
};

describe("readableAudiences", () => {
  it("never includes internal for a client-only member", () => {
    expect(readableAudiences(clientOnly)).toEqual(["client", "public"]);
    expect(readableAudiences(clientOnly)).not.toContain("internal");
  });

  it("gives internal roles the whole conversation", () => {
    for (const context of [creator, reviewer, admin]) {
      expect(readableAudiences(context)).toEqual(["internal", "client", "public"]);
    }
  });
});

describe("resolveWriteAudience", () => {
  it("forces a client-only member onto the client thread", () => {
    expect(resolveWriteAudience(clientOnly, "client")).toBe("client");
    // Even when the request body asks for internal, which is the attack.
    expect(resolveWriteAudience(clientOnly, "internal")).toBe("client");
    expect(resolveWriteAudience(clientOnly, "public")).toBe("client");
    expect(resolveWriteAudience(clientOnly, undefined)).toBe("client");
  });

  it("defaults an internal user to the internal thread", () => {
    expect(resolveWriteAudience(creator, undefined)).toBe("internal");
    expect(resolveWriteAudience(reviewer, "internal")).toBe("internal");
  });

  it("lets an internal user publish publicly", () => {
    expect(resolveWriteAudience(creator, "public")).toBe("public");
  });

  it("stops a creator posting into the client thread", () => {
    // Writing as if from the client side would misrepresent who said what.
    expect(() => resolveWriteAudience(creator, "client")).toThrow(AppError);
    expect(() => resolveWriteAudience(reviewer, "client")).toThrow(AppError);
  });

  it("rejects someone with no comment capability at all", () => {
    const viewer = {
      capabilities: capabilitiesForProjectRole("viewer"),
      isClientReviewerOnly: false,
    };
    expect(() => resolveWriteAudience(viewer, "internal")).toThrow(AppError);
  });
});

describe("isClientResponse", () => {
  it("counts a client reviewer commenting on the client thread", () => {
    expect(isClientResponse(clientOnly, "client")).toBe(true);
  });

  it("does not count an internal comment", () => {
    expect(isClientResponse(reviewer, "internal")).toBe(false);
    expect(isClientResponse(creator, "internal")).toBe(false);
  });

  it("does not count a public comment from an internal user", () => {
    // A guest comment through a share link must never stop the clock either.
    expect(isClientResponse(creator, "public")).toBe(false);
    expect(isClientResponse(admin, "public")).toBe(false);
  });

  it("does not count an admin posting to the client thread", () => {
    // Only the client themself responding pauses their own deadline.
    expect(isClientResponse(admin, "client")).toBe(false);
  });
});
