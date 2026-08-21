import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { config } from "dotenv";
import { ObjectId } from "mongodb";
import { env } from "@/lib/env";
import { createIndexes } from "@/server/db/indexes";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  assetsCollection,
  projectMembersCollection,
  projectsCollection,
  tagsCollection,
  foldersCollection,
  videosCollection,
  workspaceMembersCollection,
  workspacesCollection,
  type AssetVersionDocument,
  type ProjectDocument,
  type ProjectRole,
  type VideoDocument,
  type WorkspaceDocument,
  type WorkspaceRole,
} from "@/server/db/collections";
import { getAuth } from "@/server/auth/auth";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { originalKey, posterKey } from "@/server/storage/paths";
import { probeVideo } from "@/server/video/metadata";
import { generatePoster } from "@/server/video/poster";
import { runCommand } from "@/server/video/run-command";
import { createVideo } from "@/server/videos/video-service";
import { createFolder } from "@/server/folders/folder-service";
import { claimAssetAsVersion } from "@/server/upload/version-upload";
import { createTag } from "@/server/tags/tag-service";
import { createComment } from "@/server/comments/comment-service";
import { performTransition } from "@/server/workflow/workflow-service";
import { unionProjectCapabilities } from "@/server/permissions/role-definitions";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * A demo workspace with one account per role, for trying the workflow out.
 *
 * Every account shares one workspace and one project, because the Phase 2
 * features only mean anything between people: a creator cannot approve their
 * own upload, and the client's view is defined by what it does not contain.
 *
 *   pnpm seed:demo            create or top up the demo data
 *   pnpm seed:demo --reset    delete it first, then create it again
 *
 * The password is deliberately trivial and set by hashing it directly rather
 * than through sign-up, which enforces a minimum length. That is fine for a
 * throwaway local database and unacceptable anywhere else, so the script
 * refuses to run against NODE_ENV=production.
 */

const PASSWORD = process.env.DEMO_ROLE_PASSWORD ?? "1";
const WORKSPACE_NAME = "Frame Review Demo";
const PROJECT_NAME = "Summer Campaign";
const RESET = process.argv.includes("--reset");

interface SeedAccount {
  key: string;
  name: string;
  email: string;
  workspaceRole: WorkspaceRole;
  projectRoles: ProjectRole[];
  summary: string;
}

/**
 * One account per role in the matrix, plus a second creator.
 *
 * The second creator exists so the no-self-approval rule can be seen rather
 * than described: Chris uploads, and only Ivan or Priya can approve it.
 */
const ACCOUNTS: SeedAccount[] = [
  {
    key: "owner",
    name: "Olivia Owner",
    email: "owner@demo.test",
    workspaceRole: "workspace_owner",
    projectRoles: ["project_admin"],
    summary: "Everything, including deleting projects and overriding decisions",
  },
  {
    key: "admin",
    name: "Adam Admin",
    email: "admin@demo.test",
    workspaceRole: "workspace_admin",
    projectRoles: ["project_admin"],
    summary: "Runs the workspace: members, roles, tags, overrides",
  },
  {
    key: "projectadmin",
    name: "Petra Project",
    email: "projectadmin@demo.test",
    workspaceRole: "workspace_member",
    projectRoles: ["project_admin"],
    summary: "Admin of this project only, nothing outside it",
  },
  {
    key: "creator",
    name: "Chris Creator",
    email: "creator@demo.test",
    workspaceRole: "workspace_member",
    projectRoles: ["content_creator"],
    summary: "Uploads versions and submits them; cannot approve",
  },
  {
    key: "creator2",
    name: "Cass Cutter",
    email: "creator2@demo.test",
    workspaceRole: "workspace_member",
    projectRoles: ["content_creator"],
    summary: "A second creator, so uploads have more than one author",
  },
  {
    key: "reviewer",
    name: "Ivan Internal",
    email: "reviewer@demo.test",
    workspaceRole: "workspace_member",
    projectRoles: ["internal_reviewer"],
    summary: "Approves internally, or sends it back for changes",
  },
  {
    key: "reviewer2",
    name: "Priya Second",
    email: "reviewer2@demo.test",
    workspaceRole: "workspace_member",
    projectRoles: ["internal_reviewer"],
    summary: "A second internal reviewer",
  },
  {
    key: "client",
    name: "Clara Client",
    email: "client@demo.test",
    workspaceRole: "workspace_member",
    projectRoles: ["client_reviewer"],
    summary: "Sees only what passed internal review; never internal comments",
  },
  {
    key: "viewer",
    name: "Vera Viewer",
    email: "viewer@demo.test",
    workspaceRole: "workspace_member",
    projectRoles: ["viewer"],
    summary: "Reads everything internal, comments on nothing",
  },
];

