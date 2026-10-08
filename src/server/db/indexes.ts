import "server-only";
import type { Collection, CreateIndexesOptions, Db, Document, IndexSpecification } from "mongodb";
import { COLLECTION_NAMES, PHASE2_COLLECTION_NAMES } from "@/server/db/collections";
import { NAME_COLLATION } from "@/server/db/collation";
import { getDb } from "@/server/db/mongodb";
import { giveAccountsLoginNames, type LoginNamesReport } from "@/server/migrations/login-names";
import { mergeDuplicatePreferences } from "@/server/migrations/merge-notification-preferences";

/** Mongo's way of saying an index of this name already exists, defined differently. */
const CONFLICTING_DEFINITION = new Set([85, 86]);

function isConflict(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    CONFLICTING_DEFINITION.has(Number((error as { code: unknown }).code))
  );
}

/**
 * An index that may already exist under an older definition.
 *
 * `createIndex` is idempotent until the definition changes, and then it refuses
 * rather than migrating. That refusal is worst in exactly the case that matters
 * here: an index whose collation is out of date still exists, so nothing looks
 * broken, while the query it was built for quietly stops using it and sorts in
 * memory instead. So a conflict is a drop and a rebuild, not an error.
 */
async function replaceIndex(
  collection: Collection<Document>,
  keys: IndexSpecification,
  options: CreateIndexesOptions & { name: string },
): Promise<string> {
  try {
    return await collection.createIndex(keys, options);
  } catch (error) {
    if (!isConflict(error)) throw error;
    await collection.dropIndex(options.name);
    return await collection.createIndex(keys, options);
  }
}

/**
 * An index this file used to define and no longer does.
 *
 * Left behind it is not harmless: it is still maintained on every write, and
 * still offered to the planner, which is how a replaced index goes on being
 * chosen over the one meant to replace it.
 */
async function retireIndex(collection: Collection<Document>, name: string): Promise<void> {
  await collection.dropIndex(name).catch(() => undefined);
}

/**
 * Index definitions, applied by `pnpm db:indexes` and by the seed script.
 * `createIndex` is idempotent, so running this repeatedly is safe.
 */
