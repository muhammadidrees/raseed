"use client";

import { useSearchParams } from "next/navigation";
import {
  Anchor,
  Box,
  Center,
  Container,
  Divider,
  Group,
  Paper,
  Stack,
  Text,
} from "@mantine/core";
import { decodeStatement, type StatementSnapshot } from "@/lib/collect/documents";
import { formatMoney, monthLabel } from "@/lib/collect/ledger";
import { receiptMethodName } from "@/lib/collect/types";

/**
 * "How much do I owe?" — the payer's statement, opened from a WhatsApp
 * reminder. Server organizations pass it in (/s/{token}, worked out fresh);
 * the demo carries it inside the link (?d=).
 */
export function StatementView({ statement }: { statement?: StatementSnapshot }) {
  const params = useSearchParams();
  const s = statement ?? decodeStatement(params.get("d") ?? "");
  if (!s) {
    return (
      <Center h="100dvh">
        <Text c="dimmed">This statement link is incomplete or broken.</Text>
      </Center>
    );
  }
  const owes = s.balance > 0;
  return (
    <Container size={460} py="xl" px="md">
      <Paper withBorder radius="lg" p="xl" shadow="sm">
        <Stack gap="md">
          <Box>
            <Text fw={800} fz={20}>
              {s.org}
            </Text>
            <Text size="sm" c="dimmed">
              Statement · {s.unitWord} {s.unit}
              {s.resident ? ` · ${s.resident}` : ""}
            </Text>
            <Text size="xs" c="dimmed">
              As of {new Date(s.asOf).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}
            </Text>
          </Box>

          <Paper bg={owes ? "#ffe9e9" : "#e6f7ee"} radius="md" p="md" ta="center">
            <Text fw={700} c={owes ? "#a51d1d" : "#1b6b3c"}>
              {owes ? "Amount due" : s.balance < 0 ? "Advance paid" : "Nothing due ✓"}
            </Text>
            {s.balance !== 0 && (
              <Text fz={34} fw={800}>
                {formatMoney(Math.abs(s.balance), s.currency)}
              </Text>
            )}
            {s.paidUpTo && (
              <Text size="sm" c="dimmed">
                Paid up to {monthLabel(s.paidUpTo, "long")}
              </Text>
            )}
          </Paper>

          {s.due.length > 0 && (
            <Stack gap={6}>
              <Text fw={700} size="sm">
                Due
              </Text>
              {s.due.map((d, i) => (
                <Group key={i} justify="space-between" wrap="nowrap">
                  <Text size="sm">
                    {d.icon} {d.old ? d.name : `${d.name} — ${monthLabel(d.m)}`}
                  </Text>
                  <Text size="sm" fw={600}>
                    {formatMoney(d.amount, s.currency)}
                  </Text>
                </Group>
              ))}
            </Stack>
          )}

          {s.recent.length > 0 && (
            <>
              <Divider />
              <Text fw={700} size="sm">
                Recent receipts
              </Text>
              {s.recent.map((r) => (
                <Group key={r.no} justify="space-between">
                  <Text size="sm">
                    {r.no} · {new Date(r.at).toLocaleDateString("en-GB")} · {receiptMethodName({ mode: r.mode })}
                  </Text>
                  <Text size="sm" fw={600}>
                    {formatMoney(r.amount, s.currency)}
                  </Text>
                </Group>
              ))}
            </>
          )}
        </Stack>
      </Paper>
      <Text ta="center" size="xs" c="dimmed" mt="md">
        Powered by{" "}
        <Anchor href="https://raseedhq.com" target="_blank" rel="noopener" inherit>
          raseedhq.com
        </Anchor>
      </Text>
    </Container>
  );
}
