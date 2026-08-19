import "server-only";
import { ObjectId } from "mongodb";
import { logger } from "@/lib/logger";
import {
  assetsCollection,
  commentsCollection,
  projectMembersCollection,
  projectsCollection,
  videosCollection,
  workspaceMembersCollection,
  type AssetDocument,
  type ProjectRole,
  type VideoDocument,
  type WorkspaceRole,
} from "@/server/db/collections";
import { createIndexes } from "@/server/db/indexes";

/**
 * MVP to Phase 2 migration.
 *
 * Idempotent by construction: every step is a no-op once applied, so a partial
 * run can simply be re-run. Media files are never read, moved or rewritten —
 * only database rows gain the fields Phase 2 needs.
 *
 * Run with `dryRun: true` first to see the counts without writing.
 */

export interface MigrationReport {
  dryRun: boolean;
  workspaceMembers: { scanned: number; remapped: number; byRole: Record<string, number> };
  projectMembers: { created: number; skipped: number };
  videos: { created: number; assetsLinked: number; alreadyLinked: number };
  comments: {
    scanned: number;
    backfilled: number;
    /** Had no usable MVP visibility flag; resolved from the author instead. */
    withoutVisibility: number;
  };
  projects: { backfilled: number };
  warnings: string[];
}

/** MVP workspace role -> Phase 2 workspace role. */
const LEGACY_WORKSPACE_ROLES = ["owner", "editor", "commenter", "viewer"] as const;

const WORKSPACE_ROLE_MAP: Record<string, WorkspaceRole> = {
  owner: "workspace_owner",
  editor: "workspace_member",
  commenter: "workspace_member",
  viewer: "workspace_member",
};

/**
 * MVP workspace role -> project roles on every existing project.
 *
 * `client_reviewer` is deliberately never assigned here: nothing in the MVP
 * distinguishes a client from a colleague, and silently granting client access
 * would be the wrong default. Owners re-assign it deliberately afterwards.
 */
const PROJECT_ROLE_MAP: Record<string, ProjectRole[]> = {
  owner: [],
  editor: ["project_admin", "content_creator"],
  commenter: ["internal_reviewer"],
  viewer: ["viewer"],
};

function emptyReport(dryRun: boolean): MigrationReport {
  return {
    dryRun,
    workspaceMembers: { scanned: 0, remapped: 0, byRole: {} },
    projectMembers: { created: 0, skipped: 0 },
    videos: { created: 0, assetsLinked: 0, alreadyLinked: 0 },
    comments: { scanned: 0, backfilled: 0, withoutVisibility: 0 },
    projects: { backfilled: 0 },
    warnings: [],
  };
}

export interface MigrationOptions {
  dryRun: boolean;
  /** Progress callback, so the CLI can print as it goes. */
  onProgress?: (message: string) => void;
}

