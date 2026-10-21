import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { config } from "dotenv";
import { ObjectId } from "mongodb";
import { env } from "@/lib/env";
import { createIndexes } from "@/server/db/indexes";
import { closeMongoClient } from "@/server/db/mongodb";
import {
  assetsCollection,
  authUsersCollection,
  projectMembersCollection,
  projectsCollection,
  videosCollection,
} from "@/server/db/collections";
import { getAuth } from "@/server/auth/auth";
import { getMediaStorage } from "@/server/storage/local-media-storage";
import { originalKey, posterKey } from "@/server/storage/paths";
import { probeVideo } from "@/server/video/metadata";
import { generatePoster } from "@/server/video/poster";
import { runCommand } from "@/server/video/run-command";
import { createVideo } from "@/server/videos/video-service";
import { claimAssetAsVersion } from "@/server/upload/version-upload";
import { submitOnUpload } from "@/server/workflow/workflow-service";

config({ path: ".env.local", quiet: true });
config({ path: ".env", quiet: true });

/**
 * Idempotent development seed.
 *
 * Creates a demo user and project, and — when ffmpeg is available —
 * a short synthetic clip generated on the spot. No copyrighted media is used.
 * Running this repeatedly leaves the database in the same state.
 */

const SAMPLE_NAME = "Demo Clip.mp4";

async function ensureDemoUser() {
  const auth = await getAuth();
  const config = env();

  try {
    await auth.api.signUpEmail({
      body: {
        name: config.DEMO_USER_NAME,
        username: config.DEMO_LOGIN,
        password: config.DEMO_PASSWORD,
        // Sign-up still asks for an address; the server replaces whatever it
        // is given with a placeholder. See `placeholderAddress`.
        email: "",
      },
    });
    console.log(`Created demo user ${config.DEMO_LOGIN}`);
  } catch {
    // Already exists, which is the normal case on a re-run.
    console.log(`Demo user ${config.DEMO_LOGIN} already exists`);
  }

  const users = await authUsersCollection();
  const user = await users.findOne({ username: config.DEMO_LOGIN.trim().toLowerCase() });
  if (!user) throw new Error("Could not resolve the demo user after sign-up");
  return { id: user.id ?? String(user._id), name: user.name ?? config.DEMO_USER_NAME };
}

/** Renders a 5-second test pattern with a tone; returns null without ffmpeg. */
async function createSampleVideo(): Promise<string | null> {
  const directory = await mkdtemp(path.join(tmpdir(), "frame-review-seed-"));
  const output = path.join(directory, "sample.mp4");

  try {
    await runCommand(
      env().FFMPEG_PATH,
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "testsrc=size=1280x720:rate=30:duration=5",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=5",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        output,
      ],
      { timeoutMs: 90_000 },
    );
    return output;
  } catch {
    await rm(directory, { recursive: true, force: true });
    return null;
  }
}

async function main() {
  await createIndexes();
  console.log("Indexes ready.");

  const user = await ensureDemoUser();

  const projects = await projectsCollection();
  const now = new Date();

  let project = await projects.findOne({ name: "Demo Project" });
  if (!project) {
    const document = {
      _id: new ObjectId(),
      name: "Demo Project",
      description: "A starter project created by the seed script.",
      status: "active" as const,
      accent: "violet" as const,
      coverAssetId: null,
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
    };
    await projects.insertOne(document);
    project = document;
    console.log("Created project: Demo Project");
  } else {
    console.log("Project already exists: Demo Project");
  }

  // Membership is the whole of access, so a project the demo user does not
  // belong to is one they cannot open — and one the sample video below could
  // not be sent for review in, since that is done as them.
  const members = await projectMembersCollection();
  await members.updateOne(
    { projectId: project._id, userId: user.id },
    {
      $set: { roles: ["project_admin"], status: "active", updatedAt: now },
      $setOnInsert: { _id: new ObjectId(), invitedBy: user.id, createdAt: now },
    },
    { upsert: true },
  );

  const assets = await assetsCollection();
  const videos = await videosCollection();
  const existingAsset = await videos.findOne({
    projectId: project._id,
    lifecycleStatus: "active",
  });

  if (existingAsset) {
    console.log(`Sample video already present: ${SAMPLE_NAME}`);
  } else {
    const samplePath = await createSampleVideo();
    if (!samplePath) {
      console.log("ffmpeg is not available, so no sample video was created.");
    } else {
      const storage = getMediaStorage();
      const assetId = new ObjectId();
      const ids = {
        projectId: project._id.toHexString(),
        assetId: assetId.toHexString(),
      };

      const storageKey = originalKey(ids.projectId, ids.assetId, "mp4");
      const { readFile, stat } = await import("node:fs/promises");
      const { createHash } = await import("node:crypto");

      const bytes = await readFile(samplePath);
      await storage.writeFile(storageKey, bytes);
      const info = await stat(storage.resolvePath(storageKey));
      const sha256 = createHash("sha256").update(bytes).digest("hex");

      const metadata = await probeVideo(storage.resolvePath(storageKey));

      const poster = posterKey(ids.projectId, ids.assetId);
      const posterCreated = await generatePoster({
        sourcePath: storage.resolvePath(storageKey),
        outputPath: storage.resolvePath(poster),
        durationMs: metadata.durationMs,
      });

      await assets.insertOne({
        _id: assetId,
        projectId: project._id,
        uploadedBy: user.id,
        displayName: SAMPLE_NAME,
        originalName: SAMPLE_NAME,
        safeExtension: "mp4",
        mimeType: "video/mp4",
        byteSize: info.size,
        sha256,
        storageKey,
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

      // Phase 2 lists videos, not assets. An asset with no parent video is
      // invisible in the UI, so the seed wraps it the way an upload does.
      const video = await createVideo({
        project,
        title: SAMPLE_NAME.replace(/.mp4$/, ""),
        description: "",
        tagIds: [],
        internalReviewerIds: [],
        clientReviewerIds: [],
        createdBy: user.id,
      });

      await claimAssetAsVersion({
        assetId,
        video,
        basedOnAssetId: null,
        changeSummary: "First cut",
        userId: user.id,
      });
      // Uploading is sending (D143). The seed stores the file itself, so it
      // takes the step the upload pipeline would.
      await submitOnUpload(assetId, user.id);

      await rm(path.dirname(samplePath), { recursive: true, force: true });
      console.log(`Created sample video: ${SAMPLE_NAME}`);
    }
  }

  console.log("");
  console.log("Seed complete. Sign in with:");
  console.log(`  Login:    ${env().DEMO_LOGIN}`);
  console.log(`  Password: ${env().DEMO_PASSWORD}`);

  await closeMongoClient();
}

main().catch(async (error) => {
  console.error("Seed failed:", error instanceof Error ? error.message : error);
  await closeMongoClient().catch(() => undefined);
  process.exit(1);
});