export async function createIndexes(
  database?: Db,
  options: {
    /** Told which accounts were named by this run, so a script can say so. */
    onLoginNames?: (report: LoginNamesReport) => void;
  } = {},
): Promise<string[]> {
  const db = database ?? (await getDb());
  const created: string[] = [];

  const record = async (name: string, run: () => Promise<string>) => {
    await run();
    created.push(name);
  };

  const projects = db.collection(COLLECTION_NAMES.projects);
  // No listing index, deliberately, and measured rather than assumed. The
  // project list is bounded by an explicit `_id: { $in: … }` of what the viewer
  // may open, which is selective enough that the planner picks `_id_` and sorts
  // on top whatever else is offered — candidates keyed on status, updatedAt and
  // name were all ignored. The sort is over the projects one person can see.
  //
  // What was here was keyed on `workspaceId`, a field `drop-workspaces` removes
  // and nothing has queried since, so it never answered this query at all.
  await retireIndex(projects, "workspaceId_1_status_1_updatedAt_-1");
  await record("projects.text", () =>
    projects.createIndex(
      { name: "text", description: "text" },
      { name: "projects_text", weights: { name: 10, description: 3 } },
    ),
  );

  const assets = db.collection(COLLECTION_NAMES.assets);
  await record("assets.byProject", () =>
    assets.createIndex({ projectId: 1, status: 1, updatedAt: -1 }),
  );
  await retireIndex(assets, "workspaceId_1_updatedAt_-1");
  await record("assets.text", () =>
    assets.createIndex(
      { displayName: "text", originalName: "text" },
      { name: "assets_text", weights: { displayName: 10, originalName: 5 } },
    ),
  );

  const uploads = db.collection(COLLECTION_NAMES.uploadSessions);
  // TTL cleanup: Mongo removes abandoned sessions once they pass expiresAt.
  await record("upload_sessions.ttl", () =>
    uploads.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  );
  await record("upload_sessions.byAsset", () => uploads.createIndex({ assetId: 1 }));
  await record("upload_sessions.byUser", () =>
    uploads.createIndex({ userId: 1, status: 1, updatedAt: -1 }),
  );

  const comments = db.collection(COLLECTION_NAMES.comments);
  await record("comments.timeline", () =>
    comments.createIndex({ assetId: 1, timeMs: 1, createdAt: 1 }),
  );
  await record("comments.byStatus", () =>
    comments.createIndex({ assetId: 1, status: 1, updatedAt: -1 }),
  );
  await record("comments.byAuthor", () =>
    comments.createIndex({ "author.userId": 1, updatedAt: -1 }),
  );

  const shareLinks = db.collection(COLLECTION_NAMES.shareLinks);
  await record("share_links.tokenHash", () =>
    shareLinks.createIndex({ tokenHash: 1 }, { unique: true }),
  );
  await record("share_links.byAsset", () =>
    shareLinks.createIndex({ assetId: 1, revokedAt: 1, updatedAt: -1 }),
  );

  /* --- Phase 2 ---------------------------------------------------------- */

  const projectMembers = db.collection(PHASE2_COLLECTION_NAMES.projectMembers);
  await record("project_members.unique", () =>
    projectMembers.createIndex({ projectId: 1, userId: 1 }, { unique: true }),
  );
  await record("project_members.byUser", () =>
    projectMembers.createIndex({ userId: 1, status: 1, updatedAt: -1 }),
  );
  await record("project_members.byRole", () =>
    projectMembers.createIndex({ projectId: 1, roles: 1 }),
  );

  // An account is known by its login name, and so is who an invitation is for.
  // Accounts and invitations from before that are given one first: the unique
  // index cannot be built over accounts that share a name, and an account with
  // none is one nobody can invite. Better Auth checks a new name against the
  // collection before it writes, which two sign-ups at once can both pass; the
  // index is what makes the second of them fail.
  //
  // Partial, because a row with no name at all is not a duplicate of another:
  // fixtures write such rows, and the migration has just removed every real one.
  await record("login_names.migrate", async () => {
    const report = await giveAccountsLoginNames(db);
    options.onLoginNames?.(report);
    return String(report.named.length);
  });
  const accounts = db.collection(COLLECTION_NAMES.authUsers);
  await record("user.username", () =>
    replaceIndex(
      accounts,
      { username: 1 },
      {
        name: "user_username",
        unique: true,
        partialFilterExpression: { username: { $type: "string" } },
      },
    ),
  );

  const invitations = db.collection(PHASE2_COLLECTION_NAMES.projectInvitations);
  await record("project_invitations.tokenHash", () =>
    invitations.createIndex({ tokenHash: 1 }, { unique: true }),
  );
  await record("project_invitations.byProject", () =>
    invitations.createIndex({ projectId: 1, createdAt: -1 }),
  );
  // Keyed on the address an invitation used to be made out to, a field the
  // migration above has just removed from every row.
  await retireIndex(invitations, "emailNormalized_1_projectId_1");
  await record("project_invitations.byUsername", () =>
    invitations.createIndex({ username: 1, projectId: 1 }),
  );

  const videos = db.collection(PHASE2_COLLECTION_NAMES.videos);
  // Every listing index here ends in `_id`, for the reason the two below it
  // do: `sortSpec` appends it so that rows sharing a sort value still have one
  // order, and an index stopping a key short is picked for the scan and then
  // sorted on top of. That sort does not show up as a missing index — it shows
  // up as an index that is being used and is not helping.
  await retireIndex(videos, "projectId_1_lifecycleStatus_1_updatedAt_-1");
  await record("videos.listing", () =>
    replaceIndex(
      videos,
      { projectId: 1, lifecycleStatus: 1, updatedAt: -1, _id: -1 },
      { name: "videos_listing" },
    ),
  );
  // The same two listings keyed by name, because that is the order a board
  // opens in now. Without these the most-loaded query in the product sorts in
  // memory on every visit, while five indexes sit there answering the order
  // hardly anybody asks for.
  //
  // Collated, and named for it. A collated index only answers a query asking
  // for the same collation, so these two and the listing that reads them have
  // to agree — and the uncollated pair they replace would otherwise sit there
  // being offered to the planner for a query that can no longer use them.
  //
  // `_id` on the end because `sortSpec` puts it there: the sort is always
  // `{ title, _id }`, so that a name shared by two cards still has one order.
  // An index stopping at `title` is chosen and then sorted on top of, which is
  // what these were doing before — the scan was indexed and the order was not.
  await retireIndex(videos, "projectId_1_lifecycleStatus_1_title_1");
  await retireIndex(videos, "projectId_1_folderId_1_lifecycleStatus_1_title_1");
  await record("videos.listingByName", () =>
    replaceIndex(
      videos,
      { projectId: 1, lifecycleStatus: 1, title: 1, _id: 1 },
      { name: "videos_listing_by_name", collation: NAME_COLLATION },
    ),
  );
  await record("videos.byFolderName", () =>
    replaceIndex(
      videos,
      { projectId: 1, folderId: 1, lifecycleStatus: 1, title: 1, _id: 1 },
      { name: "videos_by_folder_name", collation: NAME_COLLATION },
    ),
  );
  await retireIndex(videos, "projectId_1_tagIds_1_updatedAt_-1");
  await record("videos.byTag", () =>
    replaceIndex(
      videos,
      { projectId: 1, tagIds: 1, updatedAt: -1, _id: -1 },
      { name: "videos_by_tag" },
    ),
  );
  await retireIndex(videos, "projectId_1_internalReviewerIds_1_updatedAt_-1");
  await record("videos.byInternalReviewer", () =>
    replaceIndex(
      videos,
      { projectId: 1, internalReviewerIds: 1, updatedAt: -1, _id: -1 },
      { name: "videos_by_internal_reviewer" },
    ),
  );
  await retireIndex(videos, "projectId_1_clientReviewerIds_1_updatedAt_-1");
  await record("videos.byClientReviewer", () =>
    replaceIndex(
      videos,
      { projectId: 1, clientReviewerIds: 1, updatedAt: -1, _id: -1 },
      { name: "videos_by_client_reviewer" },
    ),
  );
  await retireIndex(videos, "projectId_1_folderId_1_lifecycleStatus_1_updatedAt_-1");
  await record("videos.byFolder", () =>
    replaceIndex(
      videos,
      { projectId: 1, folderId: 1, lifecycleStatus: 1, updatedAt: -1, _id: -1 },
      { name: "videos_by_folder" },
    ),
  );
  await record("videos.text", () =>
    videos.createIndex(
      { title: "text", description: "text" },
      { name: "videos_text", weights: { title: 10, description: 3 } },
    ),
  );

  const folders = db.collection(PHASE2_COLLECTION_NAMES.folders);
  // The listing for one level of one project, sorted by name — in the app's
  // collation, which is what the listing now asks for.
  await record("folders.byParent", () =>
    replaceIndex(
      folders,
      { projectId: 1, parentFolderId: 1, name: 1 },
      { name: "folders_by_parent", collation: NAME_COLLATION },
    ),
  );
  // "Everything under this folder", which a move and a delete both need.
  await record("folders.byAncestor", () => folders.createIndex({ projectId: 1, ancestorIds: 1 }));
  // Two folders may not share a name beside each other, which is what keeps a
  // path readable. Strength 2 makes that case-insensitive.
  //
  // Same key as the listing index above, deliberately, and a separate index: it
  // is unique, which the listing index must not be, and the two need not agree
  // about collation. Both are named explicitly because the auto-generated names
  // would collide.
  const ratings = db.collection(PHASE2_COLLECTION_NAMES.ratings);

  // One score per person per video. The unique index is what makes rating
  // idempotent: setting it again updates the row instead of adding a second
  // opinion from the same person and skewing the average.
  await record("ratings.uniqueByUser", () =>
    ratings.createIndex({ videoId: 1, userId: 1 }, { name: "ratings_unique_user", unique: true }),
  );
  // The average for a page of videos is one query over this.
  await record("ratings.byVideo", () => ratings.createIndex({ videoId: 1 }));

  await record("folders.uniqueName", () =>
    folders.createIndex(
      { projectId: 1, parentFolderId: 1, name: 1 },
      { name: "folders_unique_name", unique: true, collation: { locale: "en", strength: 2 } },
    ),
  );

  // Assets double as video versions from Phase 2 onwards. The unique index is
  // partial so pre-migration assets, which have no videoId, do not collide.
  //
  // Unique per *kind*, because each kind is its own line of versions: a card's
  // script and the cut made from it are both v1. Keyed on the pair alone, the
  // two collided, and the collision surfaced as an upload that reported
  // success and then quietly failed to attach itself to anything.
  await record("assets.dropOldVersionUnique", async () => {
    try {
      await assets.dropIndex("videoId_1_versionNumber_1");
      return "dropped";
    } catch (error) {
      // Absent on a fresh database, which is not a problem.
      if (!String((error as Error).message).includes("index not found")) throw error;
      return "absent";
    }
  });
  await record("assets.versionUnique", () =>
    assets.createIndex(
      { videoId: 1, kind: 1, versionNumber: 1 },
      { unique: true, partialFilterExpression: { videoId: { $exists: true } } },
    ),
  );
  await record("assets.byWorkflow", () =>
    assets.createIndex({ projectId: 1, workflowStatus: 1, updatedAt: -1 }),
  );
  await record("assets.byVideo", () => assets.createIndex({ videoId: 1, createdAt: -1 }));
  // What the deadline worker sweeps for, every pass, across every project — so
  // it names no project and `assets.byWorkflow` above cannot serve it. Partial,
  // because the one status it asks about is a small slice of the collection,
  // and keyed on the date so the range and the oldest-first sort come from the
  // same index.
  await record("assets.byInternalDeadline", () =>
    assets.createIndex(
      { internalSubmittedAt: 1 },
      { partialFilterExpression: { workflowStatus: "pending_internal_review" } },
    ),
  );

  const reviewRequests = db.collection(PHASE2_COLLECTION_NAMES.reviewRequests);
  await record("review_requests.unique", () =>
    reviewRequests.createIndex({ assetId: 1, requestNumber: 1 }, { unique: true }),
  );
  // The worker scans on this one; keep it first in the compound.
  await record("review_requests.due", () => reviewRequests.createIndex({ status: 1, dueAt: 1 }));
  await record("review_requests.queue", () =>
    reviewRequests.createIndex({ projectId: 1, status: 1, dueAt: 1 }),
  );
  await record("review_requests.history", () =>
    reviewRequests.createIndex({ videoId: 1, createdAt: -1 }),
  );

  const decisions = db.collection(PHASE2_COLLECTION_NAMES.reviewDecisions);
  await record("review_decisions.idempotency", () =>
    decisions.createIndex({ idempotencyKey: 1 }, { unique: true }),
  );
  await record("review_decisions.byAsset", () =>
    decisions.createIndex({ assetId: 1, stage: 1, createdAt: -1 }),
  );
  await record("review_decisions.byProject", () =>
    decisions.createIndex({ projectId: 1, createdAt: -1 }),
  );

  const resolutions = db.collection(PHASE2_COLLECTION_NAMES.feedbackResolutions);
  await record("feedback_resolutions.unique", () =>
    resolutions.createIndex({ targetAssetId: 1, sourceCommentId: 1 }, { unique: true }),
  );
  await record("feedback_resolutions.byTarget", () =>
    resolutions.createIndex({ targetAssetId: 1, createdAt: 1 }),
  );

  const tags = db.collection(PHASE2_COLLECTION_NAMES.tags);
  // Partial: an archived tag frees its name for reuse.
  await record("tags.uniqueName", () =>
    tags.createIndex(
      { projectId: 1, nameNormalized: 1 },
      { unique: true, partialFilterExpression: { archivedAt: null } },
    ),
  );
  await record("tags.byProject", () => tags.createIndex({ projectId: 1, updatedAt: -1 }));

  const activity = db.collection(PHASE2_COLLECTION_NAMES.activityLogs);
  // `workspaceId` is a field the migration in `drop-workspaces` removes, and
  // nothing has queried it since. An index on it is not merely useless: it is
  // maintained on every write and offered to the planner for every read.
  await retireIndex(activity, "workspaceId_1_createdAt_-1");
  // Nor does anything filter the log by who acted — the screens ask by project
  // and by video, and that is what these two answer.
  await retireIndex(activity, "actor.userId_1_createdAt_-1");
  await retireIndex(activity, "projectId_1_createdAt_-1");
  await record("activity_logs.byProject", () =>
    replaceIndex(
      activity,
      { projectId: 1, createdAt: -1, _id: -1 },
      { name: "activity_by_project" },
    ),
  );
  await retireIndex(activity, "videoId_1_createdAt_-1");
  await record("activity_logs.byVideo", () =>
    replaceIndex(activity, { videoId: 1, createdAt: -1, _id: -1 }, { name: "activity_by_video" }),
  );
  await record("activity_logs.dedupe", () =>
    activity.createIndex(
      { dedupeKey: 1 },
      { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } },
    ),
  );

  const notifications = db.collection(PHASE2_COLLECTION_NAMES.notifications);
  await retireIndex(notifications, "recipientId_1_readAt_1_createdAt_-1");
  await record("notifications.unread", () =>
    replaceIndex(
      notifications,
      { recipientId: 1, readAt: 1, createdAt: -1, _id: -1 },
      { name: "notifications_unread" },
    ),
  );
  await retireIndex(notifications, "recipientId_1_createdAt_-1");
  await record("notifications.byRecipient", () =>
    replaceIndex(
      notifications,
      { recipientId: 1, createdAt: -1, _id: -1 },
      { name: "notifications_by_recipient" },
    ),
  );
  await record("notifications.dedupe", () =>
    notifications.createIndex(
      { recipientId: 1, dedupeKey: 1 },
      { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } },
    ),
  );

  const preferences = db.collection(PHASE2_COLLECTION_NAMES.notificationPreferences);
  // One row per person. The old index also keyed `workspaceId`, so what it
  // actually enforced was one row per person *per workspace* — in a product
  // that has no workspaces, over documents whose type no longer declares the
  // field. Every row it was guarding has that field missing, which makes the
  // constraint accidental rather than wrong, and accidental is not something to
  // leave holding the only rule that keeps a person's muting from splitting in
  // two.
  //
  // The merge runs first because the index cannot be built over duplicates, and
  // a `createIndex` that throws leaves the old constraint in place — nothing
  // looks wrong and nothing has changed.
  await record("notification_preferences.merge", async () =>
    String(await mergeDuplicatePreferences(db)),
  );
  await retireIndex(preferences, "userId_1_workspaceId_1");
  await record("notification_preferences.unique", () =>
    replaceIndex(
      preferences,
      { userId: 1 },
      { name: "notification_preferences_user", unique: true },
    ),
  );

  return created;
}
