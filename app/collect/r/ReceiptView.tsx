"use client";

import { useSearchParams } from "next/navigation";
import {
  Anchor,
  Box,
  Button,
  Center,
  Container,
  Divider,
  Group,
  Paper,
  Stack,
  Text,
} from "@mantine/core";
import { IconAlertTriangle, IconPrinter, IconShieldCheck } from "@tabler/icons-react";
import { decodeSharedReceipt, fingerprint, openSharedReceipt, type SharedReceipt } from "@/lib/collect/documents";
import { formatMoney, monthLabel } from "@/lib/collect/ledger";
import { OPENING_RULE_ID, receiptMethodName } from "@/lib/collect/types";

/**
 * Public receipt page — opens from WhatsApp on any phone, no login.
 * Renders ONLY the frozen snapshot (never live data) and re-checks its
 * fingerprint here in the reader's browser.
 * - /r/{token}: loaded from the server by short link (`receipt`), with its
 *   current status (CANCELLED shows even if it was cancelled after sending).
 * - /collect/r?d=…: the demo; everything is inside the link, status as sent.
 */
export function ReceiptView({ receipt }: { receipt?: SharedReceipt }) {
  const params = useSearchParams();
  const decoded = receipt ? openSharedReceipt(receipt) : decodeSharedReceipt(params.get("d") ?? "");

  if (!decoded) {
    return (
      <Center h="100dvh">
        <Text c="dimmed">This receipt link is incomplete or broken.</Text>
      </Center>
    );
  }
  const { snapshot: s, shared, verified } = decoded;
  const cancelled = shared.x;
  const when = new Date(s.issuedAt);

  return (
    <Container size={460} py="xl" px="md">
      <Paper withBorder radius="lg" p="xl" shadow="sm" pos="relative" style={{ overflow: "hidden" }}>
        {cancelled && (
          <Box
            style={{
              position: "absolute",
              top: 110,
              left: -40,
              right: -40,
              transform: "rotate(-14deg)",
              textAlign: "center",
              border: "4px solid #e03131",
              color: "#e03131",
              fontSize: 40,
              fontWeight: 900,
              letterSpacing: 6,
              background: "rgba(255,255,255,0.85)",
              zIndex: 2,
            }}
          >
            CANCELLED
          </Box>
        )}
        <Stack gap="md">
          <Group justify="space-between" align="flex-start" wrap="nowrap">
            <Box>
              <Text fw={800} fz={20}>
                {s.org}
              </Text>
              <Text size="sm" c="dimmed">
                Payment receipt · رسید
              </Text>
            </Box>
            <Box ta="right">
              <Text fw={700}>{s.no}</Text>
              <Text size="sm" c="dimmed">
                {when.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}{" "}
                {when.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
              </Text>
            </Box>
          </Group>

          <Paper bg="#e6f7ee" radius="md" p="md" ta="center">
            <Text c="#1b6b3c" fw={700}>
              ✓ Received
            </Text>
            <Text fz={34} fw={800}>
              {formatMoney(s.amount, s.currency)}
            </Text>
            <Text size="sm" c="dimmed">
              {s.unitWord} {s.unit}
              {s.resident ? ` · ${s.resident}` : ""} · {receiptMethodName(s)}
            </Text>
            <Text size="sm" c="dimmed">
              Collected by: {s.collectedBy}
            </Text>
          </Paper>

          <Stack gap={6}>
            {s.lines.map((l, i) => (
              <Group key={i} justify="space-between" wrap="nowrap">
                <Text size="sm">
                  {l.icon} {l.name} — {l.r === OPENING_RULE_ID ? "before start" : monthLabel(l.m)}
                </Text>
                <Text size="sm" fw={600}>
                  {formatMoney(l.amount, s.currency)}
                </Text>
              </Group>
            ))}
            {s.advance > 0 && (
              <Group justify="space-between">
                <Text size="sm">Advance (next months)</Text>
                <Text size="sm" fw={600}>
                  {formatMoney(s.advance, s.currency)}
                </Text>
              </Group>
            )}
          </Stack>

          <Divider />
          <Group justify="space-between">
            <Text fw={700}>{s.balanceAfter > 0 ? "Still remaining" : s.balanceAfter < 0 ? "Advance balance" : "Balance"}</Text>
            <Text fw={800} c={s.balanceAfter > 0 ? "red" : "green"}>
              {s.balanceAfter === 0 ? "Nil ✓" : formatMoney(Math.abs(s.balanceAfter), s.currency)}
            </Text>
          </Group>
          {s.paidUpTo && (
            <Group justify="space-between">
              <Text size="sm">Paid up to</Text>
              <Text size="sm" fw={700}>
                {monthLabel(s.paidUpTo, "long")}
              </Text>
            </Group>
          )}
          {cancelled && (
            <Text size="sm" c="red">
              Cancelled on {new Date(cancelled.at).toLocaleDateString("en-GB")}: {cancelled.reason}
            </Text>
          )}

          <Paper radius="md" p="sm" bg={verified ? "#f1f8f4" : "#fff0f0"}>
            <Group gap="xs" wrap="nowrap" align="flex-start">
              {verified ? <IconShieldCheck size={20} color="#2f9e5b" /> : <IconAlertTriangle size={20} color="#e03131" />}
              <Box>
                <Text size="sm" fw={700} c={verified ? "#1b6b3c" : "red"}>
                  {verified ? "Locked receipt — fingerprint matches" : "Warning: this receipt was changed after it was issued"}
                </Text>
                <Text size="xs" ff="monospace">
                  {fingerprint(shared.h)}
                </Text>
              </Box>
            </Group>
          </Paper>
        </Stack>
      </Paper>

      <Group justify="center" mt="lg" className="no-print">
        <Button variant="default" leftSection={<IconPrinter size={16} />} onClick={() => window.print()}>
          Print / Save PDF
        </Button>
      </Group>
      <Text ta="center" size="xs" c="dimmed" mt="md">
        Powered by{" "}
        <Anchor href="https://raseedhq.com" target="_blank" rel="noopener" inherit>
          raseedhq.com
        </Anchor>
      </Text>
    </Container>
  );
}
