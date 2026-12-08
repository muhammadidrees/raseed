"use client";

import { useSearchParams } from "next/navigation";
import { Box, Button, Center, Container, Divider, Group, Paper, Stack, Text } from "@mantine/core";
import { IconPrinter } from "@tabler/icons-react";
import {
  KIND_LABEL,
  decodeReceipt,
  formatMoney,
  monthLabel,
  receiptNoLabel,
} from "@/lib/collection";

export function ReceiptView() {
  const params = useSearchParams();
  const d = decodeReceipt(params.get("d") ?? "");

  if (!d) {
    return (
      <Center h="100dvh">
        <Text c="dimmed">This receipt link is incomplete or broken.</Text>
      </Center>
    );
  }

  const when = new Date(d.t);
  const coveredTotal = d.c.reduce((a, c) => a + c[2], 0);
  const advance = d.a - coveredTotal;

  return (
    <Container size={460} py="xl" px="md">
      <Paper withBorder radius="lg" p="xl" shadow="sm">
        <Stack gap="md">
          <Group justify="space-between" align="flex-start">
            <Box>
              <Text fw={800} fz={20}>
                {d.b}
              </Text>
              <Text size="sm" c="dimmed">
                Payment receipt · رسید
              </Text>
            </Box>
            <Box ta="right">
              <Text fw={700}>{receiptNoLabel(d.n)}</Text>
              <Text size="sm" c="dimmed">
                {when.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
              </Text>
            </Box>
          </Group>

          <Paper bg="#e6f7ee" radius="md" p="md" ta="center">
            <Text c="#1b6b3c" fw={700}>
              ✓ Received
            </Text>
            <Text fz={34} fw={800}>
              {formatMoney(d.a, d.cur)}
            </Text>
            <Text size="sm" c="dimmed">
              {d.w} {d.u}
              {d.r ? ` · ${d.r}` : ""} · {d.m === "cash" ? "Cash" : "Bank transfer"}
            </Text>
          </Paper>

          <Stack gap={6}>
            {d.c.map(([m, k, amt], i) => (
              <Group key={i} justify="space-between">
                <Text size="sm">
                  {KIND_LABEL[k].icon} {KIND_LABEL[k].en} — {monthLabel(m)}
                </Text>
                <Text size="sm" fw={600}>
                  {formatMoney(amt, d.cur)}
                </Text>
              </Group>
            ))}
            {advance > 0 && (
              <Group justify="space-between">
                <Text size="sm">Advance (next months)</Text>
                <Text size="sm" fw={600}>
                  {formatMoney(advance, d.cur)}
                </Text>
              </Group>
            )}
          </Stack>

          <Divider />
          <Group justify="space-between">
            <Text fw={700}>{d.bal > 0 ? "Still remaining" : d.bal < 0 ? "Advance balance" : "Balance"}</Text>
            <Text fw={800} c={d.bal > 0 ? "red" : "green"}>
              {d.bal === 0 ? "Nil ✓" : formatMoney(Math.abs(d.bal), d.cur)}
            </Text>
          </Group>
        </Stack>
      </Paper>

      <Group justify="center" mt="lg" className="no-print">
        <Button variant="default" leftSection={<IconPrinter size={16} />} onClick={() => window.print()}>
          Print / Save PDF
        </Button>
      </Group>
      <Text ta="center" size="xs" c="dimmed" mt="md">
        Made with Raseed
      </Text>
    </Container>
  );
}
