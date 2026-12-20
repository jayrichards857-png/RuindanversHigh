export type SitePath = "/" | "/platform" | "/how-it-works" | "/pricing" | "/request-demo" | "/demo";

const STATIC = process.env.REALPASS_LINKS === "static";

/**
 * Website links. The static export is a folder of flat files (index.html,
 * pricing.html, demo.html …) opened from any sub-path, so links are relative there.
 */
export function siteHref(path: SitePath, hash?: string): string {
  const h = hash ? `#${hash}` : "";
  if (!STATIC) return `${path}${h}`;
  return `${path === "/" ? "./index" : `.${path}`}.html${h}`;
}

/** Files in /public, e.g. "screens/teacher.jpg". */
export function assetHref(file: string): string {
  return STATIC ? `./${file}` : `/${file}`;
}

export const NAV: { path: SitePath; label: string }[] = [
  { path: "/platform", label: "Platform" },
  { path: "/how-it-works", label: "How it works" },
  { path: "/pricing", label: "Pricing" },
  { path: "/demo", label: "Interactive demo" },
];
