"use client";

import { useState } from "react";
import { Alert, Button, Container, Paper, SegmentedControl, SimpleGrid, Stack, Text, Title, UnstyledButton } from "@mantine/core";
import type { TemplateId } from "@/lib/collect/templates";

type Template = { id: TemplateId; icon: string; name: string; description: string };

/** First visit of an organization that hasn't started Collect: the owner picks a starting template. */
export function SetupScreen({
  slug,
  orgName,
  canStart,
  templates,
}: {
  slug: string;
  orgName: string;
  canStart: boolean;
  templates: Template[];
}) {
  const [template, setTemplate] = useState<TemplateId>("building");
  const [sample, setSample] = useState<"yes" | "no">("yes");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canStart) {
    return (
      <Container size={420} py={60}>
        <Title order={3}>{orgName}</Title>
        <Text c="dimmed" mt="sm">
          Collect isn&apos;t set up here yet. Ask the owner to open this page and start it.
        </Text>
      </Container>
    );
  }

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/collect/v1/orgs/${encodeURIComponent(slug)}/setup`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ template, sample: sample === "yes" }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { message?: string } | null)?.message ?? "Couldn't start");
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <Container size={560} py="xl" px="md">
      <Stack gap="lg">
        <div>
          <Title order={2}>Start Collect for {orgName}</Title>
          <Text c="dimmed" mt={4}>
            Pick the closest fit — every word, charge and payment method can be changed later in Settings.
          </Text>
        </div>

        <SimpleGrid cols={{ base: 1, xs: 3 }} spacing="sm">
          {templates.map((t) => (
            <UnstyledButton key={t.id} onClick={() => setTemplate(t.id)} aria-pressed={template === t.id}>
              <Paper
                withBorder
                p="md"
                radius="md"
                h="100%"
                style={{
                  borderColor: template === t.id ? "var(--mantine-color-brand-6)" : undefined,
                  borderWidth: template === t.id ? 2 : 1,
                }}
              >
                <Text fz={28}>{t.icon}</Text>
                <Text fw={600} mt={4}>
                  {t.name}
                </Text>
                <Text size="xs" c="dimmed">
                  {t.description}
                </Text>
              </Paper>
            </UnstyledButton>
          ))}
        </SimpleGrid>

        <Stack gap={6}>
          <SegmentedControl
            value={sample}
            onChange={(v) => setSample(v as "yes" | "no")}
            data={[
              { value: "yes", label: "With example data" },
              { value: "no", label: "Start empty" },
            ]}
          />
          <Text size="sm" c="dimmed">
            {sample === "yes"
              ? "Two months of made-up payments and receipts, to try it out with your committee. You can wipe it and start for real at any time."
              : "Your settings only, starting this month. Add your units on the admin screen. Receipts you issue are kept for good."}
          </Text>
        </Stack>

        {error && <Alert color="red">{error}</Alert>}
        <Button size="lg" onClick={start} loading={busy}>
          Start
        </Button>
      </Stack>
    </Container>
  );
}
