import { describe, expect, it } from "vitest";
import { clientDecisionSchema, internalDecisionSchema } from "@/schemas/workflow";

/**
 * A change request has to say what to change.
 *
 * The note an internal reviewer leaves is the instruction the creator works
 * from — it is the whole content of "request changes". The dialog has always
 * insisted on it, but the dialog is not the boundary: anything reaching the
 * route directly has to be held to the same rule.
 */

const request = { decision: "request_changes" as const, expectedRevision: 0 };
const approve = { decision: "approve" as const, expectedRevision: 0 };

describe("a change request needs a reason", () => {
  it("refuses an internal change request with no note", () => {
    expect(internalDecisionSchema.safeParse(request).success).toBe(false);
    expect(internalDecisionSchema.safeParse({ ...request, note: "   " }).success).toBe(false);
  });

  it("refuses a client change request with no note", () => {
    expect(clientDecisionSchema.safeParse(request).success).toBe(false);
    expect(clientDecisionSchema.safeParse({ ...request, note: "   " }).success).toBe(false);
  });

  it("accepts one that explains itself", () => {
    for (const schema of [internalDecisionSchema, clientDecisionSchema]) {
      expect(schema.safeParse({ ...request, note: "Trim the opening two seconds" }).success).toBe(
        true,
      );
    }
  });

  it("leaves an approval free to say nothing", () => {
    // Approving without comment is a complete act; sending work back is not.
    for (const schema of [internalDecisionSchema, clientDecisionSchema]) {
      expect(schema.safeParse(approve).success).toBe(true);
    }
  });
});
