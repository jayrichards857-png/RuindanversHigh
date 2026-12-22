import type { NextConfig } from "next";
import { API_CSP, HEADERS } from "./src/server/security-headers";

/**
 * Two builds:
 * - `npm run build` / `next start`: the full platform. API routes (route.api.ts)
 *   store every school in the PostgreSQL database at DATABASE_URL.
 * - `npm run build:static` (REALPASS_STATIC=1): a portable offline preview in
 *   `out/`. No server and no API: the three demo schools run in the browser and
 *   are saved in localStorage only. Real schools can't sign in there.
 */
const isStaticExport = process.env.REALPASS_STATIC === "1";

const nextConfig: NextConfig = {
  // "standalone" is for the Dockerfile: a small folder with only what the server needs.
  ...(isStaticExport ? { output: "export" as const } : process.env.REALPASS_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  // Website links: "./pricing.html" in the static export (works from any folder),
  // "/pricing" when served by Next.js. Read by src/site/links.ts.
  env: { REALPASS_LINKS: isStaticExport ? "static" : "server" },
  // API route files are named route.api.ts so the static export (no server) leaves them out.
  pageExtensions: isStaticExport ? ["tsx", "ts", "jsx", "js"] : ["api.ts", "tsx", "ts", "jsx", "js"],
  images: { unoptimized: true },
  // Don't announce which framework this is.
  poweredByHeader: false,
  // The static export is only files; whoever hosts them sets the headers.
  ...(isStaticExport
    ? {}
    : {
        headers: async () => [
          { source: "/:path*", headers: Object.entries(HEADERS).map(([key, value]) => ({ key, value })) },
          { source: "/api/:path*", headers: [{ key: "Content-Security-Policy", value: API_CSP }] },
        ],
      }),
  devIndicators: false,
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
