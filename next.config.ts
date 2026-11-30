import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // sharp is a native module; keep it out of the server bundle.
  serverExternalPackages: ["sharp"],
  images: {
    // AVIF first (smallest), WebP fallback, original format for browsers supporting neither.
    formats: ["image/avif", "image/webp"],
    // Same widths as the Sharp variant pipeline, so both strategies can be compared 1:1.
    deviceSizes: [320, 480, 640, 768, 1024, 1280, 1600, 1920],
    imageSizes: [64, 128, 256],
    // Next 16 requires an explicit allowlist. Keep in sync with NEXT_QUALITIES in src/lib/image/config.ts.
    qualities: [50, 60, 75, 85, 90],
    // Sources are originals only (no query string): prevents double optimization of
    // already-transformed /images/x.jpg?w=… URLs and stops arbitrary-parameter abuse.
    localPatterns: [{ pathname: "/images/**", search: "" }],
    // 1 day. Files in uploads/ keep human-readable names and may be replaced by hand, so a very long
    // TTL would serve stale optimized copies. With content-hashed names in production, raise this to 30+ days.
    minimumCacheTTL: 60 * 60 * 24,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
