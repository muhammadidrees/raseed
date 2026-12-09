"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge, Box, Button, Group, Menu, SegmentedControl, Text } from "@mantine/core";
import { HttpBackend } from "@/lib/collect/http-backend";
import { LocalBackend } from "@/lib/collect/local-backend";
import { TEMPLATES } from "@/lib/collect/templates";
import { monthLabel, type UnitStatus } from "@/lib/collect/ledger";
import { isAdminRole, type Month } from "@/lib/collect/types";
import { useCollect } from "./CollectProvider";

export const COLORS = {
  paid: { bg: "#e6f7ee", border: "#2f9e5b", text: "#1b6b3c" },
  advance: { bg: "#e7f1ff", border: "#1c7ed6", text: "#164f8a" },
  partial: { bg: "#fff4e0", border: "#f08c00", text: "#9a5700" },
  unpaid: { bg: "#ffe9e9", border: "#e03131", text: "#a51d1d" },
};
export type Tone = keyof typeof COLORS;

/** Colour of a unit button: green = nothing owed, blue = paid ahead, orange = part paid, red = owes. */
export function toneOf(s: UnitStatus): Tone {
  if (s.totalDue === 0) return s.advance > 0 ? "advance" : "paid";
  return s.current === "partial" ? "partial" : "unpaid";
}

/** "Nov 2026", or "Old dues" for the opening balance. */
export function monthTitle(m: Month, kind?: string) {
  return kind === "opening" ? "پرانا بقایا · Old dues" : monthLabel(m);
}

export function useTicker(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function downloadText(filename: string, text: string, type = "text/csv;charset=utf-8") {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Demo bar. Public demo (/collect): data lives in this browser, one phone
 * plays both roles. A real organization still on example data: says so, and
 * on the admin screen the owner can wipe it and start for real (never on the
 * collector's screen). Hidden otherwise.
 */
export function DemoBar({ admin = false }: { admin?: boolean }) {
  const { backend, session, refresh } = useCollect();
  const router = useRouter();
  if (backend instanceof HttpBackend) return <ExampleDataBar backend={backend} admin={admin} />;
  if (!(backend instanceof LocalBackend) || !session) return null;
  const members = backend.demo.members();
  return (
    <Box className="no-print" bg="#1a1b1e" c="white" px="sm" py={6}>
      <Group justify="space-between" gap="xs" wrap="nowrap" maw={1100} mx="auto">
        <Group gap={6} wrap="nowrap">
          <Badge color="yellow" variant="filled" size="sm">
            Demo
          </Badge>
          <SegmentedControl
            size="xs"
            value={session.member.id}
            data={members.map((m) => ({
              value: m.id,
              label: `${m.role === "collector" ? "👷" : "🧾"} ${m.name}`,
            }))}
            onChange={(id) => {
              backend.demo.actAs(id);
              refresh();
              const m = members.find((x) => x.id === id);
              router.push(m && isAdminRole(m.role) ? "/collect/admin" : "/collect");
            }}
          />
        </Group>
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <Button size="compact-xs" variant="subtle" color="gray.4">
              Reset
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Label>Start the demo again as…</Menu.Label>
            {TEMPLATES.map((t) => (
              <Menu.Item
                key={t.id}
                leftSection={<Text fz={18}>{t.icon}</Text>}
                rightSection={backend.demo.template() === t.id ? <Badge size="xs">now</Badge> : null}
                onClick={() => {
                  if (!confirm(`Start again as "${t.name}"? Everything entered in this demo will be lost.`)) return;
                  backend.demo.reset(t.id);
                  refresh();
                  router.push("/collect");
                }}
              >
                <Text size="sm">{t.name}</Text>
                <Text size="xs" c="dimmed">
                  {t.description}
                </Text>
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      </Group>
    </Box>
  );
}

function ExampleDataBar({ backend, admin }: { backend: HttpBackend; admin: boolean }) {
  const { session } = useCollect();
  const [busy, setBusy] = useState(false);
  if (!session?.org.demo) return null;
  const owner = admin && session.member.role === "owner";
  return (
    <Box className="no-print" bg="#1a1b1e" c="white" px="sm" py={6}>
      <Group justify="space-between" gap="xs" wrap="nowrap" maw={1100} mx="auto">
        <Group gap={6} wrap="nowrap">
          <Badge color="yellow" variant="filled" size="sm">
            Example data
          </Badge>
          <Text size="xs" c="gray.4" lineClamp={1}>
            Shared by everyone in {session.org.name}
          </Text>
        </Group>
        {owner && (
          <Button
            size="compact-xs"
            variant="subtle"
            color="gray.4"
            loading={busy}
            onClick={async () => {
              if (!confirm("Wipe the example data and start for real? Everything entered so far will be deleted.")) return;
              setBusy(true);
              try {
                await backend.demo.reset();
                window.location.reload();
              } catch (e) {
                setBusy(false);
                alert(e instanceof Error ? e.message : String(e));
              }
            }}
          >
            Start for real
          </Button>
        )}
      </Group>
    </Box>
  );
}

export function AdminLink() {
  const { session, paths } = useCollect();
  if (!session || !isAdminRole(session.member.role)) return null;
  return (
    <Button component={Link} href={paths.admin} variant="light" size="compact-sm">
      Admin
    </Button>
  );
}

export function Muted({ children }: { children: React.ReactNode }) {
  return (
    <Text size="sm" c="dimmed">
      {children}
    </Text>
  );
}
