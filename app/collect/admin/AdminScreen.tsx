"use client";

import { useEffect, useMemo, useState } from "react";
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
  Modal,
  NumberInput,
  Paper,
  Radio,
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
  IconCheck,
  IconDownload,
  IconPlus,
  IconPrinter,
  IconShieldCheck,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { fingerprint } from "@/lib/collect/documents";
import {
  formatAmount,
  formatMoney,
  generateUnits,
  monthLabel,
  monthOf,
  type ReceiptRecord,
  type UnitStatus,
} from "@/lib/collect/ledger";
import { receiptMessage, reminderMessage, whatsappHref } from "@/lib/collect/messages";
import { isAdminRole, type ChargeRule, type CollectConfig, type Unit } from "@/lib/collect/types";
import { useCollect, useLoad } from "../CollectProvider";
import { DemoBar, Muted, downloadText, monthTitle } from "../shared";

export function AdminScreen() {
  const { session } = useCollect();
  const [tab, setTab] = useState<string | null>("overview");

  if (!session) {
    return (
      <Center h="100dvh">
        <Loader />
      </Center>
    );
  }
  if (!isAdminRole(session.member.role)) {
    return (
      <>
        <DemoBar />
        <Center h="80dvh" p="md">
          <Stack align="center">
            <Text>Only the committee / treasurer can open this.</Text>
            <Button component={Link} href="/collect">
              Back
            </Button>
          </Stack>
        </Center>
      </>
    );
  }

  return (
    <>
      <DemoBar />
      <Container size="lg" py="md" px="sm">
        <Group justify="space-between" mb="md" className="no-print" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <ActionIcon component={Link} href="/collect" variant="subtle" size="lg" aria-label="Collector screen">
              <IconArrowLeft size={20} />
            </ActionIcon>
            <Box>
              <Title order={3}>{session.org.name}</Title>
              <Muted>Admin · {session.member.name}</Muted>
            </Box>
          </Group>
        </Group>

        <Tabs value={tab} onChange={setTab} keepMounted={false}>
          <ScrollArea type="never" className="no-print">
            <Tabs.List mb="md" style={{ flexWrap: "nowrap" }}>
              <Tabs.Tab value="overview">Overview</Tabs.Tab>
              <Tabs.Tab value="owing">Who owes</Tabs.Tab>
              <Tabs.Tab value="receipts">Receipts</Tabs.Tab>
              <Tabs.Tab value="rules">Rules</Tabs.Tab>
              <Tabs.Tab value="units">Flats</Tabs.Tab>
            </Tabs.List>
          </ScrollArea>
          <Tabs.Panel value="overview">
            <Overview />
          </Tabs.Panel>
          <Tabs.Panel value="owing">
            <Owing />
          </Tabs.Panel>
          <Tabs.Panel value="receipts">
            <Receipts />
          </Tabs.Panel>
          <Tabs.Panel value="rules">
            <Rules />
          </Tabs.Panel>
          <Tabs.Panel value="units">
            <Units />
          </Tabs.Panel>
        </Tabs>
      </Container>
    </>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <Paper withBorder p="md" radius="md">
      <Muted>{label}</Muted>
      <Text fz={24} fw={800} c={color}>
        {value}
      </Text>
    </Paper>
  );
}

// ---------------------------------------------------------------------------
// Overview: money, cash with collectors, things waiting for a decision
// ---------------------------------------------------------------------------

