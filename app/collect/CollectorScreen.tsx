"use client";

import { useMemo, useRef, useState } from "react";
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Center,
  Container,
  Divider,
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
  IconArrowBackUp,
  IconBackspace,
  IconBell,
  IconBrandWhatsapp,
  IconCheck,
  IconClock,
  IconSquare,
  IconSquareCheckFilled,
  IconX,
} from "@tabler/icons-react";
import { newRequestId, type Board, type RecordResult } from "@/lib/collect/backend";
import { fingerprint } from "@/lib/collect/documents";
import {
  UNDO_MINUTES,
  formatAmount,
  formatMoney,
  methodsFor,
  monthLabel,
  monthOf,
  type ReceiptRecord,
  type UnitStatus,
} from "@/lib/collect/ledger";
import { receiptMessage, reminderMessage, whatsappHref } from "@/lib/collect/messages";
import {
  CASH_METHOD_ID,
  isAdminRole,
  receiptMethodName,
  type CollectConfig,
  type PaymentMethod,
  type PaymentMode,
} from "@/lib/collect/types";
import { useCollect, useLoad } from "./CollectProvider";
import { InstallAppBanner } from "./InstallApp";
import { AdminLink, COLORS, DemoBar, monthTitle, toneOf, useTicker } from "./shared";