type Cast = Record<string, { id: string; name: string; email: string }>;

/* --- Accounts ------------------------------------------------------------ */

/**
 * Creates the account, or resets its password if it is already there.
 *
 * Sign-up is bypassed on purpose: it enforces a minimum password length, and
 * this seed exists to hand out a one-character password. The hash comes from
 * Better Auth's own hasher, so sign-in verifies it exactly as it would any
 * other credential.
 */
async function ensureAccount(seed: SeedAccount): Promise<{ id: string; created: boolean }> {
  const auth = await getAuth();
  const context = await auth.$context;

  const existing = await context.internalAdapter.findUserByEmail(seed.email);
  const hash = await context.password.hash(PASSWORD);

  if (existing) {
    await context.internalAdapter.updatePassword(String(existing.user.id), hash);
    return { id: String(existing.user.id), created: false };
  }

  // The user.create hook gives every new account its own personal workspace.
  // That is correct for a real sign-up and unhelpful here, so it is removed
  // below once the shared workspace exists.
  const user = await context.internalAdapter.createUser({
    name: seed.name,
    email: seed.email,
    emailVerified: true,
  });

  await context.internalAdapter.createAccount({
    userId: String(user.id),
    providerId: "credential",
    accountId: String(user.id),
    password: hash,
  });

  return { id: String(user.id), created: true };
}

/** Drops the personal workspace a sign-up creates, for everyone but the owner. */
async function removePersonalWorkspaces(cast: Cast, keep: ObjectId): Promise<number> {
  const workspaces = await workspacesCollection();
  const members = await workspaceMembersCollection();
  const projects = await projectsCollection();

  let removed = 0;
  for (const person of Object.values(cast)) {
    const owned = await workspaces.find({ ownerId: person.id }).toArray();
    for (const workspace of owned) {
      if (workspace._id.equals(keep)) continue;
      // Never delete a workspace that has picked up real content.
      if ((await projects.countDocuments({ workspaceId: workspace._id })) > 0) continue;

      await members.deleteMany({ workspaceId: workspace._id });
      await workspaces.deleteOne({ _id: workspace._id });
      removed += 1;
    }
  }
  return removed;
}

/* --- Media --------------------------------------------------------------- */

