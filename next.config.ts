import type { NextConfig } from "next";

/**
 * PassSmart is a fully client-side demo: all data is simulated in the browser,
 * so no server features (Cache Components, Partial Prefetching) are needed.
 *
 * `npm run build` produces a normal Next.js build for `next start` / Vercel.
 * `npm run build:static` sets PASSSMART_STATIC=1 and emits a portable static
 * site in `out/` (Cache Components is not supported with static export, which is
 * another reason it stays off).
 */
const isStaticExport = process.env.PASSSMART_STATIC === "1";

const nextConfig: NextConfig = {
  ...(isStaticExport ? { output: "export" as const } : {}),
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
