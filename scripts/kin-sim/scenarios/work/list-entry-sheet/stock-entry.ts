import { formatKinMoney, KIN_DEFAULT_HOME_CURRENCY } from "@t3tools/contracts";
import { stockDef, stockFixture, stockKey, stockOpen } from "../one-list/stock.ts";
import { fixture, rule, type Fixture } from "../read-states.ts";
import { object } from "../shaped-answers.ts";

const payAmount = 8_500;
const unit = (minor: number) => ({ minor, currency: KIN_DEFAULT_HOME_CURRENCY });
const takeBack = `Take back: ${formatKinMoney(payAmount, KIN_DEFAULT_HOME_CURRENCY, { cents: "always" })}`;
const team =
  "Everyone on the team sees this. Amounts and private details stay hidden from anyone without Money.";

export function stockEntry(
  state:
    | "status"
    | "date"
    | "calendar"
    | "team"
    | "stop-repeat"
    | "retired"
    | "late"
    | "payments-empty"
    | "payments-one"
    | "payments-huge"
    | "take-back"
    | "take-back-pending"
    | "editing",
) {
  const editing = state === "editing";
  const recordsPayment = state.startsWith("payments-") || state.startsWith("take-back");
  const payments = state === "payments-empty" ? 0 : state === "payments-huge" ? 120 : 1;
  const scroll = (text: string) => ({ do: "scroll", target: text }) as const;
  const steps: Record<typeof state, NonNullable<Fixture["steps"]>> = {
    status: [{ do: "tap", target: "role:button:Status" }],
    date: [{ do: "tap", target: 'css:[role="dialog"] button[aria-label^="Counted on:"]' }],
    calendar: [
      { do: "tap", target: 'css:[role="dialog"] button[aria-label^="Counted on:"]' },
      { do: "tap", target: "role:menuitem:Pick a date" },
    ],
    team: [scroll(team)],
    "stop-repeat": [
      { do: "tap", target: "role:button:Stop repeating" },
      scroll("role:button:Stop repeating"),
    ],
    retired: [scroll("No longer used")],
    late: [],
    "payments-empty": [scroll("No payments yet.")],
    "payments-one": [scroll("Tue, Nov 24 · Payment 1 for a batch of printing slips")],
    "payments-huge": [scroll("Tue, Nov 24 · Payment 120 for a batch of printing slips")],
    "take-back": [{ do: "tap", target: `role:button:${takeBack}` }],
    "take-back-pending": [
      { do: "tap", target: `role:button:${takeBack}` },
      { do: "tap", target: 'css:[role="alertdialog"] button:text-is("Take back")' },
      scroll(`role:button:${takeBack}`),
    ],
    editing: [
      { do: "tap", target: 'css:[role="dialog"] button[aria-label^="Amount:"]' },
      { do: "type", target: "role:textbox:Amount", value: "500" },
      { do: "tap", target: "role:button:Save" },
      scroll("Restock by"),
    ],
  };
  const entries = {
    status: ["web.list-entry-sheet.menu-4"],
    date: ["web.list-entry-sheet.menu"],
    calendar: ["web.list-entry-sheet.menu-2"],
    team: ["web.list-entry-sheet.variant-whosees-null"],
    "stop-repeat": [
      "web.list-entry-sheet.role-canchange-2",
      "web.list-entry-sheet.pending-kin-lists-entry-stoprepeat",
    ],
    retired: ["web.list-entry-sheet.variant-field-retired"],
    late: [
      "web.list-entry-sheet.sheet",
      "web.list-entry-sheet.loading-due-null",
      "web.list-entry-sheet.badge-error-kin-lists-late",
    ],
    "payments-empty": ["web.list-entry-sheet.empty-entry-payments-length-0"],
    "payments-one": ["web.list-entry-sheet.empty-entry-payments-length-0.one"],
    "payments-huge": ["web.list-entry-sheet.empty-entry-payments-length-0.huge"],
    "take-back": ["web.list-entry-sheet.dialog-kin-lists-entry-takebacktitle"],
    "take-back-pending": ["web.list-entry-sheet.pending-kin-lists-entry-takeback"],
    editing: [
      "web.list-entry-sheet.pending-6",
      "web.list-entry-sheet.pending-7",
      "web.list-entry-sheet.pending-8",
      "web.list-entry-sheet.pending-9",
      "web.list-entry-sheet.pending-kin-yes-no",
      "web.list-entry-sheet.pending-3",
      "web.list-entry-sheet.pending-kin-lists-entry-addfile",
    ],
  }[state];
  const pendingQuery =
    state === "take-back-pending"
      ? "kin.work.voidPayment"
      : state === "stop-repeat" || editing
        ? "kin.work.update"
        : null;

  return fixture({
    id: `work.list-entry-sheet.stock-${state}`,
    title: `Pilot stock entry: ${state}`,
    as: "owner",
    open: {
      web: `${stockOpen.web}?task=${stockKey}`,
      phone: `${stockOpen.phone} (Open the first entry)`,
    },
    covers: entries,
    steps: steps[state],
    setup: stockFixture(
      {
        ...stockDef,
        ...(state === "team" ? { team: true, teamSince: 0 } : {}),
        ...(recordsPayment ? { payments: true } : {}),
      },
      (item) => ({
        ...item,
        state: "open",
        ...(editing ? { amount: unit(40_000) } : {}),
        ...(state === "stop-repeat" ? { repeat: { every: "days", days: 7 } } : {}),
        ...(recordsPayment
          ? {
              amount: unit(2_000_000),
              balance: unit(2_000_000 - payments * payAmount),
              payments: Array.from({ length: payments }, (_, i) => ({
                paymentId: `stock-payment-${i + 1}`,
                amount: unit(payAmount),
                paidOn: "2026-11-24",
                note: `Payment ${i + 1} for a batch of printing slips`,
                recordedAt: "2026-11-24T12:00:00.000Z",
                voidedAt: null,
              })),
            }
          : {}),
        fields: { ...object(item.fields), checked: "no" },
      }),
      pendingQuery === null ? [] : [rule(pendingQuery, { kind: "hang" }, { key: stockKey })],
    ),
    proofRules: [
      "work.kin.access.me.replace",
      "work.kin.work.lists.replace",
      "work.kin.work.get.replace",
      ...(pendingQuery === null ? [] : [`work.${pendingQuery}.hang`]),
    ],
    marker: {
      status: { text: "Counted" },
      date: { text: "Tomorrow" },
      calendar: { button: "Go to the Next Month" },
      team: { text: team },
      "stop-repeat": { button: "Stop repeating", disabled: true },
      retired: { text: "No longer used" },
      late: { text: "Overdue" },
      "payments-empty": { text: "No payments yet." },
      "payments-one": { text: "Tue, Nov 24 · Payment 1 for a batch of printing slips" },
      "payments-huge": { text: "Tue, Nov 24 · Payment 120 for a batch of printing slips" },
      "take-back": { text: "Take this payment back?" },
      "take-back-pending": { button: takeBack, disabled: true },
      editing: { button: "Save", disabled: true },
    }[state],
  });
}
