"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Center,
  Container,
  Group,
  Loader,
  NumberInput,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import {
  IconArrowLeft,
  IconBrandWhatsapp,
  IconDownload,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import {
  formatMoney,
  generateUnits,
  monthBreakdown,
  monthLabel,
  monthOf,
  monthsBetween,
  paymentsCsv,
  receiptNoLabel,
  type CollectState,
  type Unit,
} from "@/lib/collection";
import { useCollectStore } from "../useCollectStore";
import { shareHref } from "../CollectorScreen";

export function SetupScreen() {
  const { state, update, reset } = useCollectStore();
  if (!state) {
    return (
      <Center h="100dvh">
        <Loader />
      </Center>
    );
  }
  return (
    <Container size="lg" py="lg">
      <Group justify="space-between" mb="md">
        <Group gap="sm">
          <ActionIcon component={Link} href="/collect" variant="subtle" size="lg" aria-label="Back">
            <IconArrowLeft size={20} />
          </ActionIcon>
          <Box>
            <Title order={2}>{state.settings.name}</Title>
            <Text size="sm" c="dimmed">
              Committee setup — the collector never sees this screen.
            </Text>
          </Box>
        </Group>
        <Button
          variant="subtle"
          color="red"
          size="xs"
          onClick={() => {
            if (confirm("Replace everything with the example building?")) reset();
          }}
        >
          Reset example data
        </Button>
      </Group>

      <Alert color="yellow" variant="light" mb="md">
        Prototype: data is saved in this browser only. The real version will store it online so
        nothing is lost if a phone is reset.
      </Alert>

      <Tabs defaultValue="records">
        <Tabs.List mb="md">
          <Tabs.Tab value="records">Records</Tabs.Tab>
          <Tabs.Tab value="rules">Charges & rules</Tabs.Tab>
          <Tabs.Tab value="units">{state.settings.unitWord}s</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="records">
          <Records state={state} update={update} />
        </Tabs.Panel>
        <Tabs.Panel value="rules">
          <Rules state={state} update={update} />
        </Tabs.Panel>
        <Tabs.Panel value="units">
          <Units state={state} update={update} />
        </Tabs.Panel>
      </Tabs>
    </Container>
  );
}

type Props = { state: CollectState; update: (s: CollectState) => void };

// ---------------------------------------------------------------------------

function Rules({ state, update }: Props) {
  const s = state.settings;
  const set = (patch: Partial<typeof s>) => update({ ...state, settings: { ...s, ...patch } });
  return (
    <Stack maw={640}>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput label="Building name" value={s.name} onChange={(e) => set({ name: e.currentTarget.value })} />
        <TextInput
          label="Collecting from (word)"
          description="Flat, House, Shop, Member…"
          value={s.unitWord}
          onChange={(e) => set({ unitWord: e.currentTarget.value })}
        />
        <TextInput
          label="First month to charge"
          description="YYYY-MM"
          value={s.startMonth}
          onChange={(e) => {
            const v = e.currentTarget.value;
            if (/^\d{4}-\d{2}$/.test(v)) set({ startMonth: v });
          }}
        />
        <TextInput label="Currency" value={s.currency} onChange={(e) => set({ currency: e.currentTarget.value })} />
      </SimpleGrid>

      <Paper withBorder p="md" radius="md">
        <Text fw={600} mb="xs">
          🏠 Monthly maintenance by {s.unitWord.toLowerCase()} type
        </Text>
        <Stack gap="xs">
          {s.unitTypes.map((t, i) => (
            <Group key={t.id} wrap="nowrap">
              <TextInput
                style={{ flex: 1 }}
                value={t.name}
                onChange={(e) => {
                  const unitTypes = [...s.unitTypes];
                  unitTypes[i] = { ...t, name: e.currentTarget.value };
                  set({ unitTypes });
                }}
              />
              <NumberInput
                w={140}
                min={0}
                thousandSeparator
                prefix={`${s.currency} `}
                value={t.amount}
                onChange={(v) => {
                  const unitTypes = [...s.unitTypes];
                  unitTypes[i] = { ...t, amount: Number(v) || 0 };
                  set({ unitTypes });
                }}
              />
              <ActionIcon
                variant="subtle"
                color="red"
                disabled={state.units.some((u) => u.typeId === t.id)}
                title={state.units.some((u) => u.typeId === t.id) ? "In use" : "Remove"}
                onClick={() => set({ unitTypes: s.unitTypes.filter((x) => x.id !== t.id) })}
              >
                <IconTrash size={16} />
              </ActionIcon>
            </Group>
          ))}
          <Button
            variant="light"
            size="xs"
            leftSection={<IconPlus size={14} />}
            w="fit-content"
            onClick={() =>
              set({
                unitTypes: [...s.unitTypes, { id: `t${Date.now()}`, name: "New type", amount: 0 }],
              })
            }
          >
            Add type
          </Button>
        </Stack>
      </Paper>

      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        <NumberInput
          label="🚗 Parking per car / month"
          min={0}
          thousandSeparator
          prefix={`${s.currency} `}
          value={s.parkingPerCar}
          onChange={(v) => set({ parkingPerCar: Number(v) || 0 })}
        />
        <NumberInput
          label="⏰ Late fee per month"
          description="0 = no late fee"
          min={0}
          thousandSeparator
          prefix={`${s.currency} `}
          value={s.lateFee}
          onChange={(v) => set({ lateFee: Number(v) || 0 })}
        />
        <NumberInput
          label="Late after day"
          description="Paid on or before this day = on time"
          min={1}
          max={28}
          value={s.dueDay}
          onChange={(v) => set({ dueDay: Math.min(28, Math.max(1, Number(v) || 1)) })}
        />
      </SimpleGrid>
    </Stack>
  );
}

// ---------------------------------------------------------------------------

function Units({ state, update }: Props) {
  const s = state.settings;
  const setUnit = (i: number, patch: Partial<Unit>) => {
    const units = [...state.units];
    units[i] = { ...units[i], ...patch };
    update({ ...state, units });
  };
  const typeOptions = s.unitTypes.map((t) => ({ value: t.id, label: `${t.name} (${formatMoney(t.amount, s.currency)})` }));
  return (
    <Stack>
      <LayoutGenerator state={state} update={update} />
      <ScrollArea>
        <Table miw={720} verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{s.unitWord}</Table.Th>
              <Table.Th>Floor</Table.Th>
              <Table.Th>Type</Table.Th>
              <Table.Th>Cars</Table.Th>
              <Table.Th>Resident</Table.Th>
              <Table.Th>WhatsApp number</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {state.units.map((u, i) => (
              <Table.Tr key={u.id}>
                <Table.Td w={90}>
                  <TextInput value={u.label} onChange={(e) => setUnit(i, { label: e.currentTarget.value })} />
                </Table.Td>
                <Table.Td w={70}>
                  <TextInput value={u.group ?? ""} onChange={(e) => setUnit(i, { group: e.currentTarget.value })} />
                </Table.Td>
                <Table.Td w={220}>
                  <Select data={typeOptions} value={u.typeId} allowDeselect={false} onChange={(v) => v && setUnit(i, { typeId: v })} />
                </Table.Td>
                <Table.Td w={90}>
                  <NumberInput min={0} max={9} value={u.parking} onChange={(v) => setUnit(i, { parking: Number(v) || 0 })} />
                </Table.Td>
                <Table.Td>
                  <TextInput value={u.residentName ?? ""} placeholder="Optional" onChange={(e) => setUnit(i, { residentName: e.currentTarget.value })} />
                </Table.Td>
                <Table.Td>
                  <TextInput value={u.phone ?? ""} placeholder="923001234567" onChange={(e) => setUnit(i, { phone: e.currentTarget.value })} />
                </Table.Td>
                <Table.Td w={40}>
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    disabled={state.payments.some((p) => p.unitId === u.id)}
                    title={state.payments.some((p) => p.unitId === u.id) ? "Has receipts — can't remove" : "Remove"}
                    onClick={() => update({ ...state, units: state.units.filter((x) => x.id !== u.id) })}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
      <Button
        variant="light"
        leftSection={<IconPlus size={16} />}
        w="fit-content"
        onClick={() =>
          update({
            ...state,
            units: [
              ...state.units,
              { id: `u${Date.now()}`, label: "New", typeId: s.unitTypes[0]?.id ?? "", parking: 0 },
            ],
          })
        }
      >
        Add {s.unitWord.toLowerCase()}
      </Button>
    </Stack>
  );
}

// ---------------------------------------------------------------------------

/** Set up a whole floor-numbered building at once: 101–108, 201–208, … */
function LayoutGenerator({ state, update }: Props) {
  const s = state.settings;
  const [floors, setFloors] = useState(9);
  const [perFloor, setPerFloor] = useState(8);
  const [typeAt, setTypeAt] = useState<string[]>(() =>
    Array.from({ length: 8 }, (_, i) => (i === 3 || i === 4 ? "small" : "big")),
  );
  const typeName = (id: string) => s.unitTypes.find((t) => t.id === id)?.name ?? "?";
  const cycle = (i: number) => {
    const ids = s.unitTypes.map((t) => t.id);
    const next = [...typeAt];
    next[i] = ids[(ids.indexOf(next[i]) + 1) % ids.length];
    setTypeAt(next);
  };
  const positions = Array.from({ length: perFloor }, (_, i) => typeAt[i] ?? s.unitTypes[0]?.id ?? "");
  const example = (p: number) => `1${String(p).padStart(2, "0")}`;

  return (
    <Paper withBorder radius="md" p="md">
      <Text fw={600}>Building layout</Text>
      <Text size="sm" c="dimmed" mb="sm">
        Creates {floors * perFloor} {s.unitWord.toLowerCase()}s numbered 101–{floors}
        {String(perFloor).padStart(2, "0")}. Existing cars, names and numbers are kept.
      </Text>
      <Group align="flex-end" mb="sm">
        <NumberInput label="Floors" min={1} max={40} w={100} value={floors} onChange={(v) => setFloors(Math.max(1, Number(v) || 1))} />
        <NumberInput
          label={`${s.unitWord}s per floor`}
          min={1}
          max={30}
          w={140}
          value={perFloor}
          onChange={(v) => setPerFloor(Math.max(1, Number(v) || 1))}
        />
      </Group>
      <Text size="sm" mb={6}>
        Type of each position (tap to change) — same on every floor:
      </Text>
      <Group gap="xs" mb="md">
        {positions.map((t, i) => (
          <Button
            key={i}
            size="xs"
            variant={t === s.unitTypes[0]?.id ? "light" : "filled"}
            onClick={() => cycle(i)}
            title={typeName(t)}
          >
            {example(i + 1)} · {typeName(t)}
          </Button>
        ))}
      </Group>
      <Button
        onClick={() => {
          const units = generateUnits({ floors, perFloor, typeAt: positions, existing: state.units });
          const dropped = state.units.filter((u) => !units.some((x) => x.id === u.id));
          const withReceipts = dropped.filter((u) => state.payments.some((p) => p.unitId === u.id));
          if (withReceipts.length > 0) {
            alert(`Can't remove ${withReceipts.map((u) => u.label).join(", ")} — they have receipts.`);
            return;
          }
          if (!confirm(`Replace the ${s.unitWord.toLowerCase()} list with ${units.length} ${s.unitWord.toLowerCase()}s?`)) return;
          update({ ...state, units });
        }}
      >
        Create {s.unitWord.toLowerCase()}s
      </Button>
    </Paper>
  );
}

// ---------------------------------------------------------------------------

function Records({ state, update }: Props) {
  const s = state.settings;
  const now = new Date();
  const months = monthsBetween(s.startMonth, monthOf(now));
  const grid = useMemo(
    () => state.units.map((u) => ({ u, b: monthBreakdown(u, state, new Date()) })),
    [state],
  );
  const totalCollected = state.payments
    .filter((p) => !p.voided && monthOf(new Date(p.at)) === monthOf(now))
    .reduce((a, p) => a + p.amount, 0);
  const totalOutstanding = grid.reduce(
    (a, { b }) => a + Object.values(b).reduce((x, m) => x + m.due, 0),
    0,
  );

  const exportCsv = () => {
    const blob = new Blob(["﻿" + paymentsCsv(state)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${s.name.replace(/\s+/g, "-")}-receipts-${monthOf(now)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleWaive = (unitId: string, m: string) => {
    const key = `${unitId}|${m}`;
    const waived = state.waivedLateFees.includes(key);
    if (!confirm(waived ? "Charge this late fee again?" : "Waive this late fee?")) return;
    update({
      ...state,
      waivedLateFees: waived ? state.waivedLateFees.filter((k) => k !== key) : [...state.waivedLateFees, key],
    });
  };

  return (
    <Stack>
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        <Paper withBorder p="md" radius="md">
          <Text size="sm" c="dimmed">
            Collected in {monthLabel(monthOf(now), "long")}
          </Text>
          <Text fz={26} fw={800}>
            {formatMoney(totalCollected, s.currency)}
          </Text>
        </Paper>
        <Paper withBorder p="md" radius="md">
          <Text size="sm" c="dimmed">
            Still outstanding (all months)
          </Text>
          <Text fz={26} fw={800} c="red">
            {formatMoney(totalOutstanding, s.currency)}
          </Text>
        </Paper>
        <Paper withBorder p="md" radius="md">
          <Text size="sm" c="dimmed" mb={6}>
            For your Excel sheet
          </Text>
          <Button leftSection={<IconDownload size={16} />} onClick={exportCsv} fullWidth>
            Export CSV
          </Button>
        </Paper>
      </SimpleGrid>

      <Paper withBorder radius="md" p="sm">
        <Text fw={600} mb="xs">
          Who has paid
        </Text>
        <ScrollArea>
          <Table miw={120 + months.length * 120} withColumnBorders>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{s.unitWord}</Table.Th>
                {months.map((m) => (
                  <Table.Th key={m}>{monthLabel(m)}</Table.Th>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {grid.map(({ u, b }) => (
                <Table.Tr key={u.id}>
                  <Table.Td fw={700}>{u.label}</Table.Td>
                  {months.map((m) => {
                    const c = b[m];
                    const waived = state.waivedLateFees.includes(`${u.id}|${m}`);
                    const bg = c.due === 0 ? "#e6f7ee" : c.due < c.charged ? "#fff4e0" : "#ffe9e9";
                    return (
                      <Table.Td key={m} style={{ background: bg }}>
                        <Group gap={4} wrap="nowrap" justify="space-between">
                          <Text size="sm" fw={600}>
                            {c.due === 0 ? "✓" : formatMoney(c.due, s.currency)}
                          </Text>
                          {(c.lateDue || waived) && (
                            <Badge
                              size="xs"
                              variant={waived ? "outline" : "light"}
                              color={waived ? "gray" : "orange"}
                              style={{ cursor: "pointer" }}
                              onClick={() => toggleWaive(u.id, m)}
                              title={waived ? "Late fee waived — click to charge again" : "Click to waive late fee"}
                            >
                              {waived ? "⏰ waived" : "⏰ waive"}
                            </Badge>
                          )}
                        </Group>
                      </Table.Td>
                    );
                  })}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Paper>

      <Paper withBorder radius="md" p="sm">
        <Text fw={600} mb="xs">
          Receipts
        </Text>
        <ScrollArea h={360}>
          <Table verticalSpacing={6} miw={640}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>No.</Table.Th>
                <Table.Th>Date</Table.Th>
                <Table.Th>{s.unitWord}</Table.Th>
                <Table.Th>Amount</Table.Th>
                <Table.Th>Mode</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {[...state.payments]
                .sort((a, b) => b.receiptNo - a.receiptNo)
                .map((p) => (
                  <Table.Tr key={p.id} style={{ opacity: p.voided ? 0.45 : 1 }}>
                    <Table.Td>
                      {receiptNoLabel(p.receiptNo)}
                      {p.voided && (
                        <Badge ml={6} size="xs" color="gray">
                          cancelled
                        </Badge>
                      )}
                    </Table.Td>
                    <Table.Td>{new Date(p.at).toLocaleDateString("en-GB")}</Table.Td>
                    <Table.Td>{state.units.find((u) => u.id === p.unitId)?.label}</Table.Td>
                    <Table.Td>{formatMoney(p.amount, s.currency)}</Table.Td>
                    <Table.Td>{p.mode === "cash" ? "Cash" : "Bank"}</Table.Td>
                    <Table.Td>
                      <Group gap={4} justify="flex-end" wrap="nowrap">
                        {!p.voided && (
                          <>
                            <ActionIcon
                              component="a"
                              href={shareHref(state, p)}
                              target="_blank"
                              rel="noopener"
                              variant="subtle"
                              color="green"
                              aria-label="Send on WhatsApp"
                            >
                              <IconBrandWhatsapp size={16} />
                            </ActionIcon>
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              color="red"
                              onClick={() => {
                                if (!confirm(`Cancel ${receiptNoLabel(p.receiptNo)}? The money will show as unpaid again.`)) return;
                                update({
                                  ...state,
                                  payments: state.payments.map((x) => (x.id === p.id ? { ...x, voided: true } : x)),
                                });
                              }}
                            >
                              Cancel
                            </Button>
                          </>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      </Paper>
    </Stack>
  );
}
