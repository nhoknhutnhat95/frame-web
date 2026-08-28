import "server-only";
import type { ServerEnv } from "@/lib/env";

/**
 * Origins allowed to POST to the auth endpoints.
 *
 * Outside production the loopback spellings of each configured port are added
 * too: the same server answers on localhost, on 127.0.0.1 and on its LAN
 * address, and tooling disagrees about which to use. Production trusts only
 * what is configured.
 *
 * `EXTRA_TRUSTED_ORIGINS` is how a second public name reaches this list — a
 * subdomain in front of the same installation, a tunnel, a staging alias.
 * Without it the only way to serve one is to edit the source, which puts one
 * deployment's hostname in every deployment's code.
 *
 * The mobile scheme is trusted everywhere: the React Native app sends it as its
 * Origin because a native app has no web origin of its own.
 *
 * Kept apart from `auth.ts` so it can be read on its own — it decides who may
 * talk to the sign-in endpoint, which is worth being able to test without
 * standing up an auth instance to ask.
 */
export type OriginConfig = Pick<
  ServerEnv,
  "NODE_ENV" | "BETTER_AUTH_URL" | "PUBLIC_APP_URL" | "MOBILE_APP_SCHEME" | "EXTRA_TRUSTED_ORIGINS"
>;

export function trustedOriginsFor(config: OriginConfig): string[] {
  const configured = [config.BETTER_AUTH_URL, config.PUBLIC_APP_URL];
  const extra = config.EXTRA_TRUSTED_ORIGINS;

  if (config.NODE_ENV === "production") {
    return [...new Set([...configured, ...extra, config.MOBILE_APP_SCHEME])];
  }

  const withTwins = configured.flatMap((value) => {
    try {
      const url = new URL(value);
      const loopback = ["localhost", "127.0.0.1"].map((hostname) => {
        const twin = new URL(value);
        twin.hostname = hostname;
        return twin.origin;
      });
      return [url.origin, ...loopback];
    } catch {
      return [value];
    }
  });

  return [...new Set([...withTwins, ...extra, config.MOBILE_APP_SCHEME])];
}
