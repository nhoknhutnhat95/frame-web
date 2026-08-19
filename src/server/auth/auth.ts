import "server-only";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { env } from "@/lib/env";
import { getDb } from "@/server/db/mongodb";
import { ensureWorkspaceForUser } from "@/server/workspaces/bootstrap";

/**
 * Email/password auth backed by MongoDB.
 *
 * A fresh user gets a personal workspace with an `owner` membership the first
 * time they sign in, which is what every permission check hangs off.
 */

/**
 * Origins allowed to POST to the auth endpoints.
 *
 * Outside production the localhost/127.0.0.1 twin of each configured URL is
 * added too: they are the same machine, and tooling disagrees about which
 * spelling to use. Production trusts only what is configured.
 */
function trustedOriginsFor(config: ReturnType<typeof env>): string[] {
  const configured = [config.BETTER_AUTH_URL, config.PUBLIC_APP_URL];
  if (config.NODE_ENV === "production") return [...new Set(configured)];

  const withTwins = configured.flatMap((value) => {
    try {
      const url = new URL(value);
      if (url.hostname === "localhost") {
        const twin = new URL(value);
        twin.hostname = "127.0.0.1";
        return [url.origin, twin.origin];
      }
      if (url.hostname === "127.0.0.1") {
        const twin = new URL(value);
        twin.hostname = "localhost";
        return [url.origin, twin.origin];
      }
      return [url.origin];
    } catch {
      return [value];
    }
  });

  return [...new Set(withTwins)];
}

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

    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await ensureWorkspaceForUser({
              id: String(user.id),
              name: user.name,
              email: user.email,
            });
          },
        },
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
