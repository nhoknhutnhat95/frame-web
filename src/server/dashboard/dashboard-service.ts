import "server-only";
import { ObjectId } from "mongodb";
import {
  assetsCollection,
  projectMembersCollection,
  projectsCollection,
  reviewDecisionsCollection,
  reviewRequestsCollection,
  videosCollection,
  type VideoVersionWorkflowStatus,
} from "@/server/db/collections";
import { idToString } from "@/server/db/serialize";
import { isWorkspaceAdminRole } from "@/server/permissions/role-definitions";
import type { WorkspaceContext } from "@/server/permissions/permission-service";

/**
 * Dashboard aggregation.
 *
 * Everything here is scoped before it is counted: a client reviewer's numbers
 * are computed from the client-visible statuses only, so a count can never
 * disclose the existence of a draft they may not open. Aggregations run once
 * per card group rather than once per row.
 */

export interface DashboardVideoSummary {
  videoId: string;
  projectId: string;
  projectName: string;
  title: string;
  versionId: string;
  versionNumber: number;
  workflowStatus: VideoVersionWorkflowStatus;
  posterUrl: string | null;
  updatedAt: string;
  /** Present when the version is waiting on a client review. */
  dueAt: string | null;
  requestType: "standard" | "urgent" | null;
  isOverdue: boolean;
}

export interface MyWorkDashboard {
  draftsToSubmit: DashboardVideoSummary[];
  internalReview: DashboardVideoSummary[];
  clientReview: DashboardVideoSummary[];
  clientReviewDueSoon: DashboardVideoSummary[];
  clientResponded: DashboardVideoSummary[];
  changesRequested: DashboardVideoSummary[];
  recentlyApproved: DashboardVideoSummary[];
  autoApproved: DashboardVideoSummary[];
}

export interface AdminOverview {
  projects: { active: number; onHold: number; completed: number; archived: number };
  videosByStatus: Record<string, number>;
  stuckInInternalReview: number;
  stuckInClientReview: number;
  clientReviewPending: { standard: number; urgent: number };
  clientReviewDueSoon: number;
  clientReviewOverdue: number;
  changesRequested: number;
  autoApprovedLast7Days: number;
  autoApprovedLast30Days: number;
  approvedLast7Days: number;
  approvedLast30Days: number;
}

const CARD_LIMIT = 12;
const DUE_SOON_MS = 6 * 60 * 60 * 1000;
const STUCK_MS = 3 * 24 * 60 * 60 * 1000;

interface Scope {
  projectIds: ObjectId[] | "all";
  clientOnlyProjectIds: Set<string>;
}

/** Projects the user can open, and which of them treat them as a client. */
async function resolveScope(context: WorkspaceContext): Promise<Scope> {
  if (isWorkspaceAdminRole(context.workspaceRole)) {
    return { projectIds: "all", clientOnlyProjectIds: new Set() };
  }

  const members = await projectMembersCollection();
  const memberships = await members
    .find(
      { workspaceId: context.workspace._id, userId: context.user.id, status: "active" },
      { projection: { projectId: 1, roles: 1 } },
    )
    .toArray();

  const clientOnly = new Set(
    memberships
      .filter((m) => m.roles.length > 0 && m.roles.every((role) => role === "client_reviewer"))
      .map((m) => m.projectId.toHexString()),
  );

  return { projectIds: memberships.map((m) => m.projectId), clientOnlyProjectIds: clientOnly };
}

interface QueryOptions {
  statuses: VideoVersionWorkflowStatus[];
  /** Restricts to videos naming the user as a reviewer of this kind. */
  assignedAs?: "internal" | "client";
  userId?: string;
  uploadedBy?: string;
  limit?: number;
}

/**
 * Loads video summaries for one dashboard card.
 *
 * Starts from versions (which hold the workflow status), then joins the parent
 * video and project, so the status filter uses the indexed field.
 */
