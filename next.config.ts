import type { NextConfig } from "next";
import { parseOriginList } from "./src/lib/origins";

/**
 * Origins allowed to request dev-only assets.
 *
 * The LAN address is read from the same URLs the app is configured with, so a
 * phone or emulator on the network works without anyone editing this file, and
 * any further name the installation answers to comes from the same variable
 * the auth endpoints trust.
 */
function devOrigins(): string[] {
  // Read raw rather than through `env()`: this file is evaluated before the
  // app, and by tooling that never boots it.
  const extra = parseOriginList(process.env.EXTRA_TRUSTED_ORIGINS);

  const configured = [process.env.PUBLIC_APP_URL, process.env.BETTER_AUTH_URL, ...extra];
  const hosts = configured.flatMap((value) => {
    if (!value) return [];
    try {
      return [new URL(value).hostname];
    } catch {
      return [];
    }
  });

  // Playwright drives the app on 127.0.0.1, so both loopback spellings stay.
  return [...new Set(["localhost", "127.0.0.1", ...hosts])];
}

const nextConfig: NextConfig = {
  // The Docker build sets BUILD_STANDALONE=1 to emit a self-contained server
  // bundle. Left off elsewhere so `next start` works without warnings.
  output: process.env.BUILD_STANDALONE === "1" ? "standalone" : undefined,
  reactCompiler: true,
  // Media is streamed through authenticated route handlers, never from /public,
  // so next/image optimisation is not involved in serving assets.
  images: { unoptimized: true },
  // Loaded by Node at runtime rather than bundled: these reach for dynamic
  // requires and native bindings that a bundler cannot statically resolve.
  serverExternalPackages: ["mongodb", "file-type"],
  // Next 16 blocks dev asset requests from origins it does not recognise.
  allowedDevOrigins: devOrigins(),
  // The default bottom-left indicator sits exactly on the account button at the
  // foot of the rail, swallowing its clicks in development.
  devIndicators: { position: "bottom-right" },
  experimental: {
    // Chunk uploads stream a raw body; keep the App Router body limit out of the way.
    serverActions: { bodySizeLimit: "2mb" },
  },
};

export default nextConfig;
