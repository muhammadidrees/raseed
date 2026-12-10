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
  MultiSelect,
  NumberInput,
  Paper,
  Progress,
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
  IconUserCircle,
  IconX,
} from "@tabler/icons-react";
import { notifications } from "@mantine/notifications";
import { newRequestId, type SettingsView } from "@/lib/collect/backend";
import { fingerprint } from "@/lib/collect/documents";
import {
  chargePreview,
  formatAmount,
  formatMoney,
  generateUnits,
  monthLabel,
  monthOf,
  monthlyLines,
  type CollectionProgress,
  type ReceiptRecord,
  type UnitStatus,
} from "@/lib/collect/ledger";
import { collectionMessage, describePricing, receiptMessage, reminderMessage, whatsappHref } from "@/lib/collect/messages";
import {
  CASH_METHOD_ID,
  isAdminRole,
  receiptMethodName,
  type ChargeRule,
  type CollectConfig,
  type FieldType,
  type FieldValue,
  type MethodPolicy,
  type PaymentMethod,
  type Pricing,
  type Unit,
  type UnitField,
} from "@/lib/collect/types";
import { useCollect, useLoad } from "../CollectProvider";
import { InstallAppBanner } from "../InstallApp";
import { DemoBar, Muted, downloadText, monthTitle } from "../shared";

