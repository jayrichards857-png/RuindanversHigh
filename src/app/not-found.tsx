import { siteHref } from "@/site/links";

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center bg-canvas px-4">
      <div className="w-full max-w-md rounded-2xl border border-line bg-white p-6 text-center shadow-sm">
        <h1 className="font-display text-xl font-bold text-ink">Page not found</h1>
        <p className="mt-2 text-sm text-ink-2">This page doesn&apos;t exist, or it has moved.</p>
        <a href={siteHref("/")} className="mt-4 inline-block text-sm font-semibold text-brand-700 hover:underline">
          Go to the HallTempo website
        </a>
      </div>
    </main>
  );
}
