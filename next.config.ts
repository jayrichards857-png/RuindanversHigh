import type { NextConfig } from "next";

/**
 * Two builds:
 * - `npm run build` / `next start`: the full platform. API routes (route.api.ts)
 *   store every school in the SQLite database at DATABASE_PATH.
 * - `npm run build:static` (REALPASS_STATIC=1): a portable offline preview in
 *   `out/`. No server and no API: the three demo schools run in the browser and
 *   are saved in localStorage only. Real schools can't sign in there.
 */
const isStaticExport = process.env.REALPASS_STATIC === "1";

const nextConfig: NextConfig = {
  ...(isStaticExport ? { output: "export" as const } : {}),
  // Website links: "./pricing.html" in the static export (works from any folder),
  // "/pricing" when served by Next.js. Read by src/site/links.ts.
  env: { REALPASS_LINKS: isStaticExport ? "static" : "server" },
  // API route files are named route.api.ts so the static export (no server) leaves them out.
  pageExtensions: isStaticExport ? ["tsx", "ts", "jsx", "js"] : ["api.ts", "tsx", "ts", "jsx", "js"],
  images: { unoptimized: true },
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
