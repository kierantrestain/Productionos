import type { NextConfig } from "next";
import { execSync } from "node:child_process";
import pkg from "./package.json";

/** Release identity, baked in at build time and reported by /api/health. */
function commitSha() {
  const fromEnv = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GIT_COMMIT_SHA;
  if (fromEnv) return fromEnv;
  try { return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return "unknown"; }
}

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  env: { APP_VERSION: pkg.version, APP_COMMIT_SHA: commitSha(), APP_BUILT_AT: new Date().toISOString() },
  // Docker image: a self-contained server (NEXT_OUTPUT=standalone is set by the Dockerfile).
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const } : {}),
  // Lets a dev server run beside a production build without overwriting it (local debugging only).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  serverExternalPackages: ["postgres"],
  experimental: { serverActions: { bodySizeLimit: "25mb" } },
  async headers() {
    // Forms can be embedded on any site; everything else refuses to be framed.
    const formHeaders = securityHeaders.filter((h) => h.key !== "X-Frame-Options");
    return [
      { source: "/((?!form/).*)", headers: securityHeaders },
      { source: "/form/:path*", headers: [...formHeaders, { key: "Content-Security-Policy", value: "frame-ancestors *" }] },
    ];
  },
};

export default nextConfig;
