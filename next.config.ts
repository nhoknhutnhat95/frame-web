import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Required for the Docker runtime image: emits a self-contained server bundle.
  output: "standalone",
  reactCompiler: true,
  // Media is streamed through authenticated route handlers, never from /public,
  // so next/image optimisation is not involved in serving assets.
  images: { unoptimized: true },
  serverExternalPackages: ["mongodb"],
  // Next 16 blocks dev asset requests from origins it does not recognise.
  // Playwright drives the app on 127.0.0.1, so both spellings are listed.
  allowedDevOrigins: ["localhost", "127.0.0.1"],
  experimental: {
    // Chunk uploads stream a raw body; keep the App Router body limit out of the way.
    serverActions: { bodySizeLimit: "2mb" },
  },
};

export default nextConfig;
