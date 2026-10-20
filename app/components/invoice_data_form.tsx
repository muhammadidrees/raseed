"use client";

import { useEffect, useState } from "react";
import { useForm, UseFormReturnType } from "@mantine/form";
import {
  TextInput,
  Button,
  Group,
  Stack,
  ActionIcon,
  Text,
  NumberInput,
  Select,
  Anchor,
  Collapse,
  Modal,
  Box,
  Paper,
  Tooltip,
  Alert,
} from "@mantine/core";
import { MonthPickerInput, DatePickerInput } from "@mantine/dates";
import { InvoiceData } from "../types";
import { useInvoiceDataContext } from "../context/InvoiceDataContext";
import { useUnsavedChanges } from "../context/UnsavedChangesContext";
import { describeBonus, describePayoutWindow, quarterOf } from "../utils/bonus";
import {
  IconTrash,
  IconCurrencyEuro,
  IconGift,
  IconCheck,
  IconAlertTriangle,
} from "@tabler/icons-react";
import { randomId } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";

const TERM_DESCRIPTIONS: Record<string, string> = {
  due_on_receipt: "Payment expected immediately upon receipt",
  net_15: "Due 15 days after invoice date",
  net_30: "Due 30 days after invoice date — standard business term",
  net_60: "Due 60 days after invoice date — common for large contracts",
  custom: "Set your own number of days",
};

const MONTH_OPTIONS = Array.from({ length: 12 }, (_, m) => ({
  value: String(m),
  label: new Date(2000, m, 1).toLocaleString("default", { month: "long" }),
}));

const TERM_DAYS: Record<string, number> = {
  due_on_receipt: 0,
  net_15: 15,
  net_30: 30,
  net_60: 60,
};

function computeDueDate(
  invoiceDate: Date,
  dueTerms: string,
  customDueDays?: number,
): Date {
  const date = new Date(invoiceDate);
  const days =
    dueTerms === "custom" ? (customDueDays ?? 0) : (TERM_DAYS[dueTerms] ?? 0);
  date.setDate(date.getDate() + days);
  return date;
}

function onFromSubmit(
  form: UseFormReturnType<InvoiceData>,
  setFormData: React.Dispatch<React.SetStateAction<InvoiceData>>,
  periodStart: Date | null,
  periodEnd: Date | null,
  customPeriod: boolean,
) {
  const values = form.getValues();
  setFormData({
    ...values,
    periodStart: customPeriod && periodStart ? periodStart : undefined,
    periodEnd: customPeriod && periodEnd ? periodEnd : undefined,
  });
  notifications.show({
    color: "green",
    title: "Invoice Data Saved",
    message: "Invoice Data has been saved successfully",
  });
}

/** Compare the fields that are actually persisted, ignoring date (always reset to now) and period (session-only). */
function hasPersistableChanges(
  current: InvoiceData,
  saved: InvoiceData,
): boolean {
  if (current.dueTerms !== saved.dueTerms) return true;
  if ((current.customDueDays ?? null) !== (saved.customDueDays ?? null))
    return true;
  if (JSON.stringify(current.items) !== JSON.stringify(saved.items))
    return true;
  return false;
}

