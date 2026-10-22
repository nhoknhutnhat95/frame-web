import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { workflowCapabilitiesFor } from "@/server/workflow/capabilities";
import { capabilitiesForProjectRole } from "@/server/permissions/role-definitions";
import type { VideoContext } from "@/server/permissions/permission-service";
import type { AssetVersionDocument } from "@/server/db/collections";

/**
 * What counts as the version in front of a viewer.
 *
 * A client is shown the newest version that reached them, which is not the
 * newest while the team revises it (D148). Judging "old" against the video's
 * own pointer made the version they asked changes on read as an old one, and
 * took their comment box away with it.
 */

const v1 = { _id: new ObjectId(), workflowStatus: "superseded" } as AssetVersionDocument;
const v2 = {
  _id: new ObjectId(),
  workflowStatus: "pending_internal_review",
} as AssetVersionDocument;
const v0 = { _id: new ObjectId(), workflowStatus: "superseded" } as AssetVersionDocument;

function clientContext(): VideoContext {
  return {
    user: { id: "client", name: "Khách", username: "khach", image: null },
    projectRoles: ["client_reviewer"],
    capabilities: capabilitiesForProjectRole("client_reviewer"),
    isClientReviewerOnly: true,
    isProjectAdmin: false,
    // The newest version is v2, still with the team.
    video: { currentAssetId: v2._id, clientReviewerIds: [], internalReviewerIds: [] },
  } as unknown as VideoContext;
}

describe("the version in front of a viewer", () => {
  it("is the client's own while the team revises it, comment box and all", () => {
    const capabilities = workflowCapabilitiesFor(clientContext(), v1, v1);

    expect(capabilities.isViewingOldVersion).toBe(false);
    expect(capabilities.canComment).toBe(true);
  });

  it("is still an old one when they open an earlier version than that", () => {
    expect(workflowCapabilitiesFor(clientContext(), v0, v1).isViewingOldVersion).toBe(true);
  });

  it("is the newest one for the team, as before", () => {
    const team = {
      ...clientContext(),
      projectRoles: ["internal_reviewer"],
      capabilities: capabilitiesForProjectRole("internal_reviewer"),
      isClientReviewerOnly: false,
    } as unknown as VideoContext;

    expect(workflowCapabilitiesFor(team, v2, v2).isViewingOldVersion).toBe(false);
    expect(workflowCapabilitiesFor(team, v1, v2).isViewingOldVersion).toBe(true);
  });
});
