import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${process.env.RENTSATHI_API_URL || process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1"}/:path*` }];
  },
  // The owner and admin workspace used to be a separate app with its own sign-in page.
  async redirects() {
    return [{ source: "/login", destination: "/auth", permanent: false }];
  },
  // Never redirect "/x/" to "/x". Another app on the same localhost port (one with trailingSlash: true) can leave
  // the browser holding a cached permanent redirect "/x" → "/x/"; redirecting back would loop forever
  // (ERR_TOO_MANY_REDIRECTS). The API and pages answer either form instead.
  skipTrailingSlashRedirect: true,
  devIndicators: false,
  // The e2e stack builds into its own folder so it never disturbs a running `pnpm dev`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  transpilePackages: ["@rentsathi/shared", "geist"],
};

export default nextConfig;
