import "server-only";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "better-auth/adapters/mongodb";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { bearer, username } from "better-auth/plugins";
import { env } from "@/lib/env";
import { getDb } from "@/server/db/mongodb";
import { placeholderAddress } from "@/server/auth/placeholder-address";
import { trustedOriginsFor } from "@/server/auth/trusted-origins";
import { isAccountDeleted } from "@/server/db/users";
import {
  LOGIN_NAME_MAX,
  LOGIN_NAME_MIN,
  LOGIN_NAME_SHAPE,
  isLoginName,
  normalizeLoginName,
} from "@/schemas/auth";

/**
 * Login name and password auth backed by MongoDB.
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

    /**
     * What Better Auth is not told by the plugin below.
     *
     * Its sign-up is still `/sign-up/email` and still insists on an address,
     * which nobody here has. So the address is made up on the way in — whatever
     * the request carried is thrown away — and what the request must carry
     * instead is a login name: without this, an account could be made through
     * the API that had no name to sign in with.
     *
     * And a login name is not the account holder's to change. Invitations are
     * made out to one, and the audit log names accounts by one; the plugin
     * would let anybody signed in take a new one through `/update-user`.
     */
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") {
          const body = (ctx.body ?? {}) as Record<string, unknown>;
          const name = typeof body.username === "string" ? normalizeLoginName(body.username) : "";
          if (!isLoginName(name)) {
            throw new APIError("BAD_REQUEST", { message: LOGIN_NAME_SHAPE });
          }
          // Merged over the request's own body, so these two win and the rest
          // of what was sent is kept.
          return { context: { body: { username: name, email: placeholderAddress() } } };
        }

        if (ctx.path === "/update-user") {
          const body = (ctx.body ?? {}) as Record<string, unknown>;
          if (body.username !== undefined || body.displayUsername !== undefined) {
            throw new APIError("FORBIDDEN", { message: "Không tự đổi được tên đăng nhập" });
          }
        }
      }),
    },

    /**
     * A deleted account is refused a session (D157), by whichever door it asks
     * for one: its login name, an old address, or straight after sign-up. The
     * sign-in form says the same thing it says to a wrong password, which is
     * all a stranger should learn about an account.
     */
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            if (await isAccountDeleted(String(session.userId))) {
              throw new APIError("UNAUTHORIZED", {
                message: "Tài khoản này không đăng nhập được nữa",
              });
            }
          },
        },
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
    plugins: [
      bearer(),
      /**
       * The account's `username` is what it signs in with, through
       * `/sign-in/username`. The rule for one is ours, and the same function
       * the forms and the services use, so a name cannot be made that sign-in
       * would then refuse.
       */
      username({
        minUsernameLength: LOGIN_NAME_MIN,
        maxUsernameLength: LOGIN_NAME_MAX,
        usernameValidator: isLoginName,
      }),
    ],

    // Basic protection against credential stuffing on the sign-in endpoint.
    rateLimit: {
      enabled: true,
      window: 60,
      max: 30,
      customRules: {
        "/sign-in/username": { window: 60, max: config.AUTH_SIGNIN_MAX },
        // Still answers, for an account made before login names: the address
        // it was made with goes on letting it in.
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