async function queryVideos(
  workspaceId: ObjectId,
  scope: Scope,
  options: QueryOptions,
): Promise<DashboardVideoSummary[]> {
  if (scope.projectIds !== "all" && scope.projectIds.length === 0) return [];

  const assets = await assetsCollection();
  const videos = await videosCollection();
  const projects = await projectsCollection();
  const requests = await reviewRequestsCollection();

  const match: Record<string, unknown> = {
    workspaceId,
    workflowStatus: { $in: options.statuses },
    status: { $ne: "deleted" },
  };
  if (scope.projectIds !== "all") match.projectId = { $in: scope.projectIds };
  if (options.uploadedBy) match.uploadedBy = options.uploadedBy;

  const versions = await assets
    .find(match)
    .sort({ updatedAt: -1 })
    .limit((options.limit ?? CARD_LIMIT) * 4)
    .toArray();

  if (versions.length === 0) return [];

  const videoIds = [
    ...new Set(
      versions
        .map((version) => (version as { videoId?: ObjectId }).videoId)
        .filter((id): id is ObjectId => id != null)
        .map((id) => id.toHexString()),
    ),
  ].map((id) => ObjectId.createFromHexString(id));

  const videoDocs = await videos
    .find({ _id: { $in: videoIds }, lifecycleStatus: "active" })
    .toArray();
  const videoById = new Map(videoDocs.map((video) => [video._id.toHexString(), video]));

  const projectDocs = await projects
    .find({ _id: { $in: [...new Set(videoDocs.map((v) => v.projectId))] } })
    .toArray();
  const projectById = new Map(projectDocs.map((project) => [project._id.toHexString(), project]));

  const activeRequests = await requests
    .find({
      assetId: { $in: versions.map((v) => v._id) },
      status: { $in: ["pending", "responded"] },
    })
    .toArray();
  const requestByAsset = new Map(activeRequests.map((r) => [r.assetId.toHexString(), r]));

  const now = Date.now();
  const summaries: DashboardVideoSummary[] = [];

  for (const version of versions) {
    const videoId = (version as { videoId?: ObjectId }).videoId;
    if (!videoId) continue;

    const video = videoById.get(videoId.toHexString());
    if (!video) continue;

    // Only the current version of a video appears on a dashboard card.
    if (!video.currentAssetId?.equals(version._id)) continue;

    if (options.assignedAs && options.userId) {
      const list =
        options.assignedAs === "internal" ? video.internalReviewerIds : video.clientReviewerIds;
      if (!list.includes(options.userId)) continue;
    }

    const project = projectById.get(video.projectId.toHexString());
    const request = requestByAsset.get(version._id.toHexString());
    const versioned = version as {
      versionNumber?: number;
      workflowStatus?: VideoVersionWorkflowStatus;
    };

    summaries.push({
      videoId: idToString(video._id),
      projectId: idToString(video.projectId),
      projectName: project?.name ?? "Unknown project",
      title: video.title,
      versionId: idToString(version._id),
      versionNumber: versioned.versionNumber ?? 1,
      workflowStatus: versioned.workflowStatus ?? "draft",
      posterUrl: version.posterKey ? `/api/assets/${idToString(version._id)}/poster` : null,
      updatedAt: version.updatedAt.toISOString(),
      dueAt: request?.dueAt.toISOString() ?? null,
      requestType: request?.requestType ?? null,
      isOverdue: request ? request.status === "pending" && request.dueAt.getTime() <= now : false,
    });

    if (summaries.length >= (options.limit ?? CARD_LIMIT)) break;
  }

  return summaries;
}

export async function getMyWorkDashboard(context: WorkspaceContext): Promise<MyWorkDashboard> {
  const scope = await resolveScope(context);
  const workspaceId = context.workspace._id;
  const userId = context.user.id;

  // A client-only member never sees drafts or internal review, so those queries
  // are skipped entirely rather than filtered afterwards.
  const seesInternal = scope.projectIds === "all" || scope.clientOnlyProjectIds.size === 0;

  const internalScope: Scope = {
    projectIds:
      scope.projectIds === "all"
        ? "all"
        : scope.projectIds.filter((id) => !scope.clientOnlyProjectIds.has(id.toHexString())),
    clientOnlyProjectIds: new Set(),
  };

  const [
    draftsToSubmit,
    internalReview,
    clientReview,
    clientResponded,
    changesRequested,
    recentlyApproved,
    autoApproved,
  ] = await Promise.all([
    seesInternal
      ? queryVideos(workspaceId, internalScope, {
          statuses: ["draft", "internal_changes_requested"],
          uploadedBy: userId,
        })
      : Promise.resolve([]),
    seesInternal
      ? queryVideos(workspaceId, internalScope, {
          statuses: ["pending_internal_review"],
          assignedAs: "internal",
          userId,
        })
      : Promise.resolve([]),
    queryVideos(workspaceId, scope, {
      statuses: ["pending_client_review"],
      assignedAs: "client",
      userId,
    }),
    queryVideos(workspaceId, scope, {
      statuses: ["pending_client_review"],
      assignedAs: "client",
      userId,
    }),
    seesInternal
      ? queryVideos(workspaceId, internalScope, {
          statuses: ["internal_changes_requested", "client_changes_requested"],
          uploadedBy: userId,
        })
      : Promise.resolve([]),
    queryVideos(workspaceId, scope, { statuses: ["approved"] }),
    queryVideos(workspaceId, scope, { statuses: ["approved"] }),
  ]);

  const now = Date.now();

  return {
    draftsToSubmit,
    internalReview,
    clientReview: clientReview.filter((entry) => entry.dueAt != null),
    clientReviewDueSoon: clientReview
      .filter(
        (entry) => entry.dueAt != null && new Date(entry.dueAt).getTime() - now <= DUE_SOON_MS,
      )
      .sort((a, b) => new Date(a.dueAt!).getTime() - new Date(b.dueAt!).getTime()),
    // "Responded" means the client engaged, so auto-approval already stopped.
    clientResponded: clientResponded.filter((entry) => entry.dueAt != null && !entry.isOverdue),
    changesRequested,
    recentlyApproved,
    autoApproved,
  };
}

