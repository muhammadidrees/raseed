import { cache, Suspense } from "react";
import type { Metadata } from "next";
import { Center, Text } from "@mantine/core";
import { formatMoney } from "@/lib/collect/ledger";
import { collectStore } from "@/lib/collect/server/next";
import type { ReceiptSnapshot } from "@/lib/collect/types";
import { CollectTheme } from "../../collect/CollectTheme";
import { ReceiptView } from "../../collect/r/ReceiptView";

/**
 * Short public receipt link: raseedhq.com/r/{token}. The token is random
 * (≈58 bits), so links can't be guessed; the locked text and its fingerprint
 * come from the database and are re-checked in the reader's browser.
 */
export const dynamic = "force-dynamic";
export const preferredRegion = "dub1";

const load = cache(async (token: string) => {
  if (!/^[A-Za-z0-9]{10,40}$/.test(token)) return null;
  try {
    return await collectStore().receiptByToken(token);
  } catch (e) {
    console.error("[receipt link]", e);
    return null;
  }
});

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const r = await load((await params).token);
  if (!r) return { title: "Receipt — Raseed", robots: { index: false } };
  const s = JSON.parse(r.doc.snapshotText) as ReceiptSnapshot;
  // What WhatsApp shows in the link preview, before anyone opens it.
  const title = r.cancelled
    ? `Cancelled receipt ${s.no} — ${s.unitWord} ${s.unit}`
    : `✓ ${formatMoney(s.amount, s.currency)} received — ${s.unitWord} ${s.unit}`;
  const description = `${s.org} · Receipt ${s.no}`;
  return { title, description, robots: { index: false }, openGraph: { title, description, siteName: "Raseed" } };
}

export default async function ReceiptByTokenPage({ params }: { params: Promise<{ token: string }> }) {
  const r = await load((await params).token);
  return (
    <CollectTheme>
      {r ? (
        <Suspense>
          <ReceiptView receipt={{ s: r.doc.snapshotText, h: r.doc.contentHash, x: r.cancelled ?? undefined }} />
        </Suspense>
      ) : (
        <Center h="100dvh" p="md">
          <Text c="dimmed">This receipt link is incomplete or broken.</Text>
        </Center>
      )}
    </CollectTheme>
  );
}
