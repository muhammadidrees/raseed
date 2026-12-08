"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Container,
  Group,
  Loader,
  Modal,
  Paper,
  Progress,
  SimpleGrid,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import {
  IconBackspace,
  IconBrandWhatsapp,
  IconCheck,
  IconSettings,
  IconX,
} from "@tabler/icons-react";
import {
  KIND_LABEL,
  encodeReceipt,
  formatMoney,
  monthLabel,
  monthOf,
  receiptNoLabel,
  recordPayment,
  toReceiptData,
  unitStatus,
  whatsappHref,
  whatsappText,
  type CollectState,
  type Payment,
  type UnitStatus,
} from "@/lib/collection";
import { useCollectStore } from "./useCollectStore";

const COLORS = {
  paid: { bg: "#e6f7ee", border: "#2f9e5b", text: "#1b6b3c" },
  partial: { bg: "#fff4e0", border: "#f08c00", text: "#9a5700" },
  unpaid: { bg: "#ffe9e9", border: "#e03131", text: "#a51d1d" },
};

export function receiptLink(state: CollectState, p: Payment): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/collect/r?d=${encodeReceipt(toReceiptData(state, p))}`;
}

export function shareHref(state: CollectState, p: Payment): string {
  const unit = state.units.find((u) => u.id === p.unitId);
  const data = toReceiptData(state, p);
  return whatsappHref(unit?.phone, whatsappText(data, receiptLink(state, p)));
}

export function CollectorScreen() {
  const { state, update } = useCollectStore();
  const [openUnit, setOpenUnit] = useState<string | null>(null);
  const [floor, setFloor] = useState<string | null>(null);
  const now = new Date();

  const statuses = useMemo(
    () => (state ? state.units.map((u) => unitStatus(u, state, new Date())) : []),
    [state],
  );

  if (!state) {
    return (
      <Center h="100dvh">
        <Loader />
      </Center>
    );
  }

  const paidCount = statuses.filter((s) => s.current === "paid").length;
  const selected = statuses.find((s) => s.unit.id === openUnit) ?? null;

  // Buildings with floors: pick the floor first, then its flats. Default to
  // the first floor that still has someone to collect from.
  const groups = [...new Set(statuses.map((s) => s.unit.group ?? ""))];
  const hasFloors = groups.length > 1;
  const owing = (s: UnitStatus) => s.totalDue > 0;
  const activeFloor =
    floor ?? groups.find((g) => statuses.some((s) => (s.unit.group ?? "") === g && owing(s))) ?? groups[0];
  const visible = hasFloors ? statuses.filter((s) => (s.unit.group ?? "") === activeFloor) : statuses;

  return (
    <Container size={560} px="sm" py="md">
      <Group justify="space-between" align="flex-start" mb="xs">
        <Box>
          <Text size="sm" c="dimmed">
            {state.settings.name}
          </Text>
          <Text fz={28} fw={800} lh={1.1}>
            {monthLabel(monthOf(now), "long")}
          </Text>
        </Box>
        <ActionIcon
          component={Link}
          href="/collect/setup"
          variant="subtle"
          color="gray"
          size="lg"
          aria-label="Setup (committee only)"
        >
          <IconSettings size={20} />
        </ActionIcon>
      </Group>

      <Group gap="xs" mb="md" wrap="nowrap">
        <Progress
          value={(paidCount / Math.max(statuses.length, 1)) * 100}
          color="green"
          size="xl"
          radius="xl"
          style={{ flex: 1 }}
        />
        <Text fw={800} fz={20}>
          {paidCount}/{statuses.length} ✓
        </Text>
      </Group>

      {hasFloors && (
        <>
          <Text size="sm" c="dimmed" mb={6}>
            منزل · Floor
          </Text>
          <SimpleGrid cols={5} spacing="xs" mb="lg">
            {groups.map((g) => {
              const left = statuses.filter((s) => (s.unit.group ?? "") === g && owing(s)).length;
              const active = g === activeFloor;
              return (
                <UnstyledButton
                  key={g}
                  onClick={() => setFloor(g)}
                  aria-label={`Floor ${g}`}
                  style={{
                    position: "relative",
                    height: 58,
                    borderRadius: 12,
                    border: `3px solid ${active ? "#1a1b1e" : left ? COLORS.unpaid.border : COLORS.paid.border}`,
                    background: active ? "#1a1b1e" : left ? "white" : COLORS.paid.bg,
                    color: active ? "white" : "#1a1b1e",
                    fontSize: 26,
                    fontWeight: 800,
                    textAlign: "center",
                  }}
                >
                  {g}
                  {left > 0 ? (
                    <Box
                      style={{
                        position: "absolute",
                        top: -8,
                        right: -6,
                        background: COLORS.unpaid.border,
                        color: "white",
                        borderRadius: 999,
                        minWidth: 22,
                        height: 22,
                        fontSize: 12,
                        lineHeight: "22px",
                        padding: "0 5px",
                      }}
                    >
                      {left}
                    </Box>
                  ) : (
                    <IconCheck
                      size={16}
                      stroke={3}
                      color={active ? "white" : COLORS.paid.border}
                      style={{ position: "absolute", top: 3, right: 4 }}
                    />
                  )}
                </UnstyledButton>
              );
            })}
          </SimpleGrid>
        </>
      )}

      <SimpleGrid cols={hasFloors ? 2 : { base: 3, xs: 4 }} spacing="sm">
        {visible.map((s) => (
          <UnitButton key={s.unit.id} status={s} onClick={() => setOpenUnit(s.unit.id)} />
        ))}
      </SimpleGrid>

      <Group justify="center" gap="lg" mt="lg">
        {(["paid", "partial", "unpaid"] as const).map((k) => (
          <Group key={k} gap={6}>
            <Box w={14} h={14} style={{ borderRadius: 4, background: COLORS[k].border }} />
            <Text size="sm">
              {k === "paid" ? "ادا شدہ" : k === "partial" ? "کچھ باقی" : "باقی"}
            </Text>
          </Group>
        ))}
      </Group>

      <Modal
        opened={selected !== null}
        onClose={() => setOpenUnit(null)}
        fullScreen
        withCloseButton={false}
        padding={0}
        transitionProps={{ transition: "slide-up", duration: 150 }}
      >
        {selected && (
          <CollectSheet
            key={selected.unit.id}
            state={state}
            status={selected}
            onClose={() => setOpenUnit(null)}
            onRecord={(amount, mode) => {
              const r = recordPayment(state, selected.unit.id, amount, mode, new Date());
              update(r.state);
              return r;
            }}
          />
        )}
      </Modal>
    </Container>
  );
}

function UnitButton({ status, onClick }: { status: UnitStatus; onClick: () => void }) {
  const c = COLORS[status.current];
  return (
    <UnstyledButton
      onClick={onClick}
      style={{
        background: c.bg,
        border: `3px solid ${c.border}`,
        borderRadius: 16,
        minHeight: 92,
        position: "relative",
      }}
    >
      <Stack gap={2} align="center" justify="center" h="100%" py="sm">
        <Text fz={26} fw={800} c={c.text} lh={1}>
          {status.unit.label}
        </Text>
        {status.current === "paid" && status.totalDue === 0 ? (
          <IconCheck size={22} color={c.border} stroke={3} />
        ) : (
          <Text fz={14} fw={700} c={c.text}>
            {Math.round(status.totalDue).toLocaleString("en-PK")}
          </Text>
        )}
      </Stack>
      {status.olderMonthsDue > 0 && (
        <Box
          style={{
            position: "absolute",
            top: -8,
            right: -8,
            background: "#e03131",
            color: "white",
            borderRadius: 999,
            minWidth: 24,
            height: 24,
            fontSize: 13,
            fontWeight: 800,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "0 6px",
          }}
          title="Older months unpaid"
        >
          +{status.olderMonthsDue}
        </Box>
      )}
    </UnstyledButton>
  );
}

function CollectSheet({
  state,
  status,
  onClose,
  onRecord,
}: {
  state: CollectState;
  status: UnitStatus;
  onClose: () => void;
  onRecord: (amount: number, mode: "cash" | "bank") => { state: CollectState; payment: Payment };
}) {
  const cur = state.settings.currency;
  const [mode, setMode] = useState<"cash" | "bank">("cash");
  const [custom, setCustom] = useState<string | null>(null);
  const [done, setDone] = useState<{ state: CollectState; payment: Payment } | null>(null);

  const byMonth = useMemo(() => {
    const m = new Map<string, typeof status.due>();
    for (const l of status.due) m.set(l.month, [...(m.get(l.month) ?? []), l]);
    return [...m.entries()];
  }, [status]);

  const recent = state.payments
    .filter((p) => p.unitId === status.unit.id && !p.voided)
    .sort((a, b) => b.receiptNo - a.receiptNo)
    .slice(0, 3);

  // ---- Success screen -----------------------------------------------------
  if (done) {
    const p = done.payment;
    return (
      <Stack align="center" justify="center" gap="lg" p="xl" mih="100dvh">
        <Center w={120} h={120} style={{ borderRadius: 999, background: "#2f9e5b" }}>
          <IconCheck size={80} color="white" stroke={3} />
        </Center>
        <Text fz={40} fw={800}>
          {formatMoney(p.amount, cur)}
        </Text>
        <Text fz={22} fw={700}>
          {state.settings.unitWord} {status.unit.label} · {receiptNoLabel(p.receiptNo)}
        </Text>
        <Button
          component="a"
          href={shareHref(done.state, p)}
          target="_blank"
          rel="noopener"
          size="xl"
          h={72}
          fullWidth
          color="#25D366"
          leftSection={<IconBrandWhatsapp size={34} />}
          styles={{ label: { fontSize: 24 } }}
        >
          WhatsApp
        </Button>
        {!status.unit.phone && (
          <Text size="sm" c="dimmed" ta="center">
            No number saved for this {state.settings.unitWord.toLowerCase()} — WhatsApp will ask
            who to send it to.
          </Text>
        )}
        <Button variant="default" size="lg" fullWidth onClick={onClose}>
          ← واپس
        </Button>
      </Stack>
    );
  }

  const total = status.totalDue;
  const customAmount = custom === null ? null : Number(custom || 0);
  const amountToRecord = customAmount ?? total;

  return (
    <Stack gap={0} mih="100dvh">
      {/* Header */}
      <Group justify="space-between" p="md" style={{ borderBottom: "1px solid #eee" }}>
        <Box>
          <Text fz={40} fw={800} lh={1}>
            {status.unit.label}
          </Text>
          {status.unit.residentName && (
            <Text size="sm" c="dimmed">
              {status.unit.residentName}
            </Text>
          )}
        </Box>
        <ActionIcon variant="light" color="gray" size={52} radius="xl" onClick={onClose} aria-label="Close">
          <IconX size={28} />
        </ActionIcon>
      </Group>

      <Box p="md" style={{ flex: 1 }}>
        {custom === null ? (
          <>
            {byMonth.length === 0 ? (
              <Paper p="lg" radius="lg" bg={COLORS.paid.bg} ta="center">
                <IconCheck size={48} color={COLORS.paid.border} stroke={3} />
                <Text fz={22} fw={700} c={COLORS.paid.text}>
                  ادا شدہ — nothing due
                </Text>
                {status.advance > 0 && (
                  <Text c="dimmed">Advance: {formatMoney(status.advance, cur)}</Text>
                )}
              </Paper>
            ) : (
              <Stack gap="md">
                {byMonth.map(([month, lines]) => (
                  <Paper key={month} withBorder radius="lg" p="sm">
                    <Text fw={700} c="dimmed" size="sm" mb={4}>
                      {monthLabel(month)}
                    </Text>
                    {lines.map((l) => (
                      <Group key={l.kind} justify="space-between" py={4} wrap="nowrap">
                        <Group gap="sm" wrap="nowrap">
                          <Text fz={28} lh={1}>
                            {KIND_LABEL[l.kind].icon}
                          </Text>
                          <Text fz={18}>{KIND_LABEL[l.kind].ur}</Text>
                        </Group>
                        <Text fz={24} fw={700}>
                          {Math.round(l.amount).toLocaleString("en-PK")}
                        </Text>
                      </Group>
                    ))}
                  </Paper>
                ))}
                <Group justify="space-between" px="sm">
                  <Text fz={22} fw={700}>
                    کل
                  </Text>
                  <Text fz={40} fw={800}>
                    {formatMoney(total, cur)}
                  </Text>
                </Group>
              </Stack>
            )}
          </>
        ) : (
          <NumberPad value={custom} onChange={setCustom} currency={cur} total={total} />
        )}

        {recent.length > 0 && custom === null && (
          <Stack gap={6} mt="lg">
            {recent.map((p) => (
              <Group key={p.id} justify="space-between" wrap="nowrap">
                <Text size="sm" c="dimmed">
                  {receiptNoLabel(p.receiptNo)} · {new Date(p.at).toLocaleDateString("en-GB")} ·{" "}
                  {formatMoney(p.amount, cur)}
                </Text>
                <ActionIcon
                  component="a"
                  href={shareHref(state, p)}
                  target="_blank"
                  rel="noopener"
                  variant="light"
                  color="green"
                  aria-label="Send receipt again"
                >
                  <IconBrandWhatsapp size={18} />
                </ActionIcon>
              </Group>
            ))}
          </Stack>
        )}
      </Box>

      {/* Actions */}
      <Stack gap="sm" p="md" style={{ borderTop: "1px solid #eee" }}>
        <SimpleGrid cols={2} spacing="sm">
          {(["cash", "bank"] as const).map((m) => (
            <Button
              key={m}
              size="lg"
              h={56}
              variant={mode === m ? "filled" : "default"}
              color="dark"
              onClick={() => setMode(m)}
              styles={{ label: { fontSize: 20 } }}
            >
              {m === "cash" ? "💵 کیش" : "🏦 بینک"}
            </Button>
          ))}
        </SimpleGrid>
        <Button
          size="xl"
          h={76}
          color="green"
          disabled={!(amountToRecord > 0)}
          leftSection={<IconCheck size={34} stroke={3} />}
          styles={{ label: { fontSize: 26 } }}
          onClick={() => setDone(onRecord(amountToRecord, mode))}
        >
          {formatMoney(amountToRecord, cur)} وصول
        </Button>
        <Button
          variant="subtle"
          color="gray"
          size="md"
          onClick={() => setCustom(custom === null ? "" : null)}
        >
          {custom === null ? "🔢 دوسری رقم (other amount)" : "← پوری رقم (full amount)"}
        </Button>
      </Stack>
    </Stack>
  );
}

function NumberPad({
  value,
  onChange,
  currency,
  total,
}: {
  value: string;
  onChange: (v: string) => void;
  currency: string;
  total: number;
}) {
  const press = (k: string) => {
    if (k === "back") return onChange(value.slice(0, -1));
    if (value.length >= 7) return;
    if (value === "" && k === "0") return;
    onChange(value + k);
  };
  return (
    <Stack gap="md">
      <Paper withBorder radius="lg" p="md" ta="center">
        <Text fz={44} fw={800}>
          {currency} {Number(value || 0).toLocaleString("en-PK")}
        </Text>
        {total > 0 && (
          <Text size="sm" c="dimmed">
            کل {formatMoney(total, currency)}
          </Text>
        )}
      </Paper>
      <SimpleGrid cols={3} spacing="sm">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "back"].map((k) => (
          <Button
            key={k}
            variant="default"
            h={68}
            onClick={() => press(k)}
            styles={{ label: { fontSize: 28, fontWeight: 700 } }}
            aria-label={k === "back" ? "Delete" : k}
          >
            {k === "back" ? <IconBackspace size={30} /> : k}
          </Button>
        ))}
      </SimpleGrid>
    </Stack>
  );
}