export function AdminScreen() {
  const { session, paths } = useCollect();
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
            <Button component={Link} href={paths.collector}>
              Back
            </Button>
          </Stack>
        </Center>
      </>
    );
  }

  return (
    <>
      <DemoBar admin />
      <Container size="lg" py="md" px="sm">
        <InstallAppBanner />
        <Group justify="space-between" mb="md" className="no-print" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <ActionIcon component={Link} href={paths.collector} variant="subtle" size="lg" aria-label="Collector screen">
              <IconArrowLeft size={20} />
            </ActionIcon>
            <Box>
              <Title order={3}>{session.org.name}</Title>
              <Muted>Admin · {session.member.name}</Muted>
            </Box>
          </Group>
          {paths.account && (
            <ActionIcon
              component={Link}
              href={paths.account}
              variant="subtle"
              size="lg"
              aria-label="Account: password and sign out"
              title="Account: password and sign out"
            >
              <IconUserCircle size={22} />
            </ActionIcon>
          )}
        </Group>

        <Tabs value={tab} onChange={setTab} keepMounted={false}>
          <ScrollArea type="never" className="no-print">
            <Tabs.List mb="md" style={{ flexWrap: "nowrap" }}>
              <Tabs.Tab value="overview">Overview</Tabs.Tab>
              <Tabs.Tab value="owing">Who owes</Tabs.Tab>
              <Tabs.Tab value="receipts">Receipts</Tabs.Tab>
              <Tabs.Tab value="settings">Settings</Tabs.Tab>
              <Tabs.Tab value="units">
                <UnitsTabLabel />
              </Tabs.Tab>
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
          <Tabs.Panel value="settings">
            <Settings />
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
      {d.byMethod.length > 0 && (
        <Muted>This month: {d.byMethod.map((x) => `${x.icon} ${x.name} ${m(x.amount)}`).join(" · ")}</Muted>
      )}

      <OneTimeCollections items={d.collections} settings={settings} />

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
            🏦 Payments to check
          </Text>
          <Muted>Reported by a collector. Check your bank / wallet app, then confirm — the receipt is issued only then.</Muted>
          <Stack gap="xs" mt="sm">
            {d.pending.map(({ payment: p, unitLabel, recordedBy }) => (
              <Group key={p.id} justify="space-between" wrap="nowrap">
                <Text size="sm">
                  {settings.config.unitWord} {unitLabel} · {m(p.amount)} ·{" "}
                  {settings.config.methods.find((x) => x.id === p.mode)?.name ?? receiptMethodName({ mode: p.mode })} · {recordedBy} ·{" "}
                  {new Date(p.at).toLocaleDateString("en-GB")}
                </Text>
                <Group gap={6} wrap="nowrap">
                  <Button size="xs" color="green" leftSection={<IconCheck size={14} />} onClick={() => void run(() => backend.confirmPayment(p.id))}>
                    Received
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
// One-time collections (DESIGN.md §15.6): emergency repair, generator petrol…
// ---------------------------------------------------------------------------

function OneTimeCollections({ items, settings }: { items: CollectionProgress[]; settings: SettingsView }) {
  const [creating, setCreating] = useState(false);
  const word = settings.config.unitWord.toLowerCase();
  return (
    <Paper withBorder radius="md" p="md">
      <Group justify="space-between" wrap="nowrap" mb={4}>
        <Text fw={700}>🧾 One-time collections</Text>
        <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setCreating(true)}>
          New
        </Button>
      </Group>
      <Muted>
        Money needed once — an emergency repair, generator petrol, a gift. It is added to each {word}&apos;s dues for this month
        only: it never repeats and never adds a late fee.
      </Muted>
      {items.length > 0 && (
        <Stack gap="md" mt="sm">
          {items.map((x) => (
            <CollectionRow key={x.collection.id} x={x} settings={settings} />
          ))}
        </Stack>
      )}
      <Modal opened={creating} onClose={() => setCreating(false)} title="New one-time collection" size="lg">
        {creating && <NewCollection settings={settings} onDone={() => setCreating(false)} />}
      </Modal>
    </Paper>
  );
}

function CollectionRow({ x, settings }: { x: CollectionProgress; settings: SettingsView }) {
  const { backend, run } = useCollect();
  const col = x.collection;
  const c = settings.config;
  const m = (n: number) => formatMoney(n, c.currency);
  const units = `${c.unitWord.toLowerCase()}s`;
  return (
    <Box>
      <Group justify="space-between" wrap="nowrap" align="flex-start">
        <Box style={{ minWidth: 0 }}>
          <Text fw={600}>
            {col.icon} {col.name}{" "}
            <Text span size="sm" c="dimmed">
              · {monthLabel(col.month)}
            </Text>
          </Text>
          {col.note && <Muted>{col.note}</Muted>}
        </Box>
        {col.closed ? (
          <Badge color="gray" variant="light" style={{ flexShrink: 0 }}>
            Stopped
          </Badge>
        ) : (
          <Group gap={6} wrap="nowrap" style={{ flexShrink: 0 }}>
            <ActionIcon
              component="a"
              href={whatsappHref(undefined, collectionMessage(settings.name, col, c))}
              target="_blank"
              variant="light"
              color="green"
              size="md"
              title="Announce in the WhatsApp group"
              aria-label="Announce in the WhatsApp group"
            >
              <IconBrandWhatsapp size={16} />
            </ActionIcon>
            <Button
              size="compact-sm"
              variant="default"
              onClick={async () => {
                const reason = prompt(
                  `Stop collecting "${col.name}"? Nobody will owe the unpaid part any more; what was paid stays paid. Reason (e.g. enough collected):`,
                );
                if (!reason?.trim()) return;
                const r = await run(() => backend.closeCollection(col.id, reason));
                if (r)
                  notifications.show({
                    title: `${col.name} stopped`,
                    message: `Removed from ${r.waived} ${units} that hadn't paid.${
                      r.reduced ? ` ${r.reduced} that paid part keep what they paid as their share and owe nothing more.` : ""
                    }`,
                  });
              }}
            >
              Stop
            </Button>
          </Group>
        )}
      </Group>
      <Progress
        value={x.charged ? (x.collected / x.charged) * 100 : 100}
        color={col.closed ? "gray" : "green"}
        size="sm"
        radius="xl"
        my={6}
      />
      <Muted>
        {x.paidUnits} of {x.units} {units} paid · {m(x.collected)} of {m(x.charged)}
        {x.waivedUnits > 0 ? ` · ${x.waivedUnits} waived` : ""}
        {col.closed ? ` · stopped ${new Date(col.closed.at).toLocaleDateString("en-GB")}: ${col.closed.reason}` : ""}
      </Muted>
    </Box>
  );
}

function NewCollection({ settings, onDone }: { settings: SettingsView; onDone: () => void }) {
  const { backend, run } = useCollect();
  const c = settings.config;
  const word = c.unitWord.toLowerCase();
  const units = `${word}s`;
  const count = (n: number) => `${n} ${n === 1 ? word : units}`;
  const m = (n: number) => formatMoney(n, c.currency);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("🧾");
  const [note, setNote] = useState("");
  const [pricing, setPricing] = useState<Pricing>({ kind: "fixed", amount: 0 });
  const [total, setTotal] = useState<number>(0);
  const [who, setWho] = useState("all");
  const [picked, setPicked] = useState<string[]>([]);
  const [requestId] = useState(newRequestId);
  const [busy, setBusy] = useState(false);

  const chosen = who === "all" ? settings.units : settings.units.filter((u) => picked.includes(u.id));
  // "Split a total": rounded up to the next 10 so the total is always covered.
  const effective: Pricing =
    pricing.kind === "fixed" && total > 0 && chosen.length > 0
      ? { kind: "fixed", amount: Math.ceil(total / chosen.length / 10) * 10 }
      : pricing;
  const preview = chargePreview(effective, chosen);
  const ready = name.trim() !== "" && !ruleProblem(effective, c) && preview.payers > 0;

  return (
    <Stack>
      <Group wrap="nowrap" align="flex-end">
        <IconPick value={icon} onChange={setIcon} />
        <TextInput
          style={{ flex: 1 }}
          label="What is it for?"
          placeholder="Generator petrol, water tank repair…"
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          data-autofocus
        />
      </Group>
      <TextInput
        label="Why (optional)"
        description="Goes in the WhatsApp announcement"
        placeholder="Generator broke down — petrol for the next two weeks"
        value={note}
        onChange={(e) => setNote(e.currentTarget.value)}
      />
      <Box>
        <Text size="sm" fw={500} mb={4}>
          How much
        </Text>
        <PricingFields
          value={effective}
          config={c}
          amountLabel={`Each ${word} pays`}
          onChange={(p) => {
            setPricing(p);
            setTotal(0);
          }}
          fixedExtra={
            <NumberInput
              min={0}
              thousandSeparator
              prefix={`${c.currency} `}
              w={200}
              label="…or split a total"
              description={`Over ${count(chosen.length)}, rounded up`}
              value={total || ""}
              onChange={(v) => setTotal(Math.max(0, Number(v) || 0))}
            />
          }
        />
      </Box>
      <Box>
        <Text size="sm" fw={500} mb={4}>
          Who pays
        </Text>
        <SegmentedControl
          value={who}
          onChange={setWho}
          data={[
            { value: "all", label: `All ${units}` },
            { value: "some", label: `Only some ${units}` },
          ]}
        />
        {who === "some" && (
          <MultiSelect
            mt="xs"
            searchable
            hidePickedOptions
            selectFirstOptionOnChange
            placeholder={`Pick ${units}`}
            data={settings.units.map((u) => ({ value: u.id, label: u.residentName ? `${u.label} · ${u.residentName}` : u.label }))}
            value={picked}
            onChange={setPicked}
          />
        )}
      </Box>
      <Paper withBorder p="sm" radius="md" bg="var(--mantine-color-gray-0)">
        <Text size="sm">{describePricing(effective, c, "")}</Text>
        <Text fw={700}>
          {count(preview.payers)} {preview.payers === 1 ? "pays" : "pay"} · {m(preview.total)} in total
        </Text>
        <Muted>
          Added to their dues now, under {monthLabel(monthOf(new Date()), "long")}, as its own line for the collector. It can&apos;t
          be edited afterwards — if something is wrong, stop it and add a new one.
        </Muted>
      </Paper>
      <Group justify="flex-end">
        <Button variant="default" onClick={onDone}>
          Cancel
        </Button>
        <Button
          color="green"
          disabled={!ready}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            const r = await run(() =>
              backend.createCollection({
                name,
                icon,
                note,
                pricing: effective,
                ...(who === "some" ? { unitIds: picked } : {}),
                requestId,
              }),
            );
            setBusy(false);
            if (!r) return;
            notifications.show({
              color: "green",
              title: `${r.icon} ${r.name} added`,
              message: `Now on the dues of ${count(preview.payers)}. Tap the green WhatsApp button to tell everyone.`,
            });
            onDone();
          }}
        >
          Add to {count(preview.payers)}
        </Button>
      </Group>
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
            reminderMessage(d.statement, backend.statementUrl(d), lf.enabled ? lf : undefined),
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
        {formatMoney(s.amount, s.currency)}{" "}
        {s.mode !== CASH_METHOD_ID && (
          <Text span size="xs" c="dimmed">
            {receiptMethodName(s)}
          </Text>
        )}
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
// Settings: details, charges, late fee, payment methods, collecting
// (DESIGN.md §15 — everything an organization differs by is data)
// ---------------------------------------------------------------------------

const ICONS = ["🏠", "🚗", "💧", "⚡", "🧹", "🛗", "🔒", "🌳", "🎓", "🚐", "🕌", "🤝", "💰", "🧾", "⏰", "📐", "🏷️", "📝",
  "🔢", "✅", "🏦", "📱", "📲", "💳", "💵", "🧮", "⛽", "🔧", "🚨", "🎁", "🎉", "🩹"];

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

const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const FIELD_TYPES: { type: FieldType; label: string; example: string }[] = [
  { type: "choice", label: "Choice", example: "Size: Big / Small" },
  { type: "number", label: "Number", example: "Parking slots" },
  { type: "yesno", label: "Yes / No", example: "Generator" },
];
const typeLabel = (t: FieldType) => FIELD_TYPES.find((x) => x.type === t)!.label;

function newField(type: FieldType): UnitField {
  const id = newId("f");
  if (type === "choice")
    return { id, name: "New choice", icon: "🏷️", type, options: [{ id: newId("o"), name: "Option 1" }, { id: newId("o"), name: "Option 2" }] };
  return type === "number" ? { id, name: "New number", icon: "🔢", type } : { id, name: "New yes / no", icon: "✅", type };
}

/** A value that means "this unit has something set" — removing the detail would lose it. */
const isSet = (v: FieldValue | undefined) => v !== undefined && v !== "" && v !== 0 && v !== false;

const POLICY_OPTIONS: { value: MethodPolicy; label: string }[] = [
  { value: "admins", label: "Only admins record it" },
  { value: "check", label: "Collectors too — admin checks first" },
  { value: "yes", label: "Collectors too — receipt at once" },
];
const BUILT_IN_METHODS = new Set([CASH_METHOD_ID, "bank", "jazzcash", "easypaisa"]);

/** A charge whose detail is missing or of the wrong type can't be saved. */
function ruleProblem(rule: Pricing, c: CollectConfig): boolean {
  if (rule.kind === "fixed") return false;
  const f = c.fields.find((x) => x.id === rule.fieldId);
  return !f || (rule.kind === "by_choice" ? f.type !== "choice" : f.type === "choice");
}

/**
 * The three ways to price a charge (§15.2) — used by monthly charges and by
 * one-time collections. `fixedExtra` sits next to the amount when it's the same for all.
 */
function PricingFields({
  value: r,
  config: c,
  onChange,
  amountLabel,
  fixedExtra,
}: {
  value: Pricing;
  config: CollectConfig;
  onChange: (p: Pricing) => void;
  amountLabel: string;
  fixedExtra?: React.ReactNode;
}) {
  const money = { min: 0, thousandSeparator: true, prefix: `${c.currency} ` };
  const choiceFields = c.fields.filter((f) => f.type === "choice");
  const countFields = c.fields.filter((f) => f.type !== "choice");
  const field = r.kind === "fixed" ? undefined : c.fields.find((f) => f.id === r.fieldId);
  const problem = ruleProblem(r, c);
  return (
    <>
      <SegmentedControl
        size="xs"
        fullWidth
        mb="xs"
        value={r.kind}
        onChange={(kind) => {
          const amount = r.kind === "by_choice" ? 0 : r.amount;
          if (kind === "fixed") onChange({ kind, amount });
          else if (kind === "by_choice") onChange({ kind, fieldId: choiceFields[0]?.id ?? "", amounts: {} });
          else onChange({ kind: "per_count", fieldId: countFields[0]?.id ?? "", amount, free: 0 });
        }}
        data={[
          { value: "fixed", label: "Same for all" },
          { value: "by_choice", label: "By a choice" },
          { value: "per_count", label: "Per count" },
        ]}
      />
      {r.kind === "fixed" && (
        <Group align="flex-start">
          <NumberInput {...money} w={180} label={amountLabel} value={r.amount} onChange={(v) => onChange({ ...r, amount: Number(v) || 0 })} />
          {fixedExtra}
        </Group>
      )}
      {r.kind === "by_choice" &&
        (choiceFields.length === 0 ? (
          <Muted>Add a Choice detail in Settings first (e.g. Size: Big / Small).</Muted>
        ) : (
          <Stack gap="xs">
            <Select
              w={220}
              label="Depends on"
              data={choiceFields.map((f) => ({ value: f.id, label: `${f.icon} ${f.name}` }))}
              value={field?.type === "choice" ? field.id : null}
              error={problem ? "Pick a detail" : undefined}
              onChange={(v) => v && onChange({ ...r, fieldId: v })}
            />
            {field?.type === "choice" && (
              <Group>
                {field.options.map((o) => (
                  <NumberInput
                    key={o.id}
                    {...money}
                    w={160}
                    label={o.name}
                    value={r.amounts[o.id] ?? 0}
                    onChange={(v) => onChange({ ...r, amounts: { ...r.amounts, [o.id]: Number(v) || 0 } })}
                  />
                ))}
              </Group>
            )}
          </Stack>
        ))}
      {r.kind === "per_count" &&
        (countFields.length === 0 ? (
          <Muted>Add a Number or Yes / No detail in Settings first (e.g. Parking slots).</Muted>
        ) : (
          <Group align="flex-start">
            <Select
              w={200}
              label="For each"
              data={countFields.map((f) => ({ value: f.id, label: `${f.icon} ${f.name}` }))}
              value={field && field.type !== "choice" ? field.id : null}
              error={problem ? "Pick a detail" : undefined}
              onChange={(v) => v && onChange({ ...r, fieldId: v })}
            />
            <NumberInput {...money} w={150} label="Amount for each" value={r.amount} onChange={(v) => onChange({ ...r, amount: Number(v) || 0 })} />
            {field?.type === "number" && (
              <NumberInput
                w={130}
                min={0}
                max={99}
                label="First … free"
                description="Included"
                value={r.free}
                onChange={(v) => onChange({ ...r, free: Math.max(0, Math.round(Number(v) || 0)) })}
              />
            )}
          </Group>
        ))}
    </>
  );
}

function Section({ title, hint, children }: { title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Paper withBorder p="md" radius="md">
      <Text fw={700}>{title}</Text>
      {hint && <Muted>{hint}</Muted>}
      <Stack gap="sm" mt="sm">
        {children}
      </Stack>
    </Paper>
  );
}

function Settings() {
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
  const replaceAt = <T,>(xs: T[], i: number, x: T) => xs.map((y, j) => (j === i ? x : y));
  const setField = (i: number, f: UnitField) => set({ fields: replaceAt(c.fields, i, f) });
  const setRule = (i: number, r: ChargeRule) => set({ charges: replaceAt(c.charges, i, r) });
  const setMethod = (i: number, m: PaymentMethod) => set({ methods: replaceAt(c.methods, i, m) });
  const money = { min: 0, thousandSeparator: true, prefix: `${c.currency} ` };
  const units = `${c.unitWord.toLowerCase()}s`;
  const broken = c.charges.filter((r) => ruleProblem(r, c));

  return (
    <Stack maw={760} pb={80}>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput label="Name" value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <TextInput label="Currency" value={c.currency} onChange={(e) => set({ currency: e.currentTarget.value })} />
        <TextInput label="Who pays (word)" description="Flat, House, Member, Student…" value={c.unitWord} onChange={(e) => set({ unitWord: e.currentTarget.value })} />
        <TextInput label="Grouped by (word)" description="Floor, Round, Class… (collector picks this first)" value={c.groupWord} onChange={(e) => set({ groupWord: e.currentTarget.value })} />
        <TextInput
          label="First month to charge"
          description={`YYYY-MM. Older arrears go in each ${c.unitWord.toLowerCase()}'s 'Old dues'.`}
          defaultValue={c.startMonth}
          onBlur={(e) => {
            const v = e.currentTarget.value;
            if (/^\d{4}-\d{2}$/.test(v)) set({ startMonth: v });
          }}
        />
      </SimpleGrid>

      <Section
        title={`📝 Details you keep for each ${c.unitWord.toLowerCase()}`}
        hint={`Each detail is a column on the ${c.unitWord}s tab and can decide what a ${c.unitWord.toLowerCase()} pays.`}
      >
        {c.fields.map((f, i) => {
          const usedBy = c.charges.filter((r) => r.kind !== "fixed" && r.fieldId === f.id).map((r) => r.name);
          const hasValues = loaded.units.some((u) => isSet(u.values?.[f.id]));
          const locked = usedBy.length > 0 || hasValues;
          return (
            <Paper key={f.id} withBorder p="sm" radius="md" bg="var(--mantine-color-gray-0)">
              <Group wrap="nowrap" gap="xs">
                <IconPick value={f.icon} onChange={(icon) => setField(i, { ...f, icon })} />
                <TextInput style={{ flex: 1 }} value={f.name} onChange={(e) => setField(i, { ...f, name: e.currentTarget.value })} aria-label="Detail name" />
                <Badge variant="light" style={{ flexShrink: 0 }}>
                  {typeLabel(f.type)}
                </Badge>
                <ActionIcon
                  variant="subtle"
                  color="red"
                  disabled={locked}
                  title={
                    usedBy.length
                      ? `Used by ${usedBy.join(", ")}`
                      : hasValues
                        ? `Some ${units} have a value — clear the column first`
                        : "Remove"
                  }
                  onClick={() => set({ fields: c.fields.filter((x) => x.id !== f.id) })}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
              {f.type === "choice" && (
                <Group gap="xs" mt="xs">
                  {f.options.map((o, j) => {
                    const used = loaded.units.some((u) => u.values?.[f.id] === o.id);
                    return (
                      <TextInput
                        key={o.id}
                        w={160}
                        size="xs"
                        value={o.name}
                        aria-label="Option"
                        onChange={(e) => setField(i, { ...f, options: replaceAt(f.options, j, { ...o, name: e.currentTarget.value }) })}
                        rightSection={
                          <ActionIcon
                            size="sm"
                            variant="subtle"
                            color="red"
                            disabled={used}
                            title={used ? `Some ${units} use it` : "Remove option"}
                            onClick={() => setField(i, { ...f, options: f.options.filter((x) => x.id !== o.id) })}
                          >
                            <IconX size={12} />
                          </ActionIcon>
                        }
                      />
                    );
                  })}
                  <Button
                    size="compact-xs"
                    variant="light"
                    leftSection={<IconPlus size={12} />}
                    onClick={() => setField(i, { ...f, options: [...f.options, { id: newId("o"), name: `Option ${f.options.length + 1}` }] })}
                  >
                    Option
                  </Button>
                </Group>
              )}
              {usedBy.length > 0 && (
                <Text size="xs" c="dimmed" mt={6}>
                  Decides: {usedBy.join(", ")}
                </Text>
              )}
            </Paper>
          );
        })}
        <Group gap="xs">
          {FIELD_TYPES.map((t) => (
            <Button key={t.type} size="xs" variant="light" leftSection={<IconPlus size={14} />} onClick={() => set({ fields: [...c.fields, newField(t.type)] })}>
              {t.label}
              <Text span size="xs" c="dimmed" ml={6} visibleFrom="sm">
                e.g. {t.example}
              </Text>
            </Button>
          ))}
        </Group>
      </Section>

      <Section title="💰 Monthly charges" hint="Each charge is its own line on the receipt, with its icon.">
        {c.charges.map((r, i) => {
          const preview = chargePreview(r, loaded.units);
          const field = r.kind === "fixed" ? undefined : c.fields.find((f) => f.id === r.fieldId);
          return (
            <Paper key={r.id} withBorder p="sm" radius="md" bg="var(--mantine-color-gray-0)">
              <Group wrap="nowrap" mb="xs">
                <IconPick value={r.icon} onChange={(icon) => setRule(i, { ...r, icon })} />
                <TextInput style={{ flex: 1 }} value={r.name} onChange={(e) => setRule(i, { ...r, name: e.currentTarget.value })} aria-label="Charge name" />
                <ActionIcon variant="subtle" color="red" title="Remove (stops future charges)" onClick={() => set({ charges: c.charges.filter((x) => x.id !== r.id) })}>
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
              <PricingFields
                value={r}
                config={c}
                amountLabel="Amount per month"
                onChange={(p) => setRule(i, { id: r.id, name: r.name, icon: r.icon, ...p })}
              />
              <Text size="sm" mt="xs">
                {describePricing(r, c)}
              </Text>
              <Muted>
                Paid by {preview.payers} of {loaded.units.length} {units} · {formatMoney(preview.total, c.currency)} a month
                {r.kind !== "fixed" && preview.payers === 0 && field ? ` — set each ${c.unitWord.toLowerCase()}'s ${field.name} on the ${c.unitWord}s tab` : ""}
              </Muted>
            </Paper>
          );
        })}
        <Button
          variant="light"
          size="xs"
          w="fit-content"
          leftSection={<IconPlus size={14} />}
          onClick={() => set({ charges: [...c.charges, { id: newId("r"), name: "New charge", icon: "💰", kind: "fixed", amount: 0 }] })}
        >
          Add charge
        </Button>
      </Section>

      <Paper withBorder p="md" radius="md">
        <Group justify="space-between" mb="xs">
          <Text fw={700}>⏰ Late fee</Text>
          <Switch checked={c.lateFee.enabled} onChange={(e) => set({ lateFee: { ...c.lateFee, enabled: e.currentTarget.checked } })} aria-label="Late fee on" />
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

      <Section
        title="💳 How people can pay"
        hint="Only cash counts as cash in a collector's hand. If cash is the only method on, collectors don't see a choice."
      >
        {c.methods.map((m, i) => {
          const cash = m.id === CASH_METHOD_ID;
          return (
            <Paper key={m.id} withBorder p="sm" radius="md" bg="var(--mantine-color-gray-0)">
              <Group wrap="nowrap" gap="xs">
                <IconPick value={m.icon} onChange={(icon) => setMethod(i, { ...m, icon })} />
                <TextInput style={{ flex: 1 }} value={m.name} disabled={cash} onChange={(e) => setMethod(i, { ...m, name: e.currentTarget.value })} aria-label="Method name" />
                <Switch
                  checked={m.enabled}
                  disabled={cash}
                  onChange={(e) => setMethod(i, { ...m, enabled: e.currentTarget.checked })}
                  aria-label={`${m.name} on`}
                />
                {!BUILT_IN_METHODS.has(m.id) && (
                  <ActionIcon variant="subtle" color="red" title="Remove" onClick={() => set({ methods: c.methods.filter((x) => x.id !== m.id) })}>
                    <IconTrash size={16} />
                  </ActionIcon>
                )}
              </Group>
              {cash ? (
                <Text size="xs" c="dimmed" mt={6}>
                  Always on. Collectors hand it over to the treasurer.
                </Text>
              ) : (
                m.enabled && (
                  <Select
                    mt="xs"
                    size="xs"
                    maw={320}
                    data={POLICY_OPTIONS}
                    value={m.collectors}
                    allowDeselect={false}
                    onChange={(v) => v && setMethod(i, { ...m, collectors: v as MethodPolicy })}
                    aria-label={`Who records ${m.name}`}
                  />
                )
              )}
            </Paper>
          );
        })}
        <Button
          variant="light"
          size="xs"
          w="fit-content"
          leftSection={<IconPlus size={14} />}
          onClick={() => set({ methods: [...c.methods, { id: newId("x"), name: "Cheque", icon: "🧾", enabled: true, collectors: "admins" }] })}
        >
          Add a method
        </Button>
      </Section>

      <Paper withBorder p="md" radius="md">
        <Switch
          checked={c.chooseLines}
          onChange={(e) => set({ chooseLines: e.currentTarget.checked })}
          label={<Text fw={700}>✋ Collectors can choose what is being paid</Text>}
          description="Each due line gets a tick. Unticked lines stay due — e.g. maintenance now, extra parking later. Off: payments always clear the oldest dues first. Admins can always choose."
        />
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
            {broken.length > 0 && (
              <Text size="sm" c="red">
                Pick a detail for: {broken.map((r) => r.name).join(", ")}
              </Text>
            )}
            <Group>
              <Button
                disabled={broken.length > 0}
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
// Units: one row per flat / member / student, one column per detail
// ---------------------------------------------------------------------------

function UnitsTabLabel() {
  const s = useLoad((b) => b.settings());
  return <>{s ? `${s.config.unitWord}s` : "Units"}</>;
}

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
  const setUnit = (i: number, patch: Partial<Unit>) => {
    const next = [...units];
    next[i] = { ...next[i], ...patch };
    setUnits(next);
  };
  const setValue = (i: number, fieldId: string, v: FieldValue | undefined) => {
    const values = { ...(units[i].values ?? {}) };
    if (v === undefined) delete values[fieldId];
    else values[fieldId] = v;
    setUnit(i, { values });
  };
  const locked = new Set(loaded.lockedUnitIds);
  const blank = (): Unit => ({
    id: `u${Date.now()}`,
    label: "",
    values: Object.fromEntries(c.fields.flatMap((f) => (f.type === "choice" && f.options[0] ? [[f.id, f.options[0].id]] : []))),
  });

  return (
    <Stack pb={80}>
      <LayoutGenerator units={units} config={c} onGenerate={setUnits} />
      <Alert variant="light" color="blue">
        <b>Old dues</b>: money owed from before {monthLabel(c.startMonth, "long")} (from the old notebook or Excel). It shows as
        its own line and is paid off first. <b>Monthly</b> is what the current settings charge each {c.unitWord.toLowerCase()}.
      </Alert>
      <ScrollArea>
        <Table miw={760 + c.fields.length * 120} verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{c.unitWord}</Table.Th>
              <Table.Th>{c.groupWord}</Table.Th>
              {c.fields.map((f) => (
                <Table.Th key={f.id}>
                  {f.icon} {f.name}
                </Table.Th>
              ))}
              <Table.Th ta="right">Monthly</Table.Th>
              <Table.Th>Old dues</Table.Th>
              <Table.Th>Name</Table.Th>
              <Table.Th>WhatsApp number</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {units.map((u, i) => {
              const monthly = monthlyLines(u, c).reduce((a, l) => a + l.amount, 0);
              return (
                <Table.Tr key={u.id}>
                  <Table.Td w={90}>
                    <TextInput value={u.label} onChange={(e) => setUnit(i, { label: e.currentTarget.value })} aria-label={c.unitWord} />
                  </Table.Td>
                  <Table.Td w={70}>
                    <TextInput value={u.group ?? ""} onChange={(e) => setUnit(i, { group: e.currentTarget.value })} aria-label={c.groupWord} />
                  </Table.Td>
                  {c.fields.map((f) => {
                    const v = u.values?.[f.id];
                    return (
                      <Table.Td key={f.id} w={f.type === "choice" ? 150 : 90}>
                        {f.type === "choice" && (
                          <Select
                            data={f.options.map((o) => ({ value: o.id, label: o.name }))}
                            value={typeof v === "string" ? v : null}
                            onChange={(x) => setValue(i, f.id, x ?? undefined)}
                            aria-label={f.name}
                          />
                        )}
                        {f.type === "number" && (
                          <NumberInput min={0} max={9999} value={typeof v === "number" ? v : 0} onChange={(x) => setValue(i, f.id, Number(x) || 0)} aria-label={f.name} />
                        )}
                        {f.type === "yesno" && (
                          <Switch checked={v === true} onChange={(e) => setValue(i, f.id, e.currentTarget.checked)} aria-label={f.name} />
                        )}
                      </Table.Td>
                    );
                  })}
                  <Table.Td w={90} ta="right" fw={600}>
                    {formatAmount(monthly)}
                  </Table.Td>
                  <Table.Td w={120}>
                    <NumberInput min={0} thousandSeparator value={u.openingBalance ?? 0} onChange={(v) => setUnit(i, { openingBalance: Number(v) || 0 })} aria-label="Old dues" />
                  </Table.Td>
                  <Table.Td>
                    <TextInput value={u.residentName ?? ""} placeholder="Optional" onChange={(e) => setUnit(i, { residentName: e.currentTarget.value })} aria-label="Name" />
                  </Table.Td>
                  <Table.Td>
                    <TextInput value={u.phone ?? ""} placeholder="923001234567" onChange={(e) => setUnit(i, { phone: e.currentTarget.value })} aria-label="WhatsApp number" />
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
              );
            })}
          </Table.Tbody>
        </Table>
      </ScrollArea>
      <Button variant="light" leftSection={<IconPlus size={16} />} w="fit-content" onClick={() => setUnits([...units, blank()])}>
        Add {c.unitWord.toLowerCase()}
      </Button>
      {dirty && (
        <Paper withBorder shadow="md" p="md" radius="md" pos="sticky" bottom={12} style={{ zIndex: 5 }}>
          <Group>
            <Button onClick={() => void run(() => backend.saveUnits(units))}>Save {c.unitWord.toLowerCase()}s</Button>
            <Button variant="default" leftSection={<IconX size={14} />} onClick={() => setUnits(loaded.units)}>
              Discard
            </Button>
            <Muted>Detail changes apply to this month only if it isn&apos;t paid yet.</Muted>
          </Group>
        </Paper>
      )}
    </Stack>
  );
}

/** Set up a whole floor-numbered building at once: 101–108, 201–208, … */
function LayoutGenerator({ units, config: c, onGenerate }: { units: Unit[]; config: CollectConfig; onGenerate: (u: Unit[]) => void }) {
  const field = c.fields.find((f): f is Extract<UnitField, { type: "choice" }> => f.type === "choice");
  const [floors, setFloors] = useState(9);
  const [perFloor, setPerFloor] = useState(8);
  const [optionAt, setOptionAt] = useState<string[]>(() => {
    const first = units.filter((u) => u.group === units[0]?.group);
    return first.map((u) => (field ? String(u.values?.[field.id] ?? "") : ""));
  });
  const ids = field?.options.map((o) => o.id) ?? [];
  const positions = Array.from({ length: perFloor }, (_, i) => (ids.includes(optionAt[i]) ? optionAt[i] : (ids[0] ?? "")));
  const optName = (id: string) => field?.options.find((o) => o.id === id)?.name ?? "—";
  const cycle = (i: number) => {
    if (ids.length === 0) return;
    const next = [...positions];
    next[i] = ids[(ids.indexOf(next[i]) + 1) % ids.length];
    setOptionAt(next);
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
      {field && ids.length > 1 && (
        <>
          <Text size="sm" mb={6}>
            {field.name} of each position (tap to change) — same on every {c.groupWord.toLowerCase()}:
          </Text>
          <Group gap="xs" mb="md">
            {positions.map((opt, i) => (
              <Button key={i} size="xs" variant={opt === ids[0] ? "filled" : "light"} onClick={() => cycle(i)}>
                {`1${String(i + 1).padStart(2, "0")}`} · {optName(opt)}
              </Button>
            ))}
          </Group>
        </>
      )}
      <Button
        variant="light"
        onClick={() => onGenerate(generateUnits({ floors, perFloor, choiceFieldId: field?.id, optionAt: positions, existing: units }))}
      >
        Create list
      </Button>
    </Paper>
  );
}
