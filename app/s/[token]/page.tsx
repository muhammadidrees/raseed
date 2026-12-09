import type { Metadata } from "next";
import { Center, Text } from "@mantine/core";
import { cache, Suspense } from "react";
import { CollectTheme } from "@/app/collect/CollectTheme";
import { StatementView } from "@/app/collect/s/StatementView";
import { formatMoney } from "@/lib/collect/ledger";
import { statementByToken } from "@/lib/collect/server/api";
import { collectStore } from "@/lib/collect/server/next";

/**
 * Short public statement link from a WhatsApp reminder: raseedhq.com/s/{token}.
 * Shows what the flat owes right now (worked out on every visit).
 */
export const dynamic = "force-dynamic";
export const preferredRegion = "dub1";

const load = cache(async (token: string) => {
  if (!/^[A-Za-z0-9]{10,40}$/.test(token)) return null;
  try {
    return await statementByToken(collectStore(), token);
  } catch (e) {
    console.error("[statement link]", e);
    return null;
  }
});

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const s = await load((await params).token);
  if (!s) return { title: "Statement — Raseed", robots: { index: false } };
  // What WhatsApp shows in the link preview.
  const title =
    s.balance > 0
      ? `${s.unitWord} ${s.unit} — ${formatMoney(s.balance, s.currency)} due`
      : `${s.unitWord} ${s.unit} — nothing due ✓`;
  const description = `${s.org} · Statement`;
  return { title, description, robots: { index: false }, openGraph: { title, description, siteName: "Raseed" } };
}

export default async function StatementByTokenPage({ params }: { params: Promise<{ token: string }> }) {
  const s = await load((await params).token);
  return (
    <CollectTheme>
      {s ? (
        <Suspense>
          <StatementView statement={s} />
        </Suspense>
      ) : (
        <Center h="100dvh" p="md">
          <Text c="dimmed">This statement link is incomplete or broken.</Text>
        </Center>
      )}
    </CollectTheme>
  );
}
