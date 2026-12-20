import type { NextConfig } from "next";

/**
 * RealPass is a fully client-side demo: all data is simulated in the browser,
 * so no server features (Cache Components, Partial Prefetching) are needed.
 *
 * `npm run build` produces a normal Next.js build for `next start` / Vercel.
 * `npm run build:static` sets REALPASS_STATIC=1 and emits a portable static
 * site in `out/` (Cache Components is not supported with static export, which is
 * another reason it stays off).
 */
const isStaticExport = process.env.REALPASS_STATIC === "1";

const nextConfig: NextConfig = {
  ...(isStaticExport ? { output: "export" as const } : {}),
  // Website links: "./pricing.html" in the static export (works from any folder),
  // "/pricing" when served by Next.js. Read by src/site/links.ts.
  env: { REALPASS_LINKS: isStaticExport ? "static" : "server" },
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
