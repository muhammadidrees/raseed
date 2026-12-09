/**
 * Web app manifest for one organization's Collect screens, so "Add to Home
 * Screen" gives a Raseed icon that opens straight on the collector grid,
 * full screen. Lives outside /c/ because browsers fetch it without the
 * sign-in cookie. Says nothing about the organization beyond its short name.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const slug = (await params).slug;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) return new Response("Not found", { status: 404 });
  const manifest = {
    id: `/c/${slug}`,
    name: "Raseed",
    short_name: "Raseed",
    description: "Dues, payments and receipts",
    start_url: `/c/${slug}`,
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [
      { src: "/icons/192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: {
      "content-type": "application/manifest+json",
      "cache-control": "public, max-age=3600",
    },
  });
}
