// Makes the static export in out/ portable: every asset URL becomes relative to
// index.html, so the demo works from any folder or sub-path (a file share, a
// GitHub Pages project site, an artifact host) and not only from a domain root.
//
// Next.js writes absolute "/_next/..." URLs into the HTML and the Turbopack
// runtime. The runtime reads an optional TURBOPACK_CHUNK_BASE_PATH global, so we
// set it to the export's own _next folder and rewrite the HTML references.
// Keep it the literal relative string "./_next/": an absolute URL makes the
// runtime's chunk registration take a different path and the page never hydrates.
// CSS already uses relative url(../media/...) paths and needs no change.
// Verified by serving out/ from both "/" and a nested "/demo/realpass/" folder.
import { readFileSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const outDir = join(process.cwd(), "out");

// Accepting an invitation needs the HallTempo server, which the static preview
// doesn't have, so its page is left out of the export.
for (const f of ["invite", "reset"].flatMap((x) => [x, `${x}.html`, `${x}.txt`])) rmSync(join(outDir, "app", f), { recursive: true, force: true });
console.log("removed app/invite and app/reset (they need the server)");
const htmlFiles = readdirSync(outDir).filter((f) => f.endsWith(".html"));

const baseScript =
  '<script>window.TURBOPACK_CHUNK_BASE_PATH="./_next/";</script>';

for (const file of htmlFiles) {
  const path = join(outDir, file);
  let html = readFileSync(path, "utf8");
  if (html.includes("TURBOPACK_CHUNK_BASE_PATH")) continue;
  html = html
    // Asset URLs in tags and in the embedded React payload (where quotes are escaped).
    .replaceAll('"/_next/', '"./_next/')
    .replaceAll('"/icon.svg', '"./icon.svg')
    // Any other root-relative href/src (but not protocol-relative "//host" or the bare "/").
    .replace(/\b(href|src)="\/(?!\/)([^"]+)"/g, '$1="./$2"');
  html = html.replace(/<head>|<head [^>]*>/, (m) => m + baseScript);
  writeFileSync(path, html);
  console.log(`relativized ${file}`);
}
