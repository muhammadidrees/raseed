"use client";

import { useMemo, useState } from "react";
import { Alert, Anchor, Group, List, Stack, Text, ThemeIcon } from "@mantine/core";
import {
  IconAlertTriangle,
  IconCheck,
  IconCircleCheck,
  IconExclamationCircle,
  IconShieldCheck,
} from "@tabler/icons-react";
import { usePersonalFormContext } from "../context/PersonalInfoContext";
import { useCompanyFormContext } from "../context/CompanyInfoContext";
import { useInvoiceDataContext } from "../context/InvoiceDataContext";
import { useBankFormContext } from "../context/BankInfoContext";
import { useUnsavedChanges } from "../context/UnsavedChangesContext";
import { useInvoiceShell } from "../context/InvoiceShellContext";
import { runPreSendCheck, type CheckResult, type PreSendReport } from "@/lib/pre-send-check";

/** Runs the pre-send check over the saved invoice data (what the PDF uses). */
export function usePreSendCheck(): PreSendReport {
  const { personalFormData } = usePersonalFormContext();
  const { companyFormData } = useCompanyFormContext();
  const { invoiceFromData } = useInvoiceDataContext();
  const { bankFromData } = useBankFormContext();
  const { unsaved } = useUnsavedChanges();
  const { templateConfig } = useInvoiceShell();

  return useMemo(
    () =>
      runPreSendCheck({
        personal: personalFormData,
        bank: bankFromData,
        company: companyFormData,
        invoice: invoiceFromData,
        config: templateConfig,
        unsavedSections: Object.entries(unsaved)
          .filter(([, dirty]) => dirty)
          .map(([k]) => k),
      }),
    [personalFormData, bankFromData, companyFormData, invoiceFromData, templateConfig, unsaved],
  );
}

function ResultIcon({ level }: { level: CheckResult["level"] }) {
  if (level === "error")
    return (
      <ThemeIcon color="red" size={18} radius="xl" variant="light">
        <IconExclamationCircle size={13} />
      </ThemeIcon>
    );
  if (level === "warning")
    return (
      <ThemeIcon color="orange" size={18} radius="xl" variant="light">
        <IconAlertTriangle size={12} />
      </ThemeIcon>
    );
  return (
    <ThemeIcon color="teal" size={18} radius="xl" variant="light">
      <IconCheck size={12} />
    </ThemeIcon>
  );
}

export function PreSendCheckPanel({ report }: { report: PreSendReport }) {
  const [showPassed, setShowPassed] = useState(false);
  const { results, errors, warnings } = report;
  const problems = results.filter((r) => r.level !== "ok");
  const passed = results.filter((r) => r.level === "ok");

  const color = errors ? "red" : warnings ? "orange" : "teal";
  const title = errors
    ? `${errors} problem${errors > 1 ? "s" : ""} could get this invoice rejected`
    : warnings
      ? `Looks OK — ${warnings} thing${warnings > 1 ? "s" : ""} worth a second look`
      : "Ready to send";
  const icon = errors ? (
    <IconExclamationCircle size={18} />
  ) : warnings ? (
    <IconAlertTriangle size={18} />
  ) : (
    <IconCircleCheck size={18} />
  );

  return (
    <Alert color={color} variant="light" icon={icon} title={title} radius="md">
      <Stack gap="xs">
        {problems.length > 0 && (
          <List spacing={6} size="sm" center={false}>
            {problems.map((r) => (
              <List.Item key={r.id} icon={<ResultIcon level={r.level} />}>
                <Text size="sm" fw={500}>
                  {r.title}
                </Text>
                {r.detail && (
                  <Text size="xs" c="dimmed">
                    {r.detail}
                  </Text>
                )}
              </List.Item>
            ))}
          </List>
        )}

        {passed.length > 0 && (
          <>
            {showPassed && (
              <List spacing={4} size="sm">
                {passed.map((r) => (
                  <List.Item key={r.id} icon={<ResultIcon level="ok" />}>
                    <Text size="sm">{r.title}</Text>
                  </List.Item>
                ))}
              </List>
            )}
            <Group gap={6}>
              <IconShieldCheck size={14} style={{ opacity: 0.6 }} />
              <Text size="xs" c="dimmed">
                {passed.length} check{passed.length > 1 ? "s" : ""} passed ·{" "}
                <Anchor
                  component="button"
                  type="button"
                  size="xs"
                  onClick={() => setShowPassed((s) => !s)}
                >
                  {showPassed ? "hide" : "show"}
                </Anchor>{" "}
                · Checked in your browser, nothing is uploaded.
              </Text>
            </Group>
          </>
        )}
      </Stack>
    </Alert>
  );
}
