import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import "@fontsource-variable/inter";
import "@fontsource-variable/plus-jakarta-sans";
import "./globals.css";

export const metadata: Metadata = {
  title: "HallTempo — School movement management",
  description: "Digital hall passes with automatic bathroom approval, staff dashboards and privacy-conscious occupancy monitoring for schools.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0a1a3a",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Each response carries its own nonce for the Content-Security-Policy (src/proxy.api.ts),
  // so pages are made per request instead of once at build time. The static export has no server.
  if (process.env.REALPASS_LINKS === "server") await connection();
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full antialiased">{children}</body>
    </html>
  );
}
