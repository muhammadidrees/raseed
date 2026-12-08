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
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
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
  type ChargeRule,
  type CollectConfig,
  type CollectState,
  type Unit,
} from "@/lib/collection";
import { useCollectStore } from "../useCollectStore";
import { shareHref } from "../CollectorScreen";

const ICONS = ["🏠", "🚗", "💧", "⚡", "🧹", "🛗", "🔒", "🌳", "🎓", "🚐", "🕌", "🤝", "💰", "🧾", "⏰"];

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
            <Title order={2}>{state.name}</Title>
            <Text size="sm" c="dimmed">
              Admin setup — the collector never sees this screen.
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
          <Tabs.Tab value="units">{state.config.unitWord}s</Tabs.Tab>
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

function IconPick({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Select
      w={76}
      data={ICONS.includes(value) ? ICONS : [value, ...ICONS]}
      value={value}
      allowDeselect={false}
      onChange={(v) => v && onChange(v)}
      styles={{ input: { fontSize: 20 }, option: { fontSize: 20 } }}
      aria-label="Icon"
    />
  );
}

// ---------------------------------------------------------------------------

function Rules({ state, update }: Props) {
  const c = state.config;
  const set = (patch: Partial<CollectConfig>) => update({ ...state, config: { ...c, ...patch } });
  const setRule = (i: number, rule: ChargeRule) => {
    const charges = [...c.charges];
    charges[i] = rule;
    set({ charges });
  };
  const money = { min: 0, thousandSeparator: true, prefix: `${c.currency} ` };

  return (
    <Stack maw={760}>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput label="Name" value={state.name} onChange={(e) => update({ ...state, name: e.currentTarget.value })} />
        <TextInput label="Currency" value={c.currency} onChange={(e) => set({ currency: e.currentTarget.value })} />
        <TextInput
          label="Who pays (word)"
          description="Flat, House, Shop, Member, Student…"
          value={c.unitWord}
          onChange={(e) => set({ unitWord: e.currentTarget.value })}
        />
        <TextInput
          label="Grouped by (word)"
          description="Floor, Block, Class… (collector picks this first)"
          value={c.groupWord}
          onChange={(e) => set({ groupWord: e.currentTarget.value })}
        />
        <TextInput
          label="First month to charge"
          description="YYYY-MM"
          defaultValue={c.startMonth}
          onBlur={(e) => {
            const v = e.currentTarget.value;
            if (/^\d{4}-\d{2}$/.test(v)) set({ startMonth: v });
          }}
        />
      </SimpleGrid>

      <Paper withBorder p="md" radius="md">
        <Text fw={600}>Categories</Text>
        <Text size="sm" c="dimmed" mb="xs">
          Kinds of {c.unitWord.toLowerCase()} that pay different amounts — e.g. Big / Small, Class 9 / Class 10.
        </Text>
        <Stack gap="xs">
          {c.categories.map((cat, i) => {
            const used = state.units.some((u) => u.categoryId === cat.id);
            return (
              <Group key={cat.id} wrap="nowrap">
                <TextInput
                  style={{ flex: 1 }}
                  value={cat.name}
                  onChange={(e) => {
                    const categories = [...c.categories];
                    categories[i] = { ...cat, name: e.currentTarget.value };
                    set({ categories });
                  }}
                />
                <ActionIcon
                  variant="subtle"
                  color="red"
                  disabled={used}
                  title={used ? "In use" : "Remove"}
                  onClick={() => set({ categories: c.categories.filter((x) => x.id !== cat.id) })}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
            );
          })}
          <Button
            variant="light"
            size="xs"
            w="fit-content"
            leftSection={<IconPlus size={14} />}
            onClick={() => set({ categories: [...c.categories, { id: `c${Date.now()}`, name: "New category" }] })}
          >
            Add category
          </Button>
        </Stack>
      </Paper>

      <Paper withBorder p="md" radius="md">
        <Text fw={600}>Monthly charges</Text>
        <Text size="sm" c="dimmed" mb="sm">
          Each charge shows as its own line on the receipt, with its icon.
        </Text>
        <Stack gap="md">
          {c.charges.map((r, i) => (
            <Paper key={r.id} withBorder p="sm" radius="md" bg="var(--mantine-color-gray-0)">
              <Group wrap="nowrap" mb="xs">
                <IconPick value={r.icon} onChange={(icon) => setRule(i, { ...r, icon })} />
                <TextInput
                  style={{ flex: 1 }}
                  value={r.name}
                  onChange={(e) => setRule(i, { ...r, name: e.currentTarget.value })}
                />
                <ActionIcon variant="subtle" color="red" onClick={() => set({ charges: c.charges.filter((x) => x.id !== r.id) })}>
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
              <SegmentedControl
                size="xs"
                mb="xs"
                value={r.kind}
                onChange={(kind) => {
                  const base = { id: r.id, name: r.name, icon: r.icon };
                  const amount = r.kind === "by_category" ? 0 : r.amount;
                  if (kind === "fixed") setRule(i, { ...base, kind, amount });
                  else if (kind === "per_count") setRule(i, { ...base, kind, amount, countLabel: "Count" });
                  else setRule(i, { ...base, kind: "by_category", amounts: {} });
                }}
                data={[
                  { value: "fixed", label: "Same for all" },
                  { value: "by_category", label: "By category" },
                  { value: "per_count", label: "× count per " + c.unitWord.toLowerCase() },
                ]}
              />
              {r.kind === "fixed" && (
                <NumberInput {...money} w={180} label="Amount per month" value={r.amount} onChange={(v) => setRule(i, { ...r, amount: Number(v) || 0 })} />
              )}
              {r.kind === "by_category" &&
                (c.categories.length === 0 ? (
                  <Text size="sm" c="orange">
                    Add categories above first.
                  </Text>
                ) : (
                  <Group>
                    {c.categories.map((cat) => (
                      <NumberInput
                        key={cat.id}
                        {...money}
                        w={170}
                        label={cat.name}
                        value={r.amounts[cat.id] ?? 0}
                        onChange={(v) => setRule(i, { ...r, amounts: { ...r.amounts, [cat.id]: Number(v) || 0 } })}
                      />
                    ))}
                  </Group>
                ))}
              {r.kind === "per_count" && (
                <Group>
                  <TextInput
                    w={170}
                    label="What is counted"
                    description="e.g. Cars, Children"
                    value={r.countLabel}
                    onChange={(e) => setRule(i, { ...r, countLabel: e.currentTarget.value })}
                  />
                  <NumberInput
                    {...money}
                    w={170}
                    label="Amount for each"
                    description="Set counts in the list"
                    value={r.amount}
                    onChange={(v) => setRule(i, { ...r, amount: Number(v) || 0 })}
                  />
                </Group>
              )}
            </Paper>
          ))}
          <Button
            variant="light"
            size="xs"
            w="fit-content"
            leftSection={<IconPlus size={14} />}
            onClick={() =>
              set({ charges: [...c.charges, { id: `r${Date.now()}`, name: "New charge", icon: "💰", kind: "fixed", amount: 0 }] })
            }
          >
            Add charge
          </Button>
        </Stack>
      </Paper>

      <Paper withBorder p="md" radius="md">
        <Group justify="space-between" mb="xs">
          <Text fw={600}>Late fee</Text>
          <Switch checked={c.lateFee.enabled} onChange={(e) => set({ lateFee: { ...c.lateFee, enabled: e.currentTarget.checked } })} />
        </Group>
        {c.lateFee.enabled && (
          <Group align="flex-end">
            <IconPick value={c.lateFee.icon} onChange={(icon) => set({ lateFee: { ...c.lateFee, icon } })} />
            <TextInput label="Name" w={160} value={c.lateFee.name} onChange={(e) => set({ lateFee: { ...c.lateFee, name: e.currentTarget.value } })} />
            <NumberInput {...money} w={150} label="Per late month" value={c.lateFee.amount} onChange={(v) => set({ lateFee: { ...c.lateFee, amount: Number(v) || 0 } })} />
            <NumberInput
              w={170}
              label="Late after day"
              description="Paid by this day = on time"
              min={1}
              max={28}
              value={c.lateFee.afterDay}
              onChange={(v) => set({ lateFee: { ...c.lateFee, afterDay: Math.min(28, Math.max(1, Number(v) || 1)) } })}
            />
          </Group>
        )}
      </Paper>
    </Stack>
  );
}

