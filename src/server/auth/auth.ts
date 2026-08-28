import "server-only";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { bearer } from "better-auth/plugins";
import { env } from "@/lib/env";
import { getDb } from "@/server/db/mongodb";
import { trustedOriginsFor } from "@/server/auth/trusted-origins";

/**
 * Email/password auth backed by MongoDB.
 *
 * A fresh user gets nothing but an account. Signing up used to create a
 * personal workspace to hang permissions off; permissions hang off project
 * membership now, and a person with no projects simply has none yet.
 */

async function createAuth() {
  const db = await getDb();
  const config = env();

  return betterAuth({
    appName: "Frame Review",
    database: mongodbAdapter(db),
    secret: config.BETTER_AUTH_SECRET,
    baseURL: config.BETTER_AUTH_URL,
    trustedOrigins: trustedOriginsFor(config),

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 200,
      autoSignIn: true,
      requireEmailVerification: false,
    },

    /**
     * Whether this account administers the installation, said out loud in the
     * session.
     *
     * A browser never has to ask: every administration screen is rendered by
     * the server behind `requireAdmin`, which reads the flag off the account.
     * The app has no such moment — it decides whether to draw the way in before
     * it calls anything — and finding out by making a request and being told
     * 403 is a poor way to learn it.
     *
     * `input: false` because it is not the account holder's to set: an
     * administrator grants it through `/api/admin/users/[userId]`.
     */
    user: {
      additionalFields: {
        isAdmin: { type: "boolean", required: false, input: false },
      },
    },

    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: true, maxAge: 60 * 5 },
    },

    advanced: {
      cookiePrefix: "frame-review",
      useSecureCookies: config.NODE_ENV === "production",
      defaultCookieAttributes: { sameSite: "lax", httpOnly: true },
    },

    /**
     * The mobile app cannot hold an httpOnly cookie, so it keeps the session
     * token itself: `bearer` hands it back in a `set-auth-token` response
     * header and accepts it again as `Authorization: Bearer <token>`. Browsers
     * are unaffected and keep using the cookie.
     */
    plugins: [bearer()],

    // Basic protection against credential stuffing on the sign-in endpoint.
    rateLimit: {
      enabled: true,
      window: 60,
      max: 30,
      customRules: {
        "/sign-in/email": { window: 60, max: config.AUTH_SIGNIN_MAX },
        "/sign-up/email": { window: 300, max: config.AUTH_SIGNUP_MAX },
      },
    },
  });
}

export type AuthInstance = Awaited<ReturnType<typeof createAuth>>;

// Cache the promise, not the resolved value, so concurrent first requests
// share one initialisation instead of racing to build two adapters.
let cachedAuth: Promise<AuthInstance> | null = null;

export function getAuth(): Promise<AuthInstance> {
  if (!cachedAuth) cachedAuth = createAuth();
  return cachedAuth;
}
