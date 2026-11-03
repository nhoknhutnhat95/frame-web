import { z } from "zod";
import { parseOriginList } from "@/lib/origins";

/**
 * Server-side environment. Parsed once, fails fast on boot when a required
 * variable is missing or malformed. Never import this from a Client Component.
 */
const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  MONGODB_DB: z.string().min(1).default("frame_review"),

  BETTER_AUTH_SECRET: z.string().min(16, "BETTER_AUTH_SECRET must be at least 16 characters"),
  BETTER_AUTH_URL: z.url(),

  STORAGE_ROOT: z.string().min(1).default("./storage"),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(5_368_709_120),
  UPLOAD_CHUNK_BYTES: z.coerce
    .number()
    .int()
    .min(256 * 1024)
    .max(64 * 1024 * 1024)
    .default(8_388_608),
  UPLOAD_SESSION_TTL_HOURS: z.coerce
    .number()
    .int()
    .positive()
    .max(24 * 30)
    .default(24),

  /**
   * An optional narrowing of what may be uploaded.
   *
   * The set of formats the app understands is declared in `media-kind`, not
   * here — that table is what the probe, the player and the storage layer all
   * read, so a second list in the environment could only ever disagree with
   * it. This variable exists so a deployment can accept *less* than the app
   * supports; left empty, every format in the table is allowed.
   */
  ALLOWED_UPLOAD_MIME: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean),
    ),
  FFMPEG_PATH: z.string().min(1).default("ffmpeg"),
  FFPROBE_PATH: z.string().min(1).default("ffprobe"),

  /**
   * Whether anything is transcoded at all (D162).
   *
   * On, the worker makes what `LIGHTER_COPIES` asks for. Off, it makes
   * nothing, and every video is streamed as it was uploaded: an H.264 MP4 as it
   * always was, and a MOV, a WebM, HEVC or AV1 wherever the browser decodes it
   * — downloaded where it does not. A version that has a copy already goes on
   * playing it.
   */
  TRANSCODE: z.stringbool().default(true),

  /**
   * Whether the transcode worker makes the lighter copies at all. Read only
   * while `TRANSCODE` is on.
   *
   * On, every video gets the ladder of smaller copies below its own size. Off,
   * the worker makes one copy and only when it has to: for a master no browser
   * plays — any MOV, and HEVC — at the master's own size, so that it plays. A
   * video that already plays is left as it is, with nothing queued. The ladder
   * is the most CPU this app spends, and a small server may rather not.
   */
  LIGHTER_COPIES: z.stringbool().default(true),

  PUBLIC_APP_URL: z.url(),

  /**
   * Other names this installation answers to, comma separated.
   *
   * The app derives what it trusts from the two URLs it is configured with,
   * which covers a deployment served under one name. A second public name in
   * front of the same server — a customer subdomain, a tunnel, a staging alias
   * — has nowhere else to be declared, and both the auth endpoints and Next's
   * dev asset check refuse an origin they were never told about.
   *
   * A bare hostname is read as https, because that is the only way a second
   * public name is served.
   */
  EXTRA_TRUSTED_ORIGINS: z.string().default("").transform(parseOriginList),
  COMMENT_POLL_INTERVAL_MS: z.coerce.number().int().min(2000).max(120_000).default(10_000),

  /**
   * Deep-link scheme of the mobile app, which is the Origin its requests carry.
   * A native app has no web origin, so this is what the auth endpoints trust it
   * by. Must match `expo.scheme` in the React Native app.
   */
  MOBILE_APP_SCHEME: z
    .string()
    .min(1)
    .default("framer://")
    .transform((value) => (value.includes("://") ? value : `${value}://`)),

  /**
   * Sign-in and sign-up attempts allowed per window. Kept low in production;
   * test and E2E runs raise it because they create several accounts in a row.
   */
  AUTH_SIGNIN_MAX: z.coerce.number().int().min(1).max(1000).default(8),
  AUTH_SIGNUP_MAX: z.coerce.number().int().min(1).max(1000).default(5),

  DEMO_LOGIN: z.string().min(2).max(30).default("demo"),
  DEMO_PASSWORD: z.string().min(8).default("Demo1234!"),
  DEMO_USER_NAME: z.string().min(1).default("Demo User"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

function parseServerEnv(): ServerEnv {
  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(
      `Invalid environment configuration. Copy .env.example to .env.local and fill it in.\n${issues}`,
    );
  }
  return parsed.data;
}

let cached: ServerEnv | null = null;

/** Lazily parsed so importing this module never throws at build-analysis time. */
export function env(): ServerEnv {
  cached ??= parseServerEnv();
  return cached;
}

/** Public, client-safe values. Inlined by Next at build time. */
export const publicEnv = {
  appName: process.env.NEXT_PUBLIC_APP_NAME ?? "Frame Review",
} as const;

export const isProduction = () => env().NODE_ENV === "production";