// ---------------------------------------------------------------------------

function Units({ state, update }: Props) {
  const c = state.config;
  const countRules = c.charges.filter((r) => r.kind === "per_count");
  const setUnit = (i: number, patch: Partial<Unit>) => {
    const units = [...state.units];
    units[i] = { ...units[i], ...patch };
    update({ ...state, units });
  };
  const catOptions = c.categories.map((x) => ({ value: x.id, label: x.name }));
  return (
    <Stack>
      <LayoutGenerator state={state} update={update} />
      <ScrollArea>
        <Table miw={760 + countRules.length * 90} verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{c.unitWord}</Table.Th>
              <Table.Th>{c.groupWord}</Table.Th>
              {catOptions.length > 0 && <Table.Th>Category</Table.Th>}
              {countRules.map((r) => (
                <Table.Th key={r.id}>
                  {r.icon} {r.kind === "per_count" ? r.countLabel : ""}
                </Table.Th>
              ))}
              <Table.Th>Name</Table.Th>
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
                {catOptions.length > 0 && (
                  <Table.Td w={160}>
                    <Select data={catOptions} value={u.categoryId ?? null} onChange={(v) => setUnit(i, { categoryId: v ?? undefined })} />
                  </Table.Td>
                )}
                {countRules.map((r) => (
                  <Table.Td key={r.id} w={90}>
                    <NumberInput
                      min={0}
                      max={99}
                      value={u.counts[r.id] ?? 0}
                      onChange={(v) => setUnit(i, { counts: { ...u.counts, [r.id]: Number(v) || 0 } })}
                    />
                  </Table.Td>
                ))}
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
              { id: `u${Date.now()}`, label: "New", categoryId: c.categories[0]?.id, counts: {} },
            ],
          })
        }
      >
        Add {c.unitWord.toLowerCase()}
      </Button>
    </Stack>
  );
}

