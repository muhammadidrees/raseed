import type { Metadata, Viewport } from "next";

/**
 * Makes an organization's Collect screens installable: "Add to Home Screen"
 * gives a Raseed icon that opens full screen on the collector grid.
 */
export function collectAppMetadata(slug: string, title: string): Metadata {
  const clean = slug.trim().toLowerCase();
  return {
    title,
    robots: { index: false },
    manifest: `/manifest/${encodeURIComponent(clean)}`,
    icons: { apple: "/icons/apple-180.png" },
    appleWebApp: { capable: true, title: "Raseed", statusBarStyle: "default" },
  };
}

export const collectViewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: "#ffffff",
};
