import { KinReceiptsResult, KinWorkListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { fixtureCurrency } from "./fixture-currency.ts";
import { replace } from "./list-variants.ts";
import { moreMoney, plainMoney } from "./money-plain.ts";
import { failedRead, hang, readFault, type FaultKind } from "./read-faults.ts";
import type { SimHandle, SimRule, SimScenario } from "./types.local.ts";

const method = "kin.work.receipts";
const open = { ...moreMoney, phone: "Open Money, then More, then Receipts" };
const catalogue = "web.receipts.failed-kin-receipts-loadfailed";

export function receiptsFault(
  kind: Extract<FaultKind, "busy" | "changed" | "invalid" | "offline">,
): SimScenario {
  const scenario = failedRead(kind, {
    id: "receipts",
    screen: "Receipts",
    method,
    what: "Couldn't load receipts",
    open,
    catalogue,
  });
  return {
    ...scenario,
    rules: [plainMoney, ...(scenario.rules ?? [])],
    steps: [{ do: "tap", target: "Receipts" }],
  };
}

export const receiptsLoading = {
  id: "other.receipts.loading",
  title: "Receipts: loading before the first read",
  covers: [
    "web.receipts.loading",
    "web.receipts.loading-kin-receipts-loadfailed",
    "web.receipts.loading-state-tag-loading",
  ],
  as: "owner",
  open,
  rules: [plainMoney, hang(method)],
  steps: [{ do: "tap", target: "Receipts" }],
  settle: { text: "Loading receipts" },
} satisfies SimScenario;

const receipt = (currency: string, n: number, long: boolean) =>
  ({
    key: `RCPT-${n}`,
    number: `RC-SIM-${String(n).padStart(3, "0")}`,
    state: n === 2 ? "dropped" : "done",
    receivedOn: "2026-12-02",
    amount: { minor: 490000 + 10000 * n, currency },
    receivedFrom: null,
    towards: long
      ? "Workshop materials and delivery, including the extra archival paper, book cloth, and specialist inks for the winter catalogue"
      : "Winter catalogue deposit",
    mode: "Bank transfer",
    reference: null,
    invoice: n % 3 === 0 ? "INV-1" : null,
    invoiceNumber: n % 3 === 0 ? "INV/SIM/001" : null,
    paymentId: null,
    advance: n === 1,
    document: null,
  }) as const;

export function receiptsCount(count: 0 | 1 | 160): SimScenario {
  const kind = count === 0 ? "empty" : count === 1 ? "one" : "huge";
  return {
    id: `other.receipts.${kind}`,
    title: `Receipts: ${count} on record`,
    covers: [
      `web.receipts.empty-state-tag-ready-receipts-length-0${count === 0 ? "" : "." + kind}`,
      ...(count === 1
        ? ["web.receipts.variant-receipt-advance", "web.receipts.variant-canmake"]
        : []),
      ...(count > 1
        ? ["web.receipts.many-receipts-length-shown-all", "web.receipts.variant-receipt-void"]
        : []),
    ],
    as: "owner",
    open,
    setup: async (sim) => {
      const currency = await fixtureCurrency(sim);
      await sim.setRules([
        plainMoney,
        {
          id: "other.receipts-fixture",
          match: { method },
          action: {
            kind: "replace",
            value: {
              receipts: Array.from({ length: count }, (_, index) =>
                receipt(currency, index + 1, count > 1),
              ),
            },
          },
        },
      ]);
    },
    steps:
      count === 0
        ? []
        : [
            {
              do: "tap",
              target: count === 1 ? "Receipts 1 receipt" : `Receipts ${count} receipts`,
            },
          ],
    settle: { text: count === 0 ? "Set-up" : count === 1 ? "RC-SIM-001" : `Show all ${count}` },
  };
}

const decodeInvoices = Schema.decodeUnknownSync(Schema.toCodecJson(KinWorkListResult));
const decodeReceipts = Schema.decodeUnknownSync(Schema.toCodecJson(KinReceiptsResult));
const advanceSummary = "Receipts 2 receipts, 1 to set against an invoice";
const receiptWrite = "kin.work.makeReceipt";
const invoiceList = "kin.work.list";
const applyLabel = "Set against invoice";
const submit = "Make receipt";

const advanceFixture =
  (extra: ReadonlyArray<SimRule> = []) =>
  async (sim: SimHandle) => {
    const [currency, { records }] = await Promise.all([
      fixtureCurrency(sim),
      sim.rpc("owner", invoiceList, { list: "invoices", states: ["waiting"] }).then(decodeInvoices),
    ]);
    const payer = records.find(({ key }) => key === "INV-1")?.party;
    if (payer == null)
      throw new Error("The lifecycle seed's open invoice with a payer is required");
    const receipts = decodeReceipts({
      receipts: [
        {
          ...receipt(currency, 1, false),
          receivedFrom: payer,
          document: { key: "D-7", title: "Winter catalogue proof" },
        },
        receipt(currency, 2, false),
      ],
    });
    await sim.setRules([plainMoney, replace(method, receipts), ...extra]);
  };

export const receiptBadges = {
  ...receiptsCount(1),
  id: "other.receipts.advance-and-void",
  title: "Receipts: an unapplied advance and a void receipt",
  covers: [
    "web.receipts.badge-info-kin-receipts-advance",
    "web.receipts.badge-secondary-kin-receipts-void",
    "web.receipts.variant-receipt-settable-null-canmake",
    "web.receipts.variant-receipt-settable-null-canmake-receipt-document-null",
  ],
  setup: advanceFixture(),
  steps: [{ do: "tap", target: advanceSummary }],
  settle: { text: "RC-SIM-002" },
} satisfies SimScenario;

const setAgainstSteps = [...receiptBadges.steps, { do: "tap", target: applyLabel }] as const;

const onInvoicePicker = (rule: SimRule): SimRule => ({
  ...rule,
  match: { method: invoiceList, payloadContains: { list: "invoices", limit: 50 } },
});

export const receiptInvoiceLoading = {
  ...receiptBadges,
  id: "other.receipts.invoice-loading",
  title: "Apply an advance: loading its possible invoices",
  covers: [
    "web.receipts.dialog-kin-receipts-setagainst",
    "web.receipts.variant-setting-null",
    "web.receipts.loading-invoices-undefined",
    "web.receipts.loading-2",
  ],
  setup: advanceFixture([onInvoicePicker(hang(invoiceList))]),
  steps: setAgainstSteps,
  settle: { text: "Loading invoices" },
} satisfies SimScenario;

export const receiptInvoiceFailed = {
  ...receiptInvoiceLoading,
  id: "other.receipts.invoice-failed",
  title: "Apply an advance: its invoices did not load",
  covers: ["web.receipts.banner-error-kin-invoices-loadfailed"],
  setup: advanceFixture([onInvoicePicker(readFault(invoiceList, "busy"))]),
  settle: { text: "Couldn't load invoices" },
} satisfies SimScenario;

const secondInvoice = "Winter proofing deposit";
export const receiptInvoicePicker = {
  ...receiptInvoiceLoading,
  id: "other.receipts.invoice-picker",
  title: "Apply an advance: choose the invoice",
  covers: ["web.receipts.popover"],
  async setup(sim) {
    const page = decodeInvoices(
      await sim.rpc("owner", invoiceList, { list: "invoices", states: ["waiting"] }),
    );
    const first = page.records.find(({ key }) => key === "INV-1");
    if (first === undefined) throw new Error("The lifecycle seed's open invoice is required");
    const { balance: _balance, ...withoutBalance } = first;
    const result = decodeInvoices({
      ...page,
      total: 2,
      records: [
        first,
        { ...withoutBalance, key: "INV-9901", recordId: "sim-invoice-proof", title: secondInvoice },
      ],
    });
    await advanceFixture([onInvoicePicker(replace(invoiceList, result))])(sim);
  },
  steps: [...setAgainstSteps, { do: "tap", target: "Pick an invoice" }],
  settle: { text: secondInvoice },
} satisfies SimScenario;

export const receiptApplyPending = {
  ...receiptInvoiceLoading,
  id: "other.receipts.apply-pending",
  title: "Apply an advance: recording the payment is still pending",
  covers: [
    "web.receipts.pending",
    "web.receipts.pending-kin-receipts-setagainst",
    "web.receipts.pending-kin-work-copy-cancel-2",
  ],
  setup: advanceFixture([hang(receiptWrite)]),
  steps: [...setAgainstSteps, { do: "tap", target: `${applyLabel} › ${applyLabel}` }],
  settle: { text: `${applyLabel} › Cancel` },
} satisfies SimScenario;

export const receiptApplyRefused = {
  ...receiptApplyPending,
  id: "other.receipts.apply-refused",
  title: "Apply an advance: the host refuses to record the payment",
  covers: ["web.receipts.banner-error-2"],
  setup: advanceFixture([readFault(receiptWrite, "refused")]),
  settle: { text: "You cannot read this part of the studio." },
} satisfies SimScenario;

export const receiptNew = {
  ...receiptBadges,
  id: "other.receipts.new-dialog",
  title: "Receipts: enter a new advance",
  covers: [
    "web.receipts.dialog",
    "web.receipts.dialog-kin-receipts-newreceipt",
    "web.receipts.variant-adding",
  ],
  steps: [...receiptBadges.steps, { do: "tap", target: "New receipt" }],
  settle: { text: "For money received before an invoice, such as an advance." },
} satisfies SimScenario;

export const receiptNewInvalid = {
  ...receiptNew,
  id: "other.receipts.invalid-amount",
  title: "New receipt: empty amount validation",
  covers: ["web.receipts.banner-error"],
  steps: [...receiptNew.steps, { do: "tap", target: submit }],
  settle: { text: "Enter the amount received, like 25,000." },
} satisfies SimScenario;

export const receiptNewPending = {
  ...receiptNew,
  id: "other.receipts.save-pending",
  title: "New receipt: making the receipt has not answered",
  covers: ["web.receipts.pending-kin-receipts-save", "web.receipts.pending-kin-work-copy-cancel"],
  setup: advanceFixture([hang(receiptWrite)]),
  steps: [
    ...receiptNew.steps,
    { do: "type", target: "Amount", value: "3700" },
    { do: "type", target: "What it is for", value: "Winter print workshop supplies" },
    { do: "tap", target: submit },
  ],
  settle: { text: submit },
} satisfies SimScenario;

export const receiptClientPicker = {
  ...receiptNew,
  id: "other.receipts.client-picker",
  title: "New receipt: choose the client who paid",
  covers: ["web.receipts.popover-kin-receipts-noclient"],
  steps: [...receiptNew.steps, { do: "tap", target: "Received from" }],
  settle: { text: "Orbit Dental Care" },
} satisfies SimScenario;

export const receiptModePicker = {
  ...receiptNew,
  id: "other.receipts.mode-picker",
  title: "New receipt: choose how the payment arrived",
  covers: ["web.receipts.popover-kin-receipts-nomode"],
  steps: [...receiptNew.steps, { do: "tap", target: "How it was paid" }],
  settle: { text: "Bank transfer" },
} satisfies SimScenario;
