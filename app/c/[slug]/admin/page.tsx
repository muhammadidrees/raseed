import { collectAppMetadata, collectViewport } from "../app-metadata";
import { OrgCollect } from "../OrgCollect";

export const viewport = collectViewport;
export const dynamic = "force-dynamic";
export const preferredRegion = "dub1";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  return collectAppMetadata((await params).slug, "Collect admin — Raseed");
}

export default async function OrgAdminPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <OrgCollect slug={slug} screen="admin" />;
}