export default function InvoiceDataForm() {
  const { invoiceFromData: formData, setFormData } = useInvoiceDataContext();
  const { markUnsaved } = useUnsavedChanges();

  // Salary is stored in its own localStorage key — separate from personal info
  const [monthlySalary, setMonthlySalary] = useState<number | string>("");
  const [salaryLoaded, setSalaryLoaded] = useState(false);
  const [bonusModalOpen, setBonusModalOpen] = useState(false);
  const [bonusPercent, setBonusPercent] = useState<number | string>(25);
  const [spreadMonths, setSpreadMonths] = useState<number | string>(3);
  const [bonusTeam, setBonusTeam] = useState<string>("Engineering");
  // Month the contractor's company starts Q1 in (0 = January). Remembered in
  // its own localStorage key and saved on each bonus item, so changing it
  // later doesn't re-number bonuses already on an invoice.
  const [bonusQ1Start, setBonusQ1Start] = useState<string>("0");
  // Default to the current quarter, counted from the Q1 start month.
  const [bonusQuarter, setBonusQuarter] = useState<string>(() =>
    String(quarterOf(new Date(), 0)),
  );

  useEffect(() => {
    const stored = localStorage.getItem("monthlySalary");
    if (stored) setMonthlySalary(parseFloat(stored));
    setSalaryLoaded(true);
    const storedQ1Start = Number(localStorage.getItem("bonusQ1StartMonth"));
    if (
      Number.isInteger(storedQ1Start) &&
      storedQ1Start > 0 &&
      storedQ1Start < 12
    ) {
      setBonusQ1Start(String(storedQ1Start));
      setBonusQuarter(String(quarterOf(new Date(), storedQ1Start)));
    }
  }, []);

  const handleQ1StartChange = (value: string | null) => {
    if (!value) return;
    setBonusQ1Start(value);
    // Keep "current quarter" selected under the new numbering.
    setBonusQuarter(String(quarterOf(new Date(), Number(value))));
    localStorage.setItem("bonusQ1StartMonth", value);
  };

  useEffect(() => {
    if (!salaryLoaded) return;
    if (monthlySalary !== "" && monthlySalary !== 0) {
      localStorage.setItem("monthlySalary", String(monthlySalary));
    } else {
      localStorage.removeItem("monthlySalary");
    }
  }, [monthlySalary, salaryLoaded]);

  // Period dates are session-only (not persisted) — managed as local state
  const [customPeriod, setCustomPeriod] = useState(false);
  const [periodStart, setPeriodStart] = useState<Date | null>(null);
  const [periodEnd, setPeriodEnd] = useState<Date | null>(null);
  const [periodError, setPeriodError] = useState<string | null>(null);
  const [currentValues, setCurrentValues] = useState<InvoiceData>(formData);

  const form = useForm<InvoiceData>({
    mode: "uncontrolled",
    initialValues: formData,
    onValuesChange: (values) => setCurrentValues(values),
  });

  const savedPeriodStart = formData.periodStart
    ? new Date(formData.periodStart)
    : null;
  const savedPeriodEnd = formData.periodEnd
    ? new Date(formData.periodEnd)
    : null;
  const currentPeriodStart = customPeriod ? periodStart : null;
  const currentPeriodEnd = customPeriod ? periodEnd : null;
  const hasPeriodChanges =
    (currentPeriodStart?.getTime() ?? null) !==
      (savedPeriodStart?.getTime() ?? null) ||
    (currentPeriodEnd?.getTime() ?? null) !==
      (savedPeriodEnd?.getTime() ?? null);
  const hasChanges =
    hasPersistableChanges(currentValues, formData) || hasPeriodChanges;

  useEffect(() => {
    markUnsaved("Invoice Data", hasChanges);
  }, [hasChanges]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    form.setValues(formData);
    setCurrentValues(formData);
    const hasSavedPeriod = Boolean(formData.periodStart && formData.periodEnd);
    setCustomPeriod(hasSavedPeriod);
    setPeriodStart(
      formData.periodStart ? new Date(formData.periodStart) : null,
    );
    setPeriodEnd(formData.periodEnd ? new Date(formData.periodEnd) : null);
    setPeriodError(null);
  }, [formData]); // eslint-disable-line react-hooks/exhaustive-deps

  // When the selected month changes, keep custom period in sync with new month
  const handleMonthChange = (value: string | null) => {
    const date = value ? new Date(value) : new Date();
    form.setFieldValue("date", date);
    if (customPeriod) {
      setPeriodStart(new Date(date.getFullYear(), date.getMonth(), 1));
      setPeriodEnd(new Date(date.getFullYear(), date.getMonth() + 1, 0));
      setPeriodError(null);
    }
  };

  const enableCustomPeriod = () => {
    const date: Date = form.getValues().date ?? new Date();
    setPeriodStart(new Date(date.getFullYear(), date.getMonth(), 1));
    setPeriodEnd(new Date(date.getFullYear(), date.getMonth() + 1, 0));
    setPeriodError(null);
    setCustomPeriod(true);
  };

  const resetCustomPeriod = () => {
    setPeriodStart(null);
    setPeriodEnd(null);
    setPeriodError(null);
    setCustomPeriod(false);
  };

  const handlePeriodStartChange = (value: string | null) => {
    const date = value ? new Date(value) : null;
    setPeriodStart(date);
    setPeriodError(null);
    // Clear end if it's now before new start
    if (date && periodEnd && periodEnd < date) {
      setPeriodEnd(null);
    }
  };

  const handlePeriodEndChange = (value: string | null) => {
    const date = value ? new Date(value) : null;
    setPeriodEnd(date);
    setPeriodError(null);
  };

  // Pro-rate calculator — session-only, derived from custom period + monthlySalary
  const intervalDays =
    customPeriod && periodStart && periodEnd
      ? Math.round((periodEnd.getTime() - periodStart.getTime()) / 86400000) + 1
      : 0;
  const daysInMonth = new Date(
    (currentValues.date ?? new Date()).getFullYear(),
    (currentValues.date ?? new Date()).getMonth() + 1,
    0,
  ).getDate();
  const proRatedAmount =
    monthlySalary && intervalDays > 0
      ? (Number(monthlySalary) / daysInMonth) * intervalDays
      : null;

  const [proRateAdded, setProRateAdded] = useState<string | null>(null);
  const [highlightedItemIdx, setHighlightedItemIdx] = useState<number | null>(
    null,
  );
  const applyProRatedAmount = () => {
    if (proRatedAmount === null) return;
    const rounded = Math.round(proRatedAmount * 100) / 100;
    const fullRate = Number(monthlySalary);
    const items = form.getValues().items;
    const targetIdx =
      items.findIndex((it) => !it.isBonusPayout && it.price === fullRate) !== -1
        ? items.findIndex((it) => !it.isBonusPayout && it.price === fullRate)
        : items.findIndex(
            (it) =>
              !it.isBonusPayout && (it.price === 0 || it.price === rounded),
          );
    if (targetIdx !== -1) {
      form.setFieldValue(`items.${targetIdx}.price`, rounded);
      setProRateAdded(`Updated item ${targetIdx + 1} amount ↓`);
      setHighlightedItemIdx(targetIdx);
    } else {
      form.insertListItem("items", {
        description: "",
        quantity: 1,
        price: rounded,
        key: randomId(),
      });
      const newIdx = form.getValues().items.length;
      setProRateAdded("Added to invoice items ↓");
      setHighlightedItemIdx(newIdx);
    }
    setTimeout(() => {
      setProRateAdded(null);
      setHighlightedItemIdx(null);
    }, 2500);
  };

  const handleSubmit = () => {
    if (customPeriod) {
      if (!periodStart || !periodEnd) {
        setPeriodError("Both period dates are required");
        return;
      }
      if (periodEnd < periodStart) {
        setPeriodError("End date must be after start date");
        return;
      }
    }
    onFromSubmit(form, setFormData, periodStart, periodEnd, customPeriod);
  };

  const fields = form.getValues().items.map((item, index) => {
    const invoiceDate = currentValues.date ?? new Date();
    const monthName = new Date(invoiceDate).toLocaleString("default", {
      month: "long",
    });
    const bonusInfo =
      item.isBonusPayout && item.bonusMeta
        ? describeBonus(item.bonusMeta, invoiceDate)
        : null;
    const payoutWindow = item.bonusMeta
      ? describePayoutWindow(
          item.bonusMeta.quarter,
          item.bonusMeta.months,
          item.bonusMeta.q1StartMonth,
        )
      : "";
    return (
      <Group
        key={item.key}
        style={{
          borderRadius: 6,
          padding: "4px 6px",
          margin: "-4px -6px",
          transition: "background 0.4s ease",
          background:
            highlightedItemIdx === index
              ? "var(--mantine-color-teal-light)"
              : "transparent",
        }}
      >
        {item.isBonusPayout ? (
          <TextInput
            style={{ flex: 4 }}
            value={
              bonusInfo?.description ??
              item.description ??
              `Bonus Payout - ${monthName}`
            }
            readOnly
            leftSection={
              <Tooltip
                label="Bonus payout — description, installment and month are auto-derived from the invoice date. Delete and re-add to change team, quarter or amount."
                withArrow
                multiline
                w={240}
              >
                <span style={{ display: "inline-flex", cursor: "help" }}>
                  <IconGift size="0.9rem" />
                </span>
              </Tooltip>
            }
            rightSection={
              bonusInfo?.outsideWindow ? (
                <Tooltip
                  label={`The Q${item.bonusMeta?.quarter} bonus is paid out ${payoutWindow}, so ${monthName} is outside its payout window — installment has been clamped. Change the invoice month or re-add the bonus with the correct quarter.`}
                  withArrow
                  multiline
                  w={240}
                >
                  <span style={{ display: "inline-flex", cursor: "help" }}>
                    <IconAlertTriangle
                      size="0.9rem"
                      color="var(--mantine-color-yellow-6)"
                    />
                  </span>
                </Tooltip>
              ) : !item.bonusMeta ? (
                <Tooltip
                  label="This bonus item is in the old format. Delete and re-add it via the Bonus Payout button to use the new one."
                  withArrow
                  multiline
                  w={260}
                >
                  <span style={{ display: "inline-flex", cursor: "help" }}>
                    <IconAlertTriangle
                      size="0.9rem"
                      color="var(--mantine-color-orange-6)"
                    />
                  </span>
                </Tooltip>
              ) : null
            }
            styles={{ input: { fontStyle: "italic", opacity: 0.85 } }}
          />
        ) : (
          <TextInput
            placeholder="Description"
            withAsterisk
            style={{ flex: 4 }}
            key={form.key(`items.${index}.description`)}
            {...form.getInputProps(`items.${index}.description`)}
          />
        )}

        <NumberInput
          placeholder="Qty"
          style={{ flex: 1 }}
          key={form.key(`items.${index}.quantity`)}
          {...form.getInputProps(`items.${index}.quantity`)}
        />
        <NumberInput
          placeholder="Amount"
          style={{ flex: 1 }}
          key={form.key(`items.${index}.price`)}
          {...form.getInputProps(`items.${index}.price`)}
          hideControls
          rightSection={<IconCurrencyEuro />}
        />

        <ActionIcon
          color="red"
          disabled={index === 0}
          onClick={() => form.removeListItem("items", index)}
        >
          <IconTrash size="1rem" />
        </ActionIcon>
      </Group>
    );
  });

  return (
    <form onSubmit={form.onSubmit(handleSubmit)}>
      <Stack>
        <Stack gap={4}>
          <MonthPickerInput
            mt="md"
            label="Invoice Date"
            placeholder="Invoice Date"
            withAsterisk
            key={form.key("date")}
            {...form.getInputProps("date")}
            onChange={handleMonthChange}
          />
          <Collapse expanded={customPeriod}>
            <Group mt="xs" grow align="flex-start">
              <DatePickerInput
                label="Period start"
                placeholder="Start date"
                value={periodStart}
                onChange={handlePeriodStartChange}
                error={periodError && !periodStart ? periodError : null}
              />
              <DatePickerInput
                label="Period end"
                placeholder="End date"
                value={periodEnd}
                onChange={handlePeriodEndChange}
                minDate={periodStart ?? undefined}
                error={
                  periodError && periodStart && !periodEnd ? periodError : null
                }
              />
            </Group>
            {periodError && periodStart && periodEnd && (
              <Text size="xs" c="red" mt={4}>
                {periodError}
              </Text>
            )}
          </Collapse>
          <Text size="xs" c="dimmed" mt={4}>
            {customPeriod ? (
              <>
                Custom period active —{" "}
                <Anchor size="xs" onClick={resetCustomPeriod}>
                  reset to full month
                </Anchor>
              </>
            ) : (
              <Anchor size="xs" onClick={enableCustomPeriod}>
                Customize period
              </Anchor>
            )}
          </Text>
        </Stack>

        {customPeriod &&
          periodStart &&
          periodEnd &&
          (() => {
            // Pre-fill monthly rate from first item if not already set
            if (!monthlySalary) {
              const firstItem = form.getValues().items[0];
              if (firstItem?.price) setMonthlySalary(firstItem.price);
            }
            const isFullMonth = intervalDays === daysInMonth;
            return (
              <Paper withBorder p="sm" radius="md">
                <Text size="xs" c="dimmed" fw={500} mb={2}>
                  Pro-rate calculator
                </Text>
                {isFullMonth ? (
                  <Text size="xs" c="dimmed" lh={1.5}>
                    Period covers the full month — adjust the dates to calculate
                    a pro-rated amount.
                  </Text>
                ) : (
                  <>
                    <Text size="xs" c="dimmed" mb="xs" lh={1.5}>
                      If you worked only part of the month, enter your full
                      monthly rate to calculate the proportional amount for this
                      period.
                    </Text>
                    <NumberInput
                      label="Monthly rate"
                      size="xs"
                      value={monthlySalary}
                      onChange={setMonthlySalary}
                      hideControls
                      rightSection={<IconCurrencyEuro size="0.8rem" />}
                      mb="xs"
                    />
                    {proRatedAmount !== null ? (
                      <>
                        <Text size="xs" c="dimmed" mb="xs">
                          (€{Number(monthlySalary).toLocaleString()} ÷{" "}
                          {daysInMonth} days) × {intervalDays} days ={" "}
                          <Text span fw={600}>
                            €{proRatedAmount.toFixed(2)}
                          </Text>
                        </Text>
                        <Button
                          size="xs"
                          variant="light"
                          color={proRateAdded ? "teal" : "blue"}
                          leftSection={
                            proRateAdded ? <IconCheck size={13} /> : undefined
                          }
                          fullWidth
                          onClick={applyProRatedAmount}
                        >
                          {proRateAdded ?? "Apply to invoice"}
                        </Button>
                      </>
                    ) : (
                      <Text size="xs" c="dimmed">
                        Enter your monthly rate above to calculate the pro-rated
                        amount
                      </Text>
                    )}
                  </>
                )}
              </Paper>
            );
          })()}

        <Select
          mt="md"
          label="Payment Terms"
          placeholder="Select payment terms"
          description="When payment is expected"
          withAsterisk
          data={[
            { value: "due_on_receipt", label: "Due on Receipt" },
            { value: "net_15", label: "Net 15" },
            { value: "net_30", label: "Net 30" },
            { value: "net_60", label: "Net 60" },
            { value: "custom", label: "Custom" },
          ]}
          renderOption={({ option }) => (
            <Stack gap={1} py={2}>
              <Text size="sm" fw={500}>
                {option.label}
              </Text>
              <Text size="xs" c="dimmed">
                {TERM_DESCRIPTIONS[option.value]}
              </Text>
            </Stack>
          )}
          allowDeselect={false}
          key={form.key("dueTerms")}
          {...form.getInputProps("dueTerms")}
        />

        {form.getValues().dueTerms === "custom" && (
          <NumberInput
            mt="md"
            label="Custom Days"
            placeholder="Enter number of days"
            description="Number of days after invoice date"
            withAsterisk
            min={1}
            max={365}
            key={form.key("customDueDays")}
            {...form.getInputProps("customDueDays")}
          />
        )}

        {currentValues.dueTerms && (
          <Group gap={6} mt={-4}>
            <Text size="xs" c="dimmed">
              Due date:
            </Text>
            <Text size="xs" fw={600}>
              {computeDueDate(
                currentValues.date ?? new Date(),
                currentValues.dueTerms,
                currentValues.customDueDays,
              ).toLocaleDateString("default", {
                day: "numeric",
                month: "long",
                year: "numeric",
              })}
            </Text>
          </Group>
        )}

        {fields.length > 0 ? (
          <Group>
            <Text fw={500} size="sm">
              Invoice Items
            </Text>
          </Group>
        ) : (
          <Text c="dimmed" ta="center">
            No items added...
          </Text>
        )}

        {form
          .getValues()
          .items.some((it) => it.isBonusPayout && !it.bonusMeta) && (
          <Alert
            variant="light"
            color="yellow"
            radius="sm"
            icon={<IconAlertTriangle size="1rem" />}
            title="Bonus payout format has changed"
            py="xs"
          >
            <Text size="xs" lh={1.5}>
              Some bonus items are still in the old format. Delete and re-add
              them via{" "}
              <Text span fw={500}>
                Add Bonus Payout
              </Text>{" "}
              to use the new one.
            </Text>
          </Alert>
        )}

        {fields}

        <Group align="center" mb="xl" grow>
          <Button
            onClick={() =>
              form.insertListItem("items", {
                description: "",
                quantity: 1,
                price: 0,
                key: randomId(),
              })
            }
            variant="light"
          >
            Add item
          </Button>
          <Button
            variant="light"
            color="violet"
            leftSection={<IconGift size="1rem" />}
            onClick={() => {
              if (!monthlySalary) {
                const firstItem = form.getValues().items[0];
                if (firstItem?.price) setMonthlySalary(firstItem.price);
              }
              setBonusModalOpen(true);
            }}
          >
            Add Bonus Payout
          </Button>
        </Group>

        <Modal
          opened={bonusModalOpen}
          onClose={() => setBonusModalOpen(false)}
          title="Bonus Payout"
          size="lg"
          centered
        >
          <Stack gap="sm">
            <NumberInput
              label="Monthly Salary"
              placeholder="Your monthly salary"
              min={0}
              hideControls
              value={monthlySalary}
              onChange={setMonthlySalary}
              rightSection={<IconCurrencyEuro size="1rem" />}
            />
            <Select
              label="Quarter 1 starts in"
              description="Your company's first quarter — e.g. April if Q3 is Oct–Dec. Remembered for next time."
              data={MONTH_OPTIONS}
              value={bonusQ1Start}
              onChange={handleQ1StartChange}
              allowDeselect={false}
            />
            <Group grow>
              <TextInput
                label="Team"
                description="Shown in the description"
                value={bonusTeam}
                onChange={(e) => setBonusTeam(e.currentTarget.value)}
              />
              <Select
                label="Quarter"
                description="Current quarter by default"
                data={[1, 2, 3, 4].map((q) => ({
                  value: String(q),
                  label: `Q${q} · paid ${describePayoutWindow(q, Number(spreadMonths), Number(bonusQ1Start))}`,
                }))}
                value={bonusQuarter}
                onChange={(v) => v && setBonusQuarter(v)}
                allowDeselect={false}
              />
            </Group>
            <Group grow>
              <NumberInput
                label="Bonus %"
                description="% of monthly salary"
                min={1}
                max={100}
                value={bonusPercent}
                onChange={setBonusPercent}
                rightSection={
                  <Text size="xs" c="dimmed">
                    %
                  </Text>
                }
              />
              <NumberInput
                label="Spread over"
                description="Number of months"
                min={1}
                max={12}
                value={spreadMonths}
                onChange={setSpreadMonths}
              />
            </Group>

            {(() => {
              const salary = Number(monthlySalary);
              const pct = Number(bonusPercent);
              const months = Number(spreadMonths);
              const quarter = Number(bonusQuarter);
              const q1StartMonth = Number(bonusQ1Start);
              const invoiceDate = form.getValues().date ?? new Date();
              const { description, outsideWindow } = describeBonus(
                {
                  quarter,
                  team: bonusTeam || "Team",
                  months,
                  q1StartMonth,
                },
                invoiceDate,
              );
              const invoiceMonthName = new Date(invoiceDate).toLocaleString(
                "default",
                { month: "long" },
              );
              const amount =
                salary > 0 && pct > 0 && months > 0
                  ? (salary * pct) / 100 / months
                  : null;
              return (
                <Paper
                  withBorder
                  p="sm"
                  radius="sm"
                  style={{ borderColor: "var(--mantine-color-violet-filled)" }}
                >
                  <Text size="xs" c="dimmed" mb={4}>
                    Preview (auto-updates each month)
                  </Text>
                  <Text size="sm" fw={500}>
                    {description}
                  </Text>
                  {outsideWindow && (
                    <Group gap={6} mt={4} wrap="nowrap" align="flex-start">
                      <IconAlertTriangle
                        size="0.9rem"
                        color="var(--mantine-color-yellow-6)"
                        style={{ flexShrink: 0, marginTop: 2 }}
                      />
                      <Text size="xs" c="dimmed">
                        The Q{quarter} bonus is paid out{" "}
                        {describePayoutWindow(quarter, months, q1StartMonth)},
                        so an invoice dated {invoiceMonthName} is outside its
                        payout window.
                        Pick the quarter whose payout months include{" "}
                        {invoiceMonthName}.
                      </Text>
                    </Group>
                  )}
                  {amount ? (
                    <>
                      <Text size="xs" c="dimmed" mt={4}>
                        (€{salary} × {pct}%) ÷ {months}{" "}
                        {months === 1 ? "month" : "months"} = €
                        {amount.toFixed(2)}
                      </Text>
                      <Text size="sm" c="violet.5" fw={600} mt={2}>
                        €{amount.toFixed(2)}
                      </Text>
                    </>
                  ) : (
                    <Text size="sm" c="dimmed">
                      Enter salary to see amount
                    </Text>
                  )}
                </Paper>
              );
            })()}

            <Group mt="sm" justify="flex-end">
              <Button
                variant="default"
                onClick={() => setBonusModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                color="violet"
                disabled={!monthlySalary || !bonusTeam.trim()}
                onClick={() => {
                  const salary = Number(monthlySalary);
                  const pct = Number(bonusPercent);
                  const months = Number(spreadMonths);
                  const quarter = Number(bonusQuarter);
                  const bonusAmount = (salary * pct) / (100 * months);
                  const invoiceDate = form.getValues().date ?? new Date();
                  const meta = {
                    quarter,
                    team: bonusTeam.trim(),
                    months,
                    q1StartMonth: Number(bonusQ1Start),
                  };
                  // Snapshot a description so legacy render paths (or a
                  // freshly deserialized item without meta) still have text.
                  const { description } = describeBonus(meta, invoiceDate);
                  form.insertListItem("items", {
                    description,
                    quantity: 1,
                    price: parseFloat(bonusAmount.toFixed(2)),
                    key: randomId(),
                    isBonusPayout: true,
                    bonusMeta: meta,
                  });
                  setBonusModalOpen(false);
                }}
              >
                Add to Invoice
              </Button>
            </Group>
          </Stack>
        </Modal>

        <Group align="center" mb="xl" grow>
          <Button type="submit" disabled={!hasChanges}>
            Save
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