export function CollectorScreen() {
  const board = useLoad((b) => b.board());
  const [openUnit, setOpenUnit] = useState<string | null>(null);
  const [floor, setFloor] = useState<string | null>(null);
  const [cashOpen, setCashOpen] = useState(false);

  if (!board) {
    return (
      <>
        <DemoBar />
        <Center h="80dvh">
          <Loader />
        </Center>
      </>
    );
  }

  const statuses = board.units;
  const clear = statuses.filter((s) => s.totalDue === 0).length;
  const groups = [...new Set(statuses.map((s) => s.unit.group ?? ""))];
  const hasFloors = groups.length > 1;
  const owing = (s: UnitStatus) => s.totalDue > 0;
  const activeFloor =
    floor ?? groups.find((g) => statuses.some((s) => (s.unit.group ?? "") === g && owing(s))) ?? groups[0];
  const visible = hasFloors ? statuses.filter((s) => (s.unit.group ?? "") === activeFloor) : statuses;
  const isCollector = board.me.role === "collector";

  return (
    <>
      <DemoBar />
      <Container size={560} px="sm" py="md">
        <InstallAppBanner />
        <Group justify="space-between" align="flex-start" mb="xs" wrap="nowrap">
          <Box>
            <Text size="sm" c="dimmed">
              {board.orgName}
            </Text>
            <Text fz={28} fw={800} lh={1.1}>
              {monthLabel(monthOf(new Date(board.now)), "long")}
            </Text>
          </Box>
          <Group gap="xs" wrap="nowrap">
            <AdminLink />
            {isCollector && (
              <UnstyledButton
                onClick={() => setCashOpen(true)}
                aria-label="Cash in hand"
                style={{ background: "#fff8db", border: "2px solid #f59f00", borderRadius: 12, padding: "4px 10px" }}
              >
                <Text size="xs" c="#8a6100" fw={700} lh={1.2}>
                  💵 ہاتھ میں
                </Text>
                <Text fz={18} fw={800} lh={1.2}>
                  {formatAmount(board.cashInHand)}
                </Text>
              </UnstyledButton>
            )}
          </Group>
        </Group>

        <Group gap="xs" mb="md" wrap="nowrap">
          <Progress value={(clear / Math.max(statuses.length, 1)) * 100} color="green" size="xl" radius="xl" style={{ flex: 1 }} />
          <Text fw={800} fz={20}>
            {clear}/{statuses.length} ✓
          </Text>
        </Group>

        {hasFloors && (
          <>
            <Text size="sm" c="dimmed" mb={6}>
              {board.config.groupWord}
            </Text>
            <SimpleGrid cols={5} spacing="xs" mb="lg">
              {groups.map((g) => {
                const left = statuses.filter((s) => (s.unit.group ?? "") === g && owing(s)).length;
                const active = g === activeFloor;
                return (
                  <UnstyledButton
                    key={g}
                    onClick={() => setFloor(g)}
                    aria-label={`${board.config.groupWord} ${g}`}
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

        <Group justify="center" gap="md" mt="lg">
          {(
            [
              ["paid", "ادا شدہ"],
              ["partial", "کچھ باقی"],
              ["unpaid", "باقی"],
              ["advance", "ایڈوانس"],
            ] as const
          ).map(([k, label]) => (
            <Group key={k} gap={6}>
              <Box w={14} h={14} style={{ borderRadius: 4, background: COLORS[k].border }} />
              <Text size="sm">{label}</Text>
            </Group>
          ))}
        </Group>
        {board.receiptsToday > 0 && (
          <Text ta="center" size="sm" c="dimmed" mt="sm">
            Today: {board.receiptsToday} receipts · {formatMoney(board.collectedToday, board.config.currency)}
          </Text>
        )}
      </Container>

      <Modal
        opened={openUnit !== null}
        onClose={() => setOpenUnit(null)}
        fullScreen
        withCloseButton={false}
        padding={0}
        transitionProps={{ transition: "slide-up", duration: 150 }}
      >
        {openUnit && <CollectSheet key={openUnit} unitId={openUnit} board={board} onClose={() => setOpenUnit(null)} />}
      </Modal>

      <Modal opened={cashOpen} onClose={() => setCashOpen(false)} fullScreen title="💵 Cash in hand · ہاتھ میں نقد">
        {cashOpen && <CashSheet currency={board.config.currency} />}
      </Modal>
    </>
  );
}

function UnitButton({ status, onClick }: { status: UnitStatus; onClick: () => void }) {
  const tone = toneOf(status);
  const c = COLORS[tone];
  return (
    <UnstyledButton
      onClick={onClick}
      style={{ background: c.bg, border: `3px solid ${c.border}`, borderRadius: 16, minHeight: 92, position: "relative" }}
    >
      <Stack gap={2} align="center" justify="center" h="100%" py="sm">
        <Text fz={26} fw={800} c={c.text} lh={1}>
          {status.unit.label}
        </Text>
        {status.totalDue === 0 ? (
          tone === "advance" ? (
            <Text fz={13} fw={700} c={c.text}>
              +{formatAmount(status.advance)}
            </Text>
          ) : (
            <IconCheck size={22} color={c.border} stroke={3} />
          )
        ) : (
          <Text fz={14} fw={700} c={c.text}>
            {formatAmount(status.totalDue)}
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
      {status.pendingAmount > 0 && (
        <IconClock size={18} color="#868e96" style={{ position: "absolute", bottom: 6, right: 8 }} aria-label="Bank transfer being checked" />
      )}
    </UnstyledButton>
  );
}

// ---------------------------------------------------------------------------

function CollectSheet({ unitId, board, onClose }: { unitId: string; board: Board; onClose: () => void }) {
  const { backend, run } = useCollect();
  const detail = useLoad((b) => b.unit(unitId), [unitId]);
  const cfg = board.config;
  const cur = cfg.currency;
  // Only the methods this person may use; with cash alone there is no choice to show.
  const methods = methodsFor(cfg, board.me.role);
  const canChoose = cfg.chooseLines || isAdminRole(board.me.role);
  const [mode, setMode] = useState<PaymentMode>(CASH_METHOD_ID);
  // Lines the payer is NOT paying now (unticked). Everything starts ticked.
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const [custom, setCustom] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<RecordResult | null>(null);
  // One id per sheet opening: a double tap or a retry on bad signal never records twice.
  const requestId = useRef(newRequestId());

  const byMonth = useMemo(() => {
    const m = new Map<string, NonNullable<typeof detail>["status"]["due"]>();
    for (const l of detail?.status.due ?? []) {
      const k = l.kind === "opening" ? "opening" : l.month;
      m.set(k, [...(m.get(k) ?? []), l]);
    }
    return [...m.entries()];
  }, [detail]);

  if (!detail) {
    return (
      <Center h="100dvh">
        <Loader />
      </Center>
    );
  }
  const status = detail.status;

  if (done) return <DoneScreen result={done} status={status} config={cfg} onClose={onClose} />;

  const total = status.totalDue;
  const picked = status.due.filter((l) => !skipped.has(l.chargeId));
  const pickedTotal = picked.reduce((a, l) => a + l.amount, 0);
  const customAmount = custom === null ? null : Number(custom || 0);
  const amountToRecord = customAmount ?? pickedTotal;
  const toggle = (chargeId: string) => {
    const next = new Set(skipped);
    if (next.has(chargeId)) next.delete(chargeId);
    else next.add(chargeId);
    setSkipped(next);
  };
  const remindHref =
    total > 0
      ? whatsappHref(
          status.unit.phone,
          reminderMessage(detail.statement, backend.statementUrl(detail), cfg.lateFee.enabled ? cfg.lateFee : undefined),
        )
      : null;

  return (
    <Stack gap={0} mih="100dvh">
      <Group justify="space-between" p="md" style={{ borderBottom: "1px solid #eee" }} wrap="nowrap">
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
        <Group gap="xs" wrap="nowrap">
          {remindHref && (
            <ActionIcon
              component="a"
              href={remindHref}
              target="_blank"
              rel="noopener"
              variant="light"
              color="orange"
              size={52}
              radius="xl"
              aria-label="Send reminder on WhatsApp"
            >
              <IconBell size={26} />
            </ActionIcon>
          )}
          <ActionIcon variant="light" color="gray" size={52} radius="xl" onClick={onClose} aria-label="Close">
            <IconX size={28} />
          </ActionIcon>
        </Group>
      </Group>

      <Box p="md" style={{ flex: 1 }}>
        {detail.pending.length > 0 && (
          <Paper radius="lg" p="sm" mb="md" bg="#f1f3f5">
            <Group gap="xs" wrap="nowrap">
              <IconClock size={20} />
              <Text size="sm">
                Bank transfer {formatMoney(detail.pending.reduce((a, p) => a + p.amount, 0), cur)} — waiting for the
                treasurer to check
              </Text>
            </Group>
          </Paper>
        )}
        {custom === null ? (
          byMonth.length === 0 ? (
            <Paper p="lg" radius="lg" bg={COLORS.paid.bg} ta="center">
              <IconCheck size={48} color={COLORS.paid.border} stroke={3} />
              <Text fz={22} fw={700} c={COLORS.paid.text}>
                ادا شدہ — nothing due
              </Text>
              {status.advance > 0 && <Text c="dimmed">Advance: {formatMoney(status.advance, cur)}</Text>}
            </Paper>
          ) : (
            <Stack gap="md">
              {canChoose && byMonth.length > 0 && (status.due.length > 1 || skipped.size > 0) && (
                <Text size="sm" c="dimmed" ta="center">
                  ✓ = paying now · tap a line to leave it for later
                </Text>
              )}
              {byMonth.map(([key, lines]) => (
                <Paper key={key} withBorder radius="lg" p="sm">
                  <Text fw={700} c="dimmed" size="sm" mb={4}>
                    {monthTitle(lines[0].month, lines[0].kind)}
                  </Text>
                  {lines.map((l) => (
                    <DueRow key={l.chargeId} line={l} choosable={canChoose} paying={!skipped.has(l.chargeId)} onToggle={() => toggle(l.chargeId)} />
                  ))}
                </Paper>
              ))}
              <Group justify="space-between" px="sm" wrap="nowrap">
                <Text fz={22} fw={700}>
                  کل
                </Text>
                <Box ta="right">
                  <Text fz={40} fw={800} lh={1.1}>
                    {formatMoney(pickedTotal, cur)}
                  </Text>
                  {skipped.size > 0 && (
                    <Text size="sm" c="dimmed">
                      {formatMoney(total - pickedTotal, cur)} left for later · باقی
                    </Text>
                  )}
                </Box>
              </Group>
            </Stack>
          )
        ) : (
          <NumberPad value={custom} onChange={setCustom} currency={cur} total={pickedTotal} />
        )}

        {detail.receipts.length > 0 && custom === null && (
          <Stack gap={6} mt="lg">
            {detail.receipts.slice(0, 3).map((r) => (
              <ReceiptLine key={r.doc.id} record={r} phone={status.unit.phone} />
            ))}
          </Stack>
        )}
      </Box>

      <Stack gap="sm" p="md" style={{ borderTop: "1px solid #eee" }}>
        {methods.length > 1 && (
          <SimpleGrid cols={Math.min(methods.length, 3)} spacing="sm">
            {methods.map((m) => (
              <Button
                key={m.id}
                size="lg"
                h={56}
                px={6}
                variant={mode === m.id ? "filled" : "default"}
                color="dark"
                onClick={() => setMode(m.id)}
                styles={{ label: { fontSize: methods.length > 2 ? 16 : 20, whiteSpace: "normal", lineHeight: 1.1 } }}
              >
                {methodButtonLabel(m)}
              </Button>
            ))}
          </SimpleGrid>
        )}
        <Button
          size="xl"
          h={76}
          color="green"
          loading={busy}
          disabled={!(amountToRecord > 0)}
          leftSection={<IconCheck size={34} stroke={3} />}
          styles={{ label: { fontSize: 26 } }}
          onClick={async () => {
            setBusy(true);
            // Earmark only when something was unticked; otherwise the payment clears the oldest dues first.
            const chargeIds = skipped.size > 0 ? picked.map((l) => l.chargeId) : undefined;
            const r = await run(() =>
              backend.recordPayment({ unitId, amount: amountToRecord, mode, chargeIds, requestId: requestId.current }),
            );
            setBusy(false);
            if (r) setDone(r);
          }}
        >
          {formatMoney(amountToRecord, cur)} وصول
        </Button>
        <Button variant="subtle" color="gray" size="md" onClick={() => setCustom(custom === null ? "" : null)}>
          {custom === null ? "🔢 دوسری رقم (other amount)" : "← پوری رقم (full amount)"}
        </Button>
      </Stack>
    </Stack>
  );
}

function ReceiptLine({ record, phone }: { record: ReceiptRecord; phone?: string }) {
  const { backend } = useCollect();
  const s = record.snapshot;
  return (
    <Group justify="space-between" wrap="nowrap" style={{ opacity: record.cancelled ? 0.5 : 1 }}>
      <Text size="sm" c="dimmed">
        {s.no} · {new Date(s.issuedAt).toLocaleDateString("en-GB")} · {formatMoney(s.amount, s.currency)}
        {s.mode !== CASH_METHOD_ID ? ` · ${receiptMethodName(s)}` : ""}
      </Text>
      {record.cancelled ? (
        <Badge color="gray" size="sm">
          Cancelled
        </Badge>
      ) : (
        <ActionIcon
          component="a"
          href={whatsappHref(phone, receiptMessage(s, record.doc.contentHash, backend.receiptUrl(record)))}
          target="_blank"
          rel="noopener"
          variant="light"
          color="green"
          aria-label="Send receipt again"
        >
          <IconBrandWhatsapp size={18} />
        </ActionIcon>
      )}
    </Group>
  );
}

function DoneScreen({
  result,
  status,
  config,
  onClose,
}: {
  result: RecordResult;
  status: UnitStatus;
  config: CollectConfig;
  onClose: () => void;
}) {
  const { backend, run } = useCollect();
  const now = useTicker();
  const [undone, setUndone] = useState(false);
  const cur = config.currency;
  const method = config.methods.find((m) => m.id === result.payment.mode);

  if (!result.receipt) {
    return (
      <Stack align="center" justify="center" gap="lg" p="xl" mih="100dvh">
        <Center w={120} h={120} style={{ borderRadius: 999, background: "#868e96" }}>
          <IconClock size={80} color="white" />
        </Center>
        <Text fz={34} fw={800}>
          {formatMoney(result.payment.amount, cur)} {method?.icon ?? "🏦"}
        </Text>
        <Text fz={20} fw={700} ta="center">
          {config.unitWord} {status.unit.label} — sent to the treasurer to check {method?.name ?? "the bank"}
        </Text>
        <Text c="dimmed" ta="center">
          The receipt goes out once it&apos;s confirmed.
        </Text>
        <Button variant="default" size="lg" fullWidth onClick={onClose}>
          ← واپس
        </Button>
      </Stack>
    );
  }

  const r = result.receipt;
  const s = r.snapshot;
  const left = Math.max(0, new Date(r.doc.issuedAt).getTime() + UNDO_MINUTES * 60_000 - now);
  const canUndo = !undone && left > 0;

  if (undone) {
    return (
      <Stack align="center" justify="center" gap="lg" p="xl" mih="100dvh">
        <Center w={120} h={120} style={{ borderRadius: 999, background: "#868e96" }}>
          <IconArrowBackUp size={80} color="white" />
        </Center>
        <Text fz={26} fw={800} ta="center">
          {s.no} undone · واپس
        </Text>
        <Text c="dimmed" ta="center">
          Nothing was deleted — the receipt is kept and marked as undone.
        </Text>
        <Button variant="default" size="lg" fullWidth onClick={onClose}>
          ← واپس
        </Button>
      </Stack>
    );
  }

  return (
    <Stack align="center" justify="center" gap="lg" p="xl" mih="100dvh">
      <Center w={120} h={120} style={{ borderRadius: 999, background: "#2f9e5b" }}>
        <IconCheck size={80} color="white" stroke={3} />
      </Center>
      <Text fz={40} fw={800}>
        {formatMoney(s.amount, cur)}
      </Text>
      <Text fz={22} fw={700}>
        {s.unitWord} {s.unit} · {s.no}
      </Text>
      <Text size="xs" c="dimmed" ff="monospace">
        🔒 {fingerprint(r.doc.contentHash)}
      </Text>
      <Button
        component="a"
        href={whatsappHref(status.unit.phone, receiptMessage(s, r.doc.contentHash, backend.receiptUrl(r)))}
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
          No number saved — WhatsApp will ask who to send it to.
        </Text>
      )}
      <Button variant="default" size="lg" fullWidth onClick={onClose}>
        ← واپس
      </Button>
      {canUndo && (
        <Button
          variant="subtle"
          color="red"
          leftSection={<IconArrowBackUp size={18} />}
          onClick={async () => {
            if (!confirm(`Undo ${s.no}? Use this only for a mistake (wrong flat or amount).`)) return;
            const x = await run(() => backend.undoReceipt(r.doc.id));
            if (x) setUndone(true);
          }}
        >
          غلطی؟ Undo ({Math.floor(left / 60000)}:{String(Math.floor((left % 60000) / 1000)).padStart(2, "0")})
        </Button>
      )}
    </Stack>
  );
}

function CashSheet({ currency }: { currency: string }) {
  const cash = useLoad((b) => b.cashSummary());
  if (!cash) return <Loader />;
  return (
    <Stack>
      <Paper radius="lg" p="lg" bg="#fff8db" ta="center">
        <Text c="#8a6100" fw={700}>
          Give this to the treasurer · خزانچی کو دیں
        </Text>
        <Text fz={44} fw={800}>
          {formatMoney(cash.inHand, currency)}
        </Text>
        <Text size="sm" c="dimmed">
          {cash.receipts.length} cash receipts
          {cash.lastHandover
            ? ` since last handover (${new Date(cash.lastHandover.at).toLocaleDateString("en-GB")})`
            : ""}
        </Text>
      </Paper>
      <Text size="sm" c="dimmed">
        The treasurer confirms the handover on their phone — then this goes back to zero and both of you have a record.
      </Text>
      <Divider />
      <Stack gap={6}>
        {cash.receipts.map((r) => (
          <Group key={r.doc.id} justify="space-between">
            <Text size="sm">
              {r.snapshot.no} · {r.snapshot.unitWord} {r.snapshot.unit}
            </Text>
            <Text size="sm" fw={700}>
              {formatAmount(r.snapshot.amount)}
            </Text>
          </Group>
        ))}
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
    if (value === "" && (k === "0" || k === "00")) return;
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

/** Cash and bank keep their Urdu labels; other methods show their own name. */
function methodButtonLabel(m: PaymentMethod): string {
  if (m.id === CASH_METHOD_ID) return "💵 کیش";
  if (m.id === "bank") return "🏦 بینک";
  return `${m.icon} ${m.name}`;
}

/** One due line. When the payer may choose, tapping it moves it between "paying now" and "later". */
function DueRow({
  line,
  choosable,
  paying,
  onToggle,
}: {
  line: UnitStatus["due"][number];
  choosable: boolean;
  paying: boolean;
  onToggle: () => void;
}) {
  const body = (
    <Group justify="space-between" py={4} wrap="nowrap" style={{ opacity: paying ? 1 : 0.45 }}>
      <Group gap="sm" wrap="nowrap">
        {choosable &&
          (paying ? <IconSquareCheckFilled size={28} color="#2f9e5b" /> : <IconSquare size={28} color="#868e96" />)}
        <Text fz={28} lh={1}>
          {line.icon}
        </Text>
        <Text fz={18} td={paying ? undefined : "line-through"}>
          {line.name}
        </Text>
      </Group>
      <Text fz={24} fw={700} td={paying ? undefined : "line-through"}>
        {formatAmount(line.amount)}
      </Text>
    </Group>
  );
  if (!choosable) return body;
  return (
    <UnstyledButton w="100%" onClick={onToggle} aria-pressed={paying} aria-label={`${line.name} ${paying ? "paying now" : "later"}`}>
      {body}
    </UnstyledButton>
  );
}