/** Renders a short test pattern. Returns null when ffmpeg is unavailable. */
async function renderClip(label: string, seconds: number): Promise<string | null> {
  const directory = await mkdtemp(path.join(tmpdir(), "frame-review-demo-"));
  const output = path.join(directory, "clip.mp4");

  try {
    await runCommand(
      env().FFMPEG_PATH,
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        `testsrc=size=1280x720:rate=25:duration=${seconds}`,
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=${220 + label.length * 20}:duration=${seconds}`,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        output,
      ],
      { timeoutMs: 120_000 },
    );
    return output;
  } catch {
    await rm(directory, { recursive: true, force: true });
    return null;
  }
}

/** Writes a rendered clip into storage and inserts the asset row. */
async function storeAsset(
  workspace: WorkspaceDocument,
  project: ProjectDocument,
  uploadedBy: string,
  displayName: string,
  sourcePath: string,
): Promise<ObjectId> {
  const storage = getMediaStorage();
  const assetId = new ObjectId();
  const ids = {
    workspaceId: workspace._id.toHexString(),
    projectId: project._id.toHexString(),
    assetId: assetId.toHexString(),
  };

  const key = originalKey(ids.workspaceId, ids.projectId, ids.assetId, "mp4");
  const bytes = await readFile(sourcePath);
  await storage.writeFile(key, bytes);

  const info = await stat(storage.resolvePath(key));
  const metadata = await probeVideo(storage.resolvePath(key));

  const poster = posterKey(ids.workspaceId, ids.projectId, ids.assetId);
  const posterCreated = await generatePoster({
    sourcePath: storage.resolvePath(key),
    outputPath: storage.resolvePath(poster),
    durationMs: metadata.durationMs,
  });

  const now = new Date();
  const assets = await assetsCollection();
  await assets.insertOne({
    _id: assetId,
    workspaceId: workspace._id,
    projectId: project._id,
    uploadedBy,
    displayName,
    originalName: displayName,
    safeExtension: "mp4",
    mimeType: "video/mp4",
    byteSize: info.size,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    storageKey: key,
    posterKey: posterCreated ? poster : null,
    status: "ready",
    errorCode: null,
    errorMessage: null,
    durationMs: metadata.durationMs,
    width: metadata.width,
    height: metadata.height,
    fps: metadata.fps,
    isVariableFrameRate: metadata.isVariableFrameRate,
    videoCodec: metadata.videoCodec,
    audioCodec: metadata.audioCodec,
    hasAudio: metadata.hasAudio,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  });

  return assetId;
}

async function reloadVersion(assetId: ObjectId): Promise<AssetVersionDocument> {
  const assets = await assetsCollection();
  const asset = await assets.findOne({ _id: assetId });
  if (!asset) throw new Error("Version vanished during seeding");
  return asset as AssetVersionDocument;
}

async function reloadVideo(videoId: ObjectId): Promise<VideoDocument> {
  const videos = await videosCollection();
  const video = await videos.findOne({ _id: videoId });
  if (!video) throw new Error("Video vanished during seeding");
  return video;
}

/** An actor shaped the way `performTransition` expects. */
function actorFor(userId: string, roles: ProjectRole[], isWorkspaceAdmin = false) {
  return { userId, roles, isWorkspaceAdmin };
}

function viewerFor(roles: ProjectRole[], userId: string) {
  const capabilities = unionProjectCapabilities(roles);
  return {
    userId,
    canModerate: capabilities.has("comment.moderateAny"),
    canComment: capabilities.has("comment.internal") || capabilities.has("comment.client"),
  };
}

/* --- The demo content ---------------------------------------------------- */

interface VideoPlan {
  title: string;
  seconds: number;
  uploader: string;
  tags: string[];
  /** How far through the workflow to drive it. */
  stage: "draft" | "internal" | "changes" | "client" | "approved";
  clientReviewType: "standard" | "urgent";
  /** Which demo folder it lands in. Absent means the project root. */
  folder?: string;
}

/**
 * Folders, as a path per entry so nesting reads at a glance.
 *
 * One nested folder on purpose: a single flat level would not exercise the
 * breadcrumb or the ancestor chain, which is where the interesting behaviour
 * is.
 */
const FOLDER_PLAN = ["Pre-Production", "Pre-Production/Storyboards", "Delivery"];

const PLAN: VideoPlan[] = [
  {
    title: "Hero cut 30s",
    folder: "Delivery",
    seconds: 6,
    uploader: "creator",
    tags: ["Hero"],
    stage: "client",
    clientReviewType: "standard",
  },
  {
    title: "Social cutdown 15s",
    seconds: 5,
    uploader: "creator2",
    tags: ["Cutdown", "Social"],
    stage: "internal",
    clientReviewType: "urgent",
  },
  {
    title: "Product close-ups",
    folder: "Pre-Production",
    seconds: 4,
    uploader: "creator",
    tags: ["Cutdown"],
    stage: "changes",
    clientReviewType: "standard",
  },
  {
    title: "Title sequence",
    folder: "Pre-Production/Storyboards",
    seconds: 4,
    uploader: "creator2",
    tags: [],
    stage: "draft",
    clientReviewType: "standard",
  },
  {
    title: "Launch teaser",
    seconds: 5,
    uploader: "creator",
    tags: ["Hero", "Social"],
    stage: "approved",
    clientReviewType: "urgent",
  },
];

/** Creates the demo folders, returning each by its path. */
async function seedFolders(
  project: ProjectDocument,
  createdBy: string,
): Promise<Map<string, ObjectId>> {
  const byPath = new Map<string, ObjectId>();
  const documents = await foldersCollection();

  for (const path of FOLDER_PLAN) {
    const segments = path.split("/");
    const name = segments[segments.length - 1];
    const parentPath = segments.slice(0, -1).join("/");
    const parentId = parentPath ? (byPath.get(parentPath) ?? null) : null;

    // Idempotent: re-seeding must not fail on the unique name index.
    const existing = await documents.findOne({
      projectId: project._id,
      parentFolderId: parentId,
      name,
    });
    if (existing) {
      byPath.set(path, existing._id);
      continue;
    }

    const parent = parentId ? await documents.findOne({ _id: parentId }) : null;
    const folder = await createFolder({ project, name, parent, createdBy });
    byPath.set(path, folder._id);
  }

  return byPath;
}

async function seedVideo(
  plan: VideoPlan,
  cast: Cast,
  workspace: WorkspaceDocument,
  project: ProjectDocument,
  tagIds: Map<string, ObjectId>,
  folders: Map<string, ObjectId>,
): Promise<string> {
  const uploader = cast[plan.uploader];

  const video = await createVideo({
    project,
    folderId: plan.folder ? (folders.get(plan.folder) ?? null) : null,
    title: plan.title,
    description: "",
    tagIds: plan.tags.map((tag) => tagIds.get(tag)!).filter(Boolean),
    internalReviewerIds: [cast.reviewer.id],
    clientReviewerIds: [cast.client.id],
    createdBy: uploader.id,
  });

  const clip = await renderClip(plan.title, plan.seconds);
  if (!clip) {
    await videosCollection().then((videos) => videos.deleteOne({ _id: video._id }));
    return `${plan.title}: skipped, ffmpeg is unavailable`;
  }

  const assetId = await storeAsset(workspace, project, uploader.id, `${plan.title}.mp4`, clip);
  await rm(path.dirname(clip), { recursive: true, force: true });

  await claimAssetAsVersion({
    assetId,
    video,
    basedOnAssetId: null,
    changeSummary: "First cut for review",
    clientReviewType: plan.clientReviewType,
    userId: uploader.id,
  });

  if (plan.stage === "draft") return `${plan.title}: draft`;

  // --- Submit for internal review ----------------------------------------
  const creatorRoles: ProjectRole[] = ["content_creator"];
  let current = await performTransition({
    video: await reloadVideo(video._id),
    version: await reloadVersion(assetId),
    action: "submit_internal",
    actor: actorFor(uploader.id, creatorRoles),
    clientReviewType: plan.clientReviewType,
  });

  if (plan.stage === "internal") {
    // Leave a note from the reviewer so the thread is not empty.
    await createComment({
      asset: await reloadVersion(assetId),
      author: { type: "user", userId: cast.reviewer.id },
      body: "Colour looks warm from 00:02 — worth a second pass before it goes out.",
      timeMs: 2000,
      audience: "internal",
      annotation: null,
      viewer: viewerFor(["internal_reviewer"], cast.reviewer.id),
    });
    return `${plan.title}: waiting for internal review`;
  }

  if (plan.stage === "changes") {
    await performTransition({
      video: await reloadVideo(video._id),
      version: current.version,
      action: "internal_request_changes",
      actor: actorFor(cast.reviewer.id, ["internal_reviewer"]),
      note: "Trim the opening two seconds and drop the lower third.",
    });
    return `${plan.title}: internal changes requested`;
  }

  // --- Internal approval sends it to the client ---------------------------
  current = await performTransition({
    video: await reloadVideo(video._id),
    version: current.version,
    action: "internal_approve",
    actor: actorFor(cast.reviewer.id, ["internal_reviewer"]),
    note: "Looks good to me.",
  });

  if (plan.stage === "client") {
    await createComment({
      asset: await reloadVersion(assetId),
      author: { type: "user", userId: uploader.id },
      body: "Internal note: the client has not seen the alternate ending yet.",
      timeMs: 1500,
      audience: "internal",
      annotation: null,
      viewer: viewerFor(["content_creator"], uploader.id),
    });
    return `${plan.title}: with the client, ${plan.clientReviewType} deadline`;
  }

  // --- The client approves -----------------------------------------------
  await performTransition({
    video: await reloadVideo(video._id),
    version: current.version,
    action: "client_approve",
    actor: actorFor(cast.client.id, ["client_reviewer"]),
    note: "Happy with this, thanks.",
  });
  return `${plan.title}: approved by the client`;
}

/* --- Reset --------------------------------------------------------------- */

async function resetDemo(): Promise<void> {
  const workspaces = await workspacesCollection();
  const workspace = await workspaces.findOne({ name: WORKSPACE_NAME });
  if (!workspace) return;

  const projects = await projectsCollection();
  const assets = await assetsCollection();
  const storage = getMediaStorage();

  const projectIds = (await projects.find({ workspaceId: workspace._id }).toArray()).map(
    (project) => project._id,
  );

  for (const asset of await assets.find({ workspaceId: workspace._id }).toArray()) {
    await storage
      .deleteAssetDirectory({
        workspaceId: workspace._id.toHexString(),
        projectId: asset.projectId.toHexString(),
        assetId: asset._id.toHexString(),
      })
      .catch(() => undefined);
  }

  const byWorkspace = { workspaceId: workspace._id };
  const collections = await Promise.all([
    assetsCollection(),
    videosCollection(),
    tagsCollection(),
    projectMembersCollection(),
    workspaceMembersCollection(),
  ]);
  for (const collection of collections) {
    await collection.deleteMany(byWorkspace as never);
  }

  const {
    commentsCollection,
    activityLogsCollection,
    notificationsCollection,
    reviewRequestsCollection,
    reviewDecisionsCollection,
    feedbackResolutionsCollection,
    shareLinksCollection,
    projectInvitationsCollection,
  } = await import("@/server/db/collections");
  for (const factory of [
    commentsCollection,
    activityLogsCollection,
    notificationsCollection,
    reviewRequestsCollection,
    reviewDecisionsCollection,
    feedbackResolutionsCollection,
    shareLinksCollection,
    projectInvitationsCollection,
  ]) {
    const collection = await factory();
    await collection.deleteMany(byWorkspace as never);
  }

  if (projectIds.length > 0) await projects.deleteMany({ workspaceId: workspace._id });
  await workspaces.deleteOne({ _id: workspace._id });
}

/* --- Main ---------------------------------------------------------------- */

async function main() {
  if (env().NODE_ENV === "production") {
    throw new Error("Refusing to seed demo accounts with a trivial password in production");
  }

  await createIndexes();

  if (RESET) {
    await resetDemo();
    console.log("Removed the previous demo workspace.\n");
  }

  // --- Accounts ----------------------------------------------------------
  const cast: Cast = {};
  let created = 0;
  for (const seed of ACCOUNTS) {
    const { id, created: isNew } = await ensureAccount(seed);
    cast[seed.key] = { id, name: seed.name, email: seed.email };
    if (isNew) created += 1;
  }
  console.log(`Accounts: ${created} created, ${ACCOUNTS.length - created} already existed.`);

  // --- Shared workspace ---------------------------------------------------
  const workspaces = await workspacesCollection();
  const workspaceMembers = await workspaceMembersCollection();
  const now = new Date();

  let workspace = await workspaces.findOne({ name: WORKSPACE_NAME });
  if (!workspace) {
    const document: WorkspaceDocument = {
      _id: new ObjectId(),
      name: WORKSPACE_NAME,
      slug: "demo",
      ownerId: cast.owner.id,
      createdAt: now,
      updatedAt: now,
    };
    await workspaces.insertOne(document);
    workspace = document;
  }

  for (const seed of ACCOUNTS) {
    await workspaceMembers.updateOne(
      { workspaceId: workspace._id, userId: cast[seed.key].id },
      {
        $set: { role: seed.workspaceRole, updatedAt: new Date() },
        $setOnInsert: {
          _id: new ObjectId(),
          workspaceId: workspace._id,
          userId: cast[seed.key].id,
          createdAt: new Date(),
        },
      },
      { upsert: true },
    );
  }

  const dropped = await removePersonalWorkspaces(cast, workspace._id);
  console.log(
    `Workspace: ${workspace.name} (/w/${workspace.slug}), ${dropped} personal ones removed.`,
  );

  // --- Project and membership --------------------------------------------
  const projects = await projectsCollection();
  let project = await projects.findOne({ workspaceId: workspace._id, name: PROJECT_NAME });
  if (!project) {
    const document: ProjectDocument = {
      _id: new ObjectId(),
      workspaceId: workspace._id,
      name: PROJECT_NAME,
      description: "Everything for the summer launch.",
      status: "active",
      accent: "violet",
      coverAssetId: null,
      defaultInternalReviewerIds: [],
      defaultClientReviewerIds: [],
      createdBy: cast.owner.id,
      createdAt: new Date(),
      updatedAt: new Date(),
      archivedAt: null,
    };
    await projects.insertOne(document);
    project = document;
  }

  const projectMembers = await projectMembersCollection();
  for (const seed of ACCOUNTS) {
    await projectMembers.updateOne(
      { projectId: project._id, userId: cast[seed.key].id },
      {
        $set: { roles: seed.projectRoles, status: "active", updatedAt: new Date() },
        $setOnInsert: {
          _id: new ObjectId(),
          workspaceId: workspace._id,
          projectId: project._id,
          userId: cast[seed.key].id,
          invitedBy: cast.owner.id,
          createdAt: new Date(),
        },
      },
      { upsert: true },
    );
  }

  // Now that reviewers hold their roles, the project can name defaults.
  await projects.updateOne(
    { _id: project._id },
    {
      $set: {
        defaultInternalReviewerIds: [cast.reviewer.id],
        defaultClientReviewerIds: [cast.client.id],
        updatedAt: new Date(),
      },
    },
  );
  project = (await projects.findOne({ _id: project._id }))!;
  console.log(`Project: ${project.name}, ${ACCOUNTS.length} members.`);

  // --- Tags ---------------------------------------------------------------
  const tags = await tagsCollection();
  const tagIds = new Map<string, ObjectId>();
  const palette = [
    ["Hero", "violet"],
    ["Cutdown", "blue"],
    ["Social", "emerald"],
  ] as const;

  for (const [name, color] of palette) {
    const existing = await tags.findOne({ projectId: project._id, name });
    if (existing) {
      tagIds.set(name, existing._id);
      continue;
    }
    const tag = await createTag({ project, name, color, createdBy: cast.owner.id });
    tagIds.set(name, tag._id);
  }
  console.log(`Tags: ${tagIds.size}.`);

  // --- Folders ------------------------------------------------------------
  const folders = await seedFolders(project, cast.admin.id);
  console.log(`Folders: ${folders.size} ready.`);

  // --- Videos -------------------------------------------------------------
  const videos = await videosCollection();
  const existing = await videos.countDocuments({ projectId: project._id });

  if (existing > 0) {
    console.log(`Videos: ${existing} already present, leaving them alone.`);
  } else {
    console.log("Videos: rendering clips and driving the workflow...");
    for (const plan of PLAN) {
      const outcome = await seedVideo(plan, cast, workspace, project, tagIds, folders);
      console.log(`  ${outcome}`);
    }
  }

  // --- Report -------------------------------------------------------------
  const appUrl = env().PUBLIC_APP_URL;
  const width = Math.max(...ACCOUNTS.map((a) => a.email.length));

  console.log("");
  console.log(`Sign in at ${appUrl}/sign-in — the password is "${PASSWORD}" for every account.`);
  console.log("");
  for (const seed of ACCOUNTS) {
    console.log(`  ${seed.email.padEnd(width)}  ${seed.projectRoles.join(", ")}`);
    console.log(`  ${" ".repeat(width)}  ${seed.summary}`);
  }
  console.log("");
  console.log(`Workspace: ${appUrl}/w/${workspace.slug}`);
  console.log("");
  console.log("Worth trying:");
  console.log("  - Sign in as the client and confirm the drafts are simply not there.");
  console.log("  - Sign in as the creator and try to approve your own upload.");
  console.log("  - Run `pnpm review-deadlines:once` after moving a deadline into the past.");

  await closeMongoClient();
}

main().catch(async (error) => {
  console.error("Demo seed failed:", error instanceof Error ? error.message : error);
  await closeMongoClient().catch(() => undefined);
  process.exit(1);
});