export async function runPhase2Migration(options: MigrationOptions): Promise<MigrationReport> {
  const { dryRun } = options;
  const report = emptyReport(dryRun);
  const say = options.onProgress ?? (() => {});
  const now = new Date();

  const workspaceMembers = await workspaceMembersCollection();
  const projectMembers = await projectMembersCollection();
  const projects = await projectsCollection();
  const assets = await assetsCollection();
  const videos = await videosCollection();
  const comments = await commentsCollection();

  /* --- 1. Workspace roles ------------------------------------------------ */

  say("Mapping workspace roles...");
  const legacyMembers = await workspaceMembers
    .find({ role: { $in: [...LEGACY_WORKSPACE_ROLES] } })
    .toArray();

  report.workspaceMembers.scanned = legacyMembers.length;

  for (const member of legacyMembers) {
    const nextRole = WORKSPACE_ROLE_MAP[member.role];
    if (!nextRole) continue;

    report.workspaceMembers.byRole[member.role] =
      (report.workspaceMembers.byRole[member.role] ?? 0) + 1;
    report.workspaceMembers.remapped += 1;

    if (!dryRun) {
      await workspaceMembers.updateOne(
        { _id: member._id },
        { $set: { role: nextRole, updatedAt: now } },
      );
    }
  }

  // Every workspace must keep at least one owner.
  const workspaceIds = [...new Set(legacyMembers.map((m) => m.workspaceId.toHexString()))];
  for (const workspaceId of workspaceIds) {
    const id = ObjectId.createFromHexString(workspaceId);
    const ownerCount = await workspaceMembers.countDocuments({
      workspaceId: id,
      role: { $in: ["workspace_owner", "owner"] },
    });
    if (ownerCount === 0) {
      report.warnings.push(
        `Workspace ${workspaceId} has no owner after mapping; assign one before going live.`,
      );
    }
  }

  /* --- 2. Project membership --------------------------------------------- */

  say("Creating project membership from workspace roles...");
  const allProjects = await projects.find({}).toArray();

  for (const member of legacyMembers) {
    const roles = PROJECT_ROLE_MAP[member.role] ?? [];
    if (roles.length === 0) continue; // Owners get project access implicitly.

    const workspaceProjects = allProjects.filter((project) =>
      project.workspaceId.equals(member.workspaceId),
    );

    for (const project of workspaceProjects) {
      const existing = await projectMembers.findOne({
        projectId: project._id,
        userId: member.userId,
      });
      if (existing) {
        report.projectMembers.skipped += 1;
        continue;
      }

      report.projectMembers.created += 1;
      if (!dryRun) {
        await projectMembers.insertOne({
          _id: new ObjectId(),
          workspaceId: member.workspaceId,
          projectId: project._id,
          userId: member.userId,
          roles,
          status: "active",
          invitedBy: member.userId,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  }

  /* --- 3. Projects gain their Phase 2 fields ------------------------------ */

  say("Backfilling project fields...");
  const projectsMissingFields = await projects
    .find({ defaultInternalReviewerIds: { $exists: false } })
    .toArray();
  report.projects.backfilled = projectsMissingFields.length;

  if (!dryRun && projectsMissingFields.length > 0) {
    await projects.updateMany(
      { defaultInternalReviewerIds: { $exists: false } },
      {
        $set: {
          clientName: null,
          dueAt: null,
          defaultInternalReviewerIds: [],
          defaultClientReviewerIds: [],
        },
      },
    );
  }

  /* --- 4. Assets become video versions ------------------------------------ */

  say("Creating videos from existing assets...");
  const linkedCount = await assets.countDocuments({ videoId: { $exists: true } });
  report.videos.alreadyLinked = linkedCount;

  const orphanAssets = await assets
    .find({ videoId: { $exists: false }, status: { $ne: "deleted" } })
    .sort({ createdAt: 1 })
    .toArray();

  for (const asset of orphanAssets) {
    const videoId = new ObjectId();

    const video: VideoDocument = {
      _id: videoId,
      workspaceId: asset.workspaceId,
      projectId: asset.projectId,
      // The asset display name is the closest thing the MVP has to a title.
      title: asset.displayName,
      description: "",
      lifecycleStatus: "active",
      tagIds: [],
      internalReviewerIds: [],
      clientReviewerIds: [],
      currentAssetId: asset._id,
      approvedAssetId: null,
      latestVersionNumber: 1,
      createdBy: asset.uploadedBy,
      createdAt: asset.createdAt,
      updatedAt: asset.updatedAt,
      archivedAt: null,
      deletedAt: null,
    };

    report.videos.created += 1;
    report.videos.assetsLinked += 1;

    if (!dryRun) {
      await videos.insertOne(video);
      await assets.updateOne(
        { _id: asset._id },
        {
          $set: versionFieldsForMigratedAsset(videoId, asset),
        },
      );
    }
  }

  /* --- 5. Comment audience ------------------------------------------------ */

  say("Backfilling comment audience...");
  const commentsMissingAudience = await comments.countDocuments({ audience: { $exists: false } });
  report.comments.scanned = commentsMissingAudience;

  if (dryRun) {
    report.comments.backfilled = commentsMissingAudience;
  } else if (commentsMissingAudience > 0) {
    // project -> internal, public -> public. Author, timestamp, annotation and
    // asset reference are untouched.
    const mapped = await Promise.all([
      comments.updateMany(
        { audience: { $exists: false }, visibility: "project" },
        { $set: { audience: "internal" } },
      ),
      comments.updateMany(
        { audience: { $exists: false }, visibility: "public" },
        { $set: { audience: "public" } },
      ),
    ]);

    // Anything still unmapped had no usable visibility flag. A guest could only
    // ever have arrived through a public share link, so that one is not a
    // guess. Everything else becomes internal rather than public: erring the
    // other way would publish a note that was never meant to leave the team.
    const [guests, rest] = await Promise.all([
      comments.updateMany(
        { audience: { $exists: false }, "author.type": "guest" },
        { $set: { audience: "public", visibility: "public" } },
      ),
      comments.updateMany(
        { audience: { $exists: false }, "author.type": { $ne: "guest" } },
        { $set: { audience: "internal", visibility: "project" } },
      ),
    ]);

    report.comments.backfilled =
      mapped[0].modifiedCount + mapped[1].modifiedCount + guests.modifiedCount + rest.modifiedCount;
    report.comments.withoutVisibility = guests.modifiedCount + rest.modifiedCount;
  }

  /* --- 6. Indexes --------------------------------------------------------- */

  if (!dryRun) {
    say("Creating Phase 2 indexes...");
    await createIndexes();
  }

  logger.info({
    action: "migration.phase2",
    resultCode: dryRun ? "dry_run" : "applied",
    videosCreated: report.videos.created,
    projectMembersCreated: report.projectMembers.created,
  });

  return report;
}

/**
 * Version fields for a migrated MVP asset.
 *
 * Everything starts as `draft`: the MVP had no notion of approval, so claiming
 * anything was reviewed would be a lie in the audit trail.
 */
function versionFieldsForMigratedAsset(videoId: ObjectId, asset: AssetDocument) {
  return {
    videoId,
    versionNumber: 1,
    basedOnAssetId: null,
    changeSummary: "Migrated from the original upload",
    workflowStatus: "draft" as const,
    workflowRevision: 0,
    internalSubmittedAt: null,
    internalApprovedAt: null,
    internalApprovedBy: null,
    clientSubmittedAt: null,
    clientApprovedAt: null,
    clientApprovedBy: null,
    activeClientReviewRequestId: null,
    requestedClientReviewType: null,
    updatedAt: asset.updatedAt,
  };
}

/**
 * Post-migration consistency check: every live asset should belong to a video,
 * and version numbers should be unique within each video.
 */
export interface ReconcileReport {
  assetsWithoutVideo: string[];
  videosWithoutCurrentAsset: string[];
  duplicateVersionNumbers: Array<{ videoId: string; versionNumber: number; count: number }>;
  commentsWithoutAudience: number;
}

export async function reconcilePhase2(): Promise<ReconcileReport> {
  const assets = await assetsCollection();
  const videos = await videosCollection();
  const comments = await commentsCollection();

  const orphans = await assets
    .find({ videoId: { $exists: false }, status: { $ne: "deleted" } }, { projection: { _id: 1 } })
    .limit(200)
    .toArray();

  const emptyVideos = await videos
    .find({ currentAssetId: null, lifecycleStatus: "active" }, { projection: { _id: 1 } })
    .limit(200)
    .toArray();

  const duplicates = await assets
    .aggregate<{ _id: { videoId: ObjectId; versionNumber: number }; count: number }>([
      { $match: { videoId: { $exists: true } } },
      {
        $group: {
          _id: { videoId: "$videoId", versionNumber: "$versionNumber" },
          count: { $sum: 1 },
        },
      },
      { $match: { count: { $gt: 1 } } },
      { $limit: 200 },
    ])
    .toArray();

  return {
    assetsWithoutVideo: orphans.map((asset) => asset._id.toHexString()),
    videosWithoutCurrentAsset: emptyVideos.map((video) => video._id.toHexString()),
    duplicateVersionNumbers: duplicates.map((entry) => ({
      videoId: entry._id.videoId.toHexString(),
      versionNumber: entry._id.versionNumber,
      count: entry.count,
    })),
    commentsWithoutAudience: await comments.countDocuments({ audience: { $exists: false } }),
  };
}