export async function getAdminOverview(context: WorkspaceContext): Promise<AdminOverview> {
  const workspaceId = context.workspace._id;
  const projects = await projectsCollection();
  const assets = await assetsCollection();
  const requests = await reviewRequestsCollection();
  const decisions = await reviewDecisionsCollection();

  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const dueSoon = new Date(now.getTime() + DUE_SOON_MS);
  const stuckBefore = new Date(now.getTime() - STUCK_MS);

  const [projectCounts, statusCounts, pendingByType, decisionCounts] = await Promise.all([
    projects
      .aggregate<{ _id: string; count: number }>([
        { $match: { workspaceId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ])
      .toArray(),
    assets
      .aggregate<{ _id: string; count: number }>([
        { $match: { workspaceId, workflowStatus: { $exists: true }, status: { $ne: "deleted" } } },
        { $group: { _id: "$workflowStatus", count: { $sum: 1 } } },
      ])
      .toArray(),
    requests
      .aggregate<{ _id: string; count: number }>([
        { $match: { workspaceId, status: "pending" } },
        { $group: { _id: "$requestType", count: { $sum: 1 } } },
      ])
      .toArray(),
    decisions
      .aggregate<{ _id: { decision: string; window: string }; count: number }>([
        { $match: { workspaceId, stage: "client", createdAt: { $gte: thirtyDaysAgo } } },
        {
          $group: {
            _id: {
              decision: "$decision",
              window: { $cond: [{ $gte: ["$createdAt", sevenDaysAgo] }, "7d", "30d"] },
            },
            count: { $sum: 1 },
          },
        },
      ])
      .toArray(),
  ]);

  const [stuckInternal, stuckClient, dueSoonCount, overdueCount, changesCount] = await Promise.all([
    assets.countDocuments({
      workspaceId,
      workflowStatus: "pending_internal_review",
      updatedAt: { $lte: stuckBefore },
    }),
    requests.countDocuments({ workspaceId, status: "pending", dueAt: { $lte: stuckBefore } }),
    requests.countDocuments({
      workspaceId,
      status: "pending",
      dueAt: { $gt: now, $lte: dueSoon },
    }),
    requests.countDocuments({ workspaceId, status: "pending", dueAt: { $lte: now } }),
    assets.countDocuments({
      workspaceId,
      workflowStatus: { $in: ["internal_changes_requested", "client_changes_requested"] },
    }),
  ]);

  const byProjectStatus = Object.fromEntries(projectCounts.map((e) => [e._id, e.count]));
  const byWorkflow = Object.fromEntries(statusCounts.map((e) => [e._id, e.count]));
  const byRequestType = Object.fromEntries(pendingByType.map((e) => [e._id, e.count]));

  const sumDecisions = (decision: string, windows: string[]) =>
    decisionCounts
      .filter((entry) => entry._id.decision === decision && windows.includes(entry._id.window))
      .reduce((total, entry) => total + entry.count, 0);

  return {
    projects: {
      active: byProjectStatus.active ?? 0,
      onHold: byProjectStatus.on_hold ?? 0,
      completed: byProjectStatus.completed ?? 0,
      archived: byProjectStatus.archived ?? 0,
    },
    videosByStatus: byWorkflow,
    stuckInInternalReview: stuckInternal,
    stuckInClientReview: stuckClient,
    clientReviewPending: {
      standard: byRequestType.standard ?? 0,
      urgent: byRequestType.urgent ?? 0,
    },
    clientReviewDueSoon: dueSoonCount,
    clientReviewOverdue: overdueCount,
    changesRequested: changesCount,
    autoApprovedLast7Days: sumDecisions("auto_approved", ["7d"]),
    autoApprovedLast30Days: sumDecisions("auto_approved", ["7d", "30d"]),
    approvedLast7Days: sumDecisions("approved", ["7d"]),
    approvedLast30Days: sumDecisions("approved", ["7d", "30d"]),
  };
}