// ---------------------------------------------------------------------------

/** Set up a whole floor-numbered building at once: 101–108, 201–208, … */
function LayoutGenerator({ state, update }: Props) {
  const c = state.config;
  const [floors, setFloors] = useState(9);
  const [perFloor, setPerFloor] = useState(8);
  // Start from the current pattern on the first group, so re-running keeps it.
  const [categoryAt, setCategoryAt] = useState<string[]>(() => {
    const first = state.units.filter((u) => u.group === state.units[0]?.group);
    return first.map((u) => u.categoryId ?? "");
  });
  const ids = c.categories.map((x) => x.id);
  const positions = Array.from({ length: perFloor }, (_, i) => categoryAt[i] ?? ids[0] ?? "");
  const catName = (id: string) => c.categories.find((x) => x.id === id)?.name ?? "—";
  const cycle = (i: number) => {
    if (ids.length === 0) return;
    const next = [...positions];
    next[i] = ids[(ids.indexOf(next[i]) + 1) % ids.length];
    setCategoryAt(next);
  };

  return (
    <Paper withBorder radius="md" p="md">
      <Text fw={600}>Numbered building layout</Text>
      <Text size="sm" c="dimmed" mb="sm">
        For buildings numbered by {c.groupWord.toLowerCase()}: creates {floors * perFloor} {c.unitWord.toLowerCase()}s,
        101–{floors}
        {String(perFloor).padStart(2, "0")}. Existing counts, names and numbers are kept.
      </Text>
      <Group align="flex-end" mb="sm">
        <NumberInput label={`${c.groupWord}s`} min={1} max={40} w={100} value={floors} onChange={(v) => setFloors(Math.max(1, Number(v) || 1))} />
        <NumberInput
          label={`${c.unitWord}s per ${c.groupWord.toLowerCase()}`}
          min={1}
          max={30}
          w={160}
          value={perFloor}
          onChange={(v) => setPerFloor(Math.max(1, Number(v) || 1))}
        />
      </Group>
      {ids.length > 1 && (
        <>
          <Text size="sm" mb={6}>
            Category of each position (tap to change) — same on every {c.groupWord.toLowerCase()}:
          </Text>
          <Group gap="xs" mb="md">
            {positions.map((cat, i) => (
              <Button key={i} size="xs" variant={cat === ids[0] ? "filled" : "light"} onClick={() => cycle(i)}>
                {`1${String(i + 1).padStart(2, "0")}`} · {catName(cat)}
              </Button>
            ))}
          </Group>
        </>
      )}
      <Button
        onClick={() => {
          const units = generateUnits({ floors, perFloor, categoryAt: positions, existing: state.units });
          const dropped = state.units.filter((u) => !units.some((x) => x.id === u.id));
          const withReceipts = dropped.filter((u) => state.payments.some((p) => p.unitId === u.id));
          if (withReceipts.length > 0) {
            alert(`Can't remove ${withReceipts.map((u) => u.label).join(", ")} — they have receipts.`);
            return;
          }
          if (!confirm(`Replace the list with ${units.length} ${c.unitWord.toLowerCase()}s?`)) return;
          update({ ...state, units });
        }}
      >
        Create {c.unitWord.toLowerCase()}s
      </Button>
    </Paper>
  );
}

// ---------------------------------------------------------------------------

function Records({ state, update }: Props) {
  const s = state.config;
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
    a.download = `${state.name.replace(/\s+/g, "-")}-receipts-${monthOf(now)}.csv`;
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