function Overview() {
  const { backend, run } = useCollect();
  const d = useLoad((b) => b.dashboard());
  const settings = useLoad((b) => b.settings());
  const check = useLoad((b) => b.verifyLedger());
  if (!d || !settings) return <Loader />;
  const cur = settings.config.currency;
  const m = (n: number) => formatMoney(n, cur);

  return (
    <Stack>
      <SimpleGrid cols={{ base: 2, sm: 4 }}>
        <Stat label={`Collected · ${monthLabel(d.month)}`} value={m(d.collected)} color="green" />
        <Stat label="Charged this month" value={m(d.expected)} />
        <Stat label="Outstanding (all months)" value={m(d.outstanding)} color="red" />
        <Stat label={`${settings.config.unitWord}s fully paid`} value={`${d.unitsClear} / ${d.unitsTotal}`} />
      </SimpleGrid>
      <Muted>
        This month: cash {m(d.collectedCash)} · bank {m(d.collectedBank)}
      </Muted>

      <Paper withBorder radius="md" p="md">
        <Text fw={700} mb="xs">
          💵 Cash with collectors
        </Text>
        <Stack gap="xs">
          {d.collectors.map((c) => (
            <Group key={c.member.id} justify="space-between" wrap="nowrap">
              <Box style={{ minWidth: 0 }}>
                <Text fw={600}>
                  {c.member.name} ·{" "}
                  <Text span fw={800} style={{ whiteSpace: "nowrap" }}>
                    {m(c.cashInHand)}
                  </Text>
                </Text>
                <Muted>
                  {c.lastHandover ? `Last handover ${new Date(c.lastHandover).toLocaleDateString("en-GB")}` : "No handover yet"}
                </Muted>
              </Box>
              <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
                <Button
                  size="xs"
                  disabled={c.cashInHand <= 0}
                  onClick={() => {
                    const v = prompt(`Cash received from ${c.member.name}:`, String(c.cashInHand));
                    if (v === null) return;
                    void run(() => backend.confirmHandover(c.member.id, Number(v.replace(/[^\d]/g, ""))));
                  }}
                >
                  Received
                </Button>
              </Group>
            </Group>
          ))}
          {d.collectors.length === 0 && <Muted>No collectors yet.</Muted>}
        </Stack>
      </Paper>

      {d.pending.length > 0 && (
        <Paper withBorder radius="md" p="md" style={{ borderColor: "#868e96" }}>
          <Text fw={700} mb={4}>
            🏦 Bank transfers to check
          </Text>
          <Muted>Reported by a collector. Check your bank app, then confirm — the receipt is issued only then.</Muted>
          <Stack gap="xs" mt="sm">
            {d.pending.map(({ payment: p, unitLabel, recordedBy }) => (
              <Group key={p.id} justify="space-between" wrap="nowrap">
                <Text size="sm">
                  {settings.config.unitWord} {unitLabel} · {m(p.amount)} · {recordedBy} ·{" "}
                  {new Date(p.at).toLocaleDateString("en-GB")}
                </Text>
                <Group gap={6} wrap="nowrap">
                  <Button size="xs" color="green" leftSection={<IconCheck size={14} />} onClick={() => void run(() => backend.confirmPayment(p.id))}>
                    In bank
                  </Button>
                  <Button
                    size="xs"
                    variant="light"
                    color="red"
                    onClick={() => {
                      const reason = prompt("Why is it rejected? (e.g. not in the bank statement)");
                      if (reason) void run(() => backend.rejectPayment(p.id, reason));
                    }}
                  >
                    Not received
                  </Button>
                </Group>
              </Group>
            ))}
          </Stack>
        </Paper>
      )}

      {d.lateFees.length > 0 && (
        <Paper withBorder radius="md" p="md" style={{ borderColor: "#f08c00" }}>
          <Group justify="space-between" mb={4}>
            <Text fw={700}>⏰ Late fees to review ({d.lateFees.length})</Text>
            <Button
              size="xs"
              color="orange"
              onClick={() =>
                void run(() => backend.decideLateFees(d.lateFees.map((c) => ({ unitId: c.unitId, month: c.month, apply: true }))))
              }
            >
              Apply all
            </Button>
          </Group>
          <Muted>Not paid in full by the {settings.config.lateFee.afterDay}th. Nobody owes a late fee until you apply it.</Muted>
          <Stack gap={6} mt="sm">
            {d.lateFees.map((c) => (
              <Group key={`${c.unitId}|${c.month}`} justify="space-between" wrap="nowrap">
                <Text size="sm">
                  {settings.config.unitWord} {c.unitLabel} · {monthLabel(c.month)} · owed {m(c.owedAtDeadline)} on the due day
                </Text>
                <Group gap={6} wrap="nowrap">
                  <Button size="compact-xs" color="orange" onClick={() => void run(() => backend.decideLateFees([{ unitId: c.unitId, month: c.month, apply: true }]))}>
                    Apply {formatAmount(c.amount)}
                  </Button>
                  <Button size="compact-xs" variant="default" onClick={() => void run(() => backend.decideLateFees([{ unitId: c.unitId, month: c.month, apply: false }]))}>
                    Skip
                  </Button>
                </Group>
              </Group>
            ))}
          </Stack>
        </Paper>
      )}

      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Paper withBorder radius="md" p="md">
          <Text fw={700} mb={4}>
            📊 For your Excel sheet
          </Text>
          <Muted>One row per receipt, one column per charge. Opens directly in Excel.</Muted>
          <Button
            mt="sm"
            leftSection={<IconDownload size={16} />}
            onClick={async () => {
              const csv = await run(() => backend.exportCsv());
              if (csv) downloadText(`${settings.name.replace(/\s+/g, "-")}-receipts-${monthOf(new Date())}.csv`, "﻿" + csv);
            }}
          >
            Export receipts (CSV)
          </Button>
        </Paper>
        <Paper withBorder radius="md" p="md">
          <Group gap={6} mb={4}>
            <IconShieldCheck size={18} color={check?.ok ? "#2f9e5b" : "#e03131"} />
            <Text fw={700}>Ledger check</Text>
          </Group>
          {check ? (
            check.ok ? (
              <>
                <Muted>All {check.receipts} receipts match their fingerprints and the chain is unbroken.</Muted>
                <Text size="sm" mt={6}>
                  Ledger fingerprint: <b style={{ fontFamily: "monospace" }}>{fingerprint(check.chainHead)}</b>
                </Text>
                <Muted>Share it in the committee group each month — after that nobody can quietly change old receipts.</Muted>
              </>
            ) : (
              <Text c="red" size="sm">
                Problem: {check.problem}
              </Text>
            )
          ) : (
            <Loader size="sm" />
          )}
        </Paper>
      </SimpleGrid>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Who owes (private; printable by admins)
// ---------------------------------------------------------------------------

function Owing() {
  const list = useLoad((b) => b.defaulters());
  const settings = useLoad((b) => b.settings());
  const [withAmounts, setWithAmounts] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  if (!list || !settings) return <Loader />;
  const c = settings.config;
  const total = list.reduce((a, s) => a + s.totalDue, 0);

  return (
    <Stack>
      <Group justify="space-between" className="no-print">
        <Muted>Private to admins. Collectors only see colours on their screen.</Muted>
        <Group gap="sm">
          <Switch label="Show amounts" checked={withAmounts} onChange={(e) => setWithAmounts(e.currentTarget.checked)} />
          <Button variant="default" leftSection={<IconPrinter size={16} />} onClick={() => window.print()}>
            Print
          </Button>
        </Group>
      </Group>
      <Box>
        <Title order={4}>
          {settings.name} — dues outstanding
        </Title>
        <Muted>
          {new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} · {list.length}{" "}
          {c.unitWord.toLowerCase()}s{withAmounts ? ` · ${formatMoney(total, c.currency)}` : ""}
        </Muted>
      </Box>
      <Table striped verticalSpacing={6}>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>{c.unitWord}</Table.Th>
            <Table.Th>Name</Table.Th>
            <Table.Th>Months</Table.Th>
            {withAmounts && <Table.Th ta="right">Amount</Table.Th>}
            <Table.Th className="no-print" />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {list.map((s) => (
            <OwingRow key={s.unit.id} s={s} withAmounts={withAmounts} currency={c.currency} onOpen={() => setOpen(s.unit.id)} />
          ))}
        </Table.Tbody>
      </Table>
      {list.length === 0 && <Muted>Nobody owes anything. 🎉</Muted>}
      <Modal opened={open !== null} onClose={() => setOpen(null)} title="Dues" size="lg">
        {open && <UnitDues unitId={open} currency={c.currency} />}
      </Modal>
    </Stack>
  );
}

function OwingRow({ s, withAmounts, currency, onOpen }: { s: UnitStatus; withAmounts: boolean; currency: string; onOpen: () => void }) {
  const months = [...new Set(s.due.map((d) => (d.kind === "opening" ? "Old dues" : monthLabel(d.month))))];
  return (
    <Table.Tr>
      <Table.Td fw={700}>{s.unit.label}</Table.Td>
      <Table.Td>{s.unit.residentName ?? ""}</Table.Td>
      <Table.Td>{months.join(", ")}</Table.Td>
      {withAmounts && <Table.Td ta="right">{formatMoney(s.totalDue, currency)}</Table.Td>}
      <Table.Td className="no-print" ta="right">
        <Button size="compact-xs" variant="subtle" onClick={onOpen}>
          Details
        </Button>
      </Table.Td>
    </Table.Tr>
  );
}

function UnitDues({ unitId, currency }: { unitId: string; currency: string }) {
  const { backend, run } = useCollect();
  const d = useLoad((b) => b.unit(unitId), [unitId]);
  const settings = useLoad((b) => b.settings());
  if (!d || !settings) return <Loader />;
  const lf = settings.config.lateFee;
  return (
    <Stack>
      <Group justify="space-between">
        <Text fw={800} fz={22}>
          {settings.config.unitWord} {d.status.unit.label}
        </Text>
        <Button
          component="a"
          target="_blank"
          rel="noopener"
          color="#25D366"
          size="xs"
          leftSection={<IconBrandWhatsapp size={16} />}
          href={whatsappHref(
            d.status.unit.phone,
            reminderMessage(d.statement, backend.statementUrl(d.statement, unitId), lf.enabled ? lf : undefined),
          )}
        >
          Send reminder
        </Button>
      </Group>
      {d.status.due.map((l) => (
        <Group key={l.chargeId} justify="space-between" wrap="nowrap">
          <Text size="sm">
            {l.icon} {l.name} — {monthTitle(l.month, l.kind)}
          </Text>
          <Group gap="xs" wrap="nowrap">
            <Text size="sm" fw={700}>
              {formatMoney(l.amount, currency)}
            </Text>
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              onClick={() => {
                const reason = prompt(`Waive "${l.name}" for ${monthTitle(l.month, l.kind)}? Reason:`);
                if (reason) void run(() => backend.waiveCharge(l.chargeId, reason));
              }}
            >
              Waive
            </Button>
          </Group>
        </Group>
      ))}
      <Muted>Waiving keeps a record of who waived it and why.</Muted>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------

function Receipts() {
  const list = useLoad((b) => b.receipts());
  const settings = useLoad((b) => b.settings());
  const [q, setQ] = useState("");
  const shown = useMemo(
    () => (list ?? []).filter((r) => !q.trim() || r.snapshot.unit.includes(q.trim()) || r.snapshot.no.includes(q.trim().toUpperCase())),
    [list, q],
  );
  if (!list || !settings) return <Loader />;
  const phoneOf = (unit: string) => settings.units.find((u) => u.label === unit)?.phone;
  return (
    <Stack>
      <TextInput placeholder={`Search ${settings.config.unitWord.toLowerCase()} or receipt no.`} value={q} onChange={(e) => setQ(e.currentTarget.value)} maw={320} />
      <ScrollArea>
        <Table verticalSpacing={6} miw={720}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>No.</Table.Th>
              <Table.Th>Date</Table.Th>
              <Table.Th>{settings.config.unitWord}</Table.Th>
              <Table.Th>Amount</Table.Th>
              <Table.Th>By</Table.Th>
              <Table.Th>Fingerprint</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {shown.slice(0, 200).map((r) => (
              <ReceiptRow key={r.doc.id} r={r} phone={phoneOf(r.snapshot.unit)} />
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
    </Stack>
  );
}

function ReceiptRow({ r, phone }: { r: ReceiptRecord; phone?: string }) {
  const { backend, run } = useCollect();
  const s = r.snapshot;
  return (
    <Table.Tr style={{ opacity: r.cancelled ? 0.5 : 1 }}>
      <Table.Td>
        <a href={backend.receiptUrl(r)} target="_blank" rel="noopener">
          {s.no}
        </a>
        {r.cancelled && (
          <Badge ml={6} size="xs" color="gray" title={r.cancelled.reason}>
            {r.cancelled.undo ? "undone" : "cancelled"}
          </Badge>
        )}
      </Table.Td>
      <Table.Td>{new Date(s.issuedAt).toLocaleDateString("en-GB")}</Table.Td>
      <Table.Td>{s.unit}</Table.Td>
      <Table.Td>
        {formatMoney(s.amount, s.currency)} {s.mode === "bank" ? "🏦" : ""}
      </Table.Td>
      <Table.Td>{s.collectedBy}</Table.Td>
      <Table.Td ff="monospace" fz="xs">
        {fingerprint(r.doc.contentHash)}
      </Table.Td>
      <Table.Td>
        {!r.cancelled && (
          <Group gap={4} justify="flex-end" wrap="nowrap">
            <ActionIcon
              component="a"
              href={whatsappHref(phone, receiptMessage(s, r.doc.contentHash, backend.receiptUrl(r)))}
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
                const reason = prompt(`Cancel ${s.no}? The receipt stays on record, marked CANCELLED. Reason:`);
                if (reason) void run(() => backend.cancelReceipt(r.doc.id, reason));
              }}
            >
              Cancel
            </Button>
          </Group>
        )}
      </Table.Td>
    </Table.Tr>
  );
}

// ---------------------------------------------------------------------------
// Rules & settings
// ---------------------------------------------------------------------------

const ICONS = ["🏠", "🚗", "💧", "⚡", "🧹", "🛗", "🔒", "🌳", "🎓", "🚐", "🕌", "🤝", "💰", "🧾", "⏰"];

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

function Rules() {
  const { backend, run } = useCollect();
  const loaded = useLoad((b) => b.settings());
  const [name, setName] = useState("");
  const [c, setC] = useState<CollectConfig | null>(null);
  const [applyNow, setApplyNow] = useState("next");
  useEffect(() => {
    if (loaded) {
      setName(loaded.name);
      setC(loaded.config);
    }
  }, [loaded]);
  if (!loaded || !c) return <Loader />;

  const dirty = name !== loaded.name || JSON.stringify(c) !== JSON.stringify(loaded.config);
  const set = (patch: Partial<CollectConfig>) => setC({ ...c, ...patch });
  const setRule = (i: number, rule: ChargeRule) => {
    const charges = [...c.charges];
    charges[i] = rule;
    set({ charges });
  };
  const money = { min: 0, thousandSeparator: true, prefix: `${c.currency} ` };

  return (
    <Stack maw={760} pb={80}>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput label="Name" value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <TextInput label="Currency" value={c.currency} onChange={(e) => set({ currency: e.currentTarget.value })} />
        <TextInput label="Who pays (word)" description="Flat, House, Member, Student…" value={c.unitWord} onChange={(e) => set({ unitWord: e.currentTarget.value })} />
        <TextInput label="Grouped by (word)" description="Floor, Round, Class… (collector picks this first)" value={c.groupWord} onChange={(e) => set({ groupWord: e.currentTarget.value })} />
        <TextInput
          label="First month to charge"
          description="YYYY-MM. Older arrears go in each flat's 'Old dues'."
          defaultValue={c.startMonth}
          onBlur={(e) => {
            const v = e.currentTarget.value;
            if (/^\d{4}-\d{2}$/.test(v)) set({ startMonth: v });
          }}
        />
      </SimpleGrid>

      <Paper withBorder p="md" radius="md">
        <Text fw={600}>Categories</Text>
        <Muted>Kinds of {c.unitWord.toLowerCase()} that pay different amounts — e.g. Big / Small.</Muted>
        <Stack gap="xs" mt="xs">
          {c.categories.map((cat, i) => {
            const used = loaded.units.some((u) => u.categoryId === cat.id);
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
                <ActionIcon variant="subtle" color="red" disabled={used} title={used ? "In use" : "Remove"} onClick={() => set({ categories: c.categories.filter((x) => x.id !== cat.id) })}>
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
            );
          })}
          <Button variant="light" size="xs" w="fit-content" leftSection={<IconPlus size={14} />} onClick={() => set({ categories: [...c.categories, { id: `c${Date.now()}`, name: "New category" }] })}>
            Add category
          </Button>
        </Stack>
      </Paper>

      <Paper withBorder p="md" radius="md">
        <Text fw={600}>Monthly charges</Text>
        <Muted>Each charge is its own line on the receipt, with its icon.</Muted>
        <Stack gap="md" mt="sm">
          {c.charges.map((r, i) => (
            <Paper key={r.id} withBorder p="sm" radius="md" bg="var(--mantine-color-gray-0)">
              <Group wrap="nowrap" mb="xs">
                <IconPick value={r.icon} onChange={(icon) => setRule(i, { ...r, icon })} />
                <TextInput style={{ flex: 1 }} value={r.name} onChange={(e) => setRule(i, { ...r, name: e.currentTarget.value })} />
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
                  { value: "per_count", label: "× count" },
                ]}
              />
              {r.kind === "fixed" && (
                <NumberInput {...money} w={180} label="Amount per month" value={r.amount} onChange={(v) => setRule(i, { ...r, amount: Number(v) || 0 })} />
              )}
              {r.kind === "by_category" && (
                <Group>
                  {c.categories.map((cat) => (
                    <NumberInput key={cat.id} {...money} w={170} label={cat.name} value={r.amounts[cat.id] ?? 0} onChange={(v) => setRule(i, { ...r, amounts: { ...r.amounts, [cat.id]: Number(v) || 0 } })} />
                  ))}
                </Group>
              )}
              {r.kind === "per_count" && (
                <Group>
                  <TextInput w={170} label="What is counted" description="e.g. Cars" value={r.countLabel} onChange={(e) => setRule(i, { ...r, countLabel: e.currentTarget.value })} />
                  <NumberInput {...money} w={170} label="Amount for each" description="Counts are set per flat" value={r.amount} onChange={(v) => setRule(i, { ...r, amount: Number(v) || 0 })} />
                </Group>
              )}
            </Paper>
          ))}
          <Button
            variant="light"
            size="xs"
            w="fit-content"
            leftSection={<IconPlus size={14} />}
            onClick={() => set({ charges: [...c.charges, { id: `r${Date.now()}`, name: "New charge", icon: "💰", kind: "fixed", amount: 0 }] })}
          >
            Add charge
          </Button>
        </Stack>
      </Paper>

      <Paper withBorder p="md" radius="md">
        <Group justify="space-between" mb="xs">
          <Text fw={600}>⏰ Late fee</Text>
          <Switch checked={c.lateFee.enabled} onChange={(e) => set({ lateFee: { ...c.lateFee, enabled: e.currentTarget.checked } })} />
        </Group>
        {c.lateFee.enabled && (
          <Stack>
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
            <Radio.Group label="How is it added?" value={c.lateFee.mode} onChange={(v) => set({ lateFee: { ...c.lateFee, mode: v as "automatic" | "approval" } })}>
              <Stack gap={6} mt={6}>
                <Radio value="automatic" label="Automatically after the due day (admins can waive it)" />
                <Radio value="approval" label="Only when an admin approves it (a review list appears each month)" />
              </Stack>
            </Radio.Group>
          </Stack>
        )}
      </Paper>

      <Paper withBorder p="md" radius="md">
        <Radio.Group label="🏦 Who can record bank transfers?" value={c.bankPayments} onChange={(v) => set({ bankPayments: v as CollectConfig["bankPayments"] })}>
          <Stack gap={6} mt={6}>
            <Radio value="admins" label="Admins only" />
            <Radio value="collectors_checked" label="Collectors too — receipt issued after an admin checks the bank" />
            <Radio value="collectors" label="Collectors too — receipt issued immediately" />
          </Stack>
        </Radio.Group>
      </Paper>

      {dirty && (
        <Paper withBorder shadow="md" p="md" radius="md" pos="sticky" bottom={12} style={{ zIndex: 5 }}>
          <Stack gap="xs">
            <SegmentedControl
              value={applyNow}
              onChange={setApplyNow}
              data={[
                { value: "next", label: "New amounts from next month" },
                { value: "now", label: "From this month (if not paid yet)" },
              ]}
            />
            <Muted>Receipts already issued never change.</Muted>
            <Group>
              <Button
                onClick={() => void run(() => backend.saveSettings({ name, config: c, applyToCurrentMonth: applyNow === "now" }))}
              >
                Save
              </Button>
              <Button
                variant="default"
                onClick={() => {
                  setName(loaded.name);
                  setC(loaded.config);
                }}
              >
                Discard
              </Button>
            </Group>
          </Stack>
        </Paper>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

function Units() {
  const { backend, run } = useCollect();
  const loaded = useLoad((b) => b.settings());
  const [units, setUnits] = useState<Unit[] | null>(null);
  useEffect(() => {
    if (loaded) setUnits(loaded.units);
  }, [loaded]);
  if (!loaded || !units) return <Loader />;
  const c = loaded.config;
  const dirty = JSON.stringify(units) !== JSON.stringify(loaded.units);
  const countRules = c.charges.filter((r) => r.kind === "per_count");
  const setUnit = (i: number, patch: Partial<Unit>) => {
    const next = [...units];
    next[i] = { ...next[i], ...patch };
    setUnits(next);
  };
  const catOptions = c.categories.map((x) => ({ value: x.id, label: x.name }));
  const locked = new Set(loaded.lockedUnitIds);

  return (
    <Stack pb={80}>
      <LayoutGenerator units={units} config={c} onGenerate={setUnits} />
      <Alert variant="light" color="blue">
        <b>Old dues</b>: money owed from before {monthLabel(c.startMonth, "long")} (from the old notebook or Excel). It shows as
        its own line and is paid off first.
      </Alert>
      <ScrollArea>
        <Table miw={860 + countRules.length * 90} verticalSpacing="xs">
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
              <Table.Th>Old dues</Table.Th>
              <Table.Th>Name</Table.Th>
              <Table.Th>WhatsApp number</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {units.map((u, i) => (
              <Table.Tr key={u.id}>
                <Table.Td w={90}>
                  <TextInput value={u.label} onChange={(e) => setUnit(i, { label: e.currentTarget.value })} />
                </Table.Td>
                <Table.Td w={70}>
                  <TextInput value={u.group ?? ""} onChange={(e) => setUnit(i, { group: e.currentTarget.value })} />
                </Table.Td>
                {catOptions.length > 0 && (
                  <Table.Td w={150}>
                    <Select data={catOptions} value={u.categoryId ?? null} onChange={(v) => setUnit(i, { categoryId: v ?? undefined })} />
                  </Table.Td>
                )}
                {countRules.map((r) => (
                  <Table.Td key={r.id} w={80}>
                    <NumberInput min={0} max={99} value={u.counts[r.id] ?? 0} onChange={(v) => setUnit(i, { counts: { ...u.counts, [r.id]: Number(v) || 0 } })} />
                  </Table.Td>
                ))}
                <Table.Td w={120}>
                  <NumberInput min={0} thousandSeparator value={u.openingBalance ?? 0} onChange={(v) => setUnit(i, { openingBalance: Number(v) || 0 })} />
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
                    disabled={locked.has(u.id)}
                    title={locked.has(u.id) ? "Has payments — can't remove" : "Remove"}
                    onClick={() => setUnits(units.filter((x) => x.id !== u.id))}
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
        onClick={() => setUnits([...units, { id: `u${Date.now()}`, label: "", categoryId: c.categories[0]?.id, counts: {} }])}
      >
        Add {c.unitWord.toLowerCase()}
      </Button>
      {dirty && (
        <Paper withBorder shadow="md" p="md" radius="md" pos="sticky" bottom={12} style={{ zIndex: 5 }}>
          <Group>
            <Button onClick={() => void run(() => backend.saveUnits(units))}>Save {c.unitWord.toLowerCase()}s</Button>
            <Button variant="default" leftSection={<IconX size={14} />} onClick={() => setUnits(loaded.units)}>
              Discard
            </Button>
            <Muted>Size and car changes apply to this month only if it isn&apos;t paid yet.</Muted>
          </Group>
        </Paper>
      )}
    </Stack>
  );
}

/** Set up a whole floor-numbered building at once: 101–108, 201–208, … */
function LayoutGenerator({ units, config: c, onGenerate }: { units: Unit[]; config: CollectConfig; onGenerate: (u: Unit[]) => void }) {
  const [floors, setFloors] = useState(9);
  const [perFloor, setPerFloor] = useState(8);
  const [categoryAt, setCategoryAt] = useState<string[]>(() => {
    const first = units.filter((u) => u.group === units[0]?.group);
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
      <Muted>
        Creates {floors * perFloor} {c.unitWord.toLowerCase()}s, 101–{floors}
        {String(perFloor).padStart(2, "0")}. Existing details are kept. Review, then Save.
      </Muted>
      <Group align="flex-end" my="sm">
        <NumberInput label={`${c.groupWord}s`} min={1} max={40} w={100} value={floors} onChange={(v) => setFloors(Math.max(1, Number(v) || 1))} />
        <NumberInput label={`${c.unitWord}s per ${c.groupWord.toLowerCase()}`} min={1} max={30} w={160} value={perFloor} onChange={(v) => setPerFloor(Math.max(1, Number(v) || 1))} />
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
      <Button variant="light" onClick={() => onGenerate(generateUnits({ floors, perFloor, categoryAt: positions, existing: units }))}>
        Create list
      </Button>
    </Paper>
  );
}
