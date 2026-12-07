import { otherWebProof } from "./proof-expectations.ts";
import { KinRecordKey } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { fixtureCurrency } from "./fixture-currency.ts";
import { replace } from "./list-variants.ts";
import { hang } from "./read-faults.ts";
import type { SimHandle, SimScenario } from "./types.local.ts";

const invoice = "INV-1";
const key = "CN-1";
const invoiceOpen = {
  web: "/kin/$environmentId/$orgId/money?list=invoices&task=INV-1",
  phone: "Open Money, Invoices, then INV-1",
};
const creditOpen = {
  web: "/kin/$environmentId/$orgId/money?list=credit_notes&task=CN-1",
  phone: "Open Money, Credit notes, then CN-1",
};
const decodeDraft = Schema.decodeUnknownSync(Schema.Struct({ key: KinRecordKey }));
const draft = "kin.work.draftCreditNote";
const nextNumber = "kin.work.nextNumber";

async function seedDraft(sim: SimHandle) {
  const response = decodeDraft(
    await sim.rpc("owner", draft, {
      invoice,
      amount: { minor: 70000, currency: await fixtureCurrency(sim) },
      reason: "The catalogue proof did not need its second round.",
      originKey: "kin-sim-other-credit-note",
    }),
  );
  if (response.key !== key) {
    throw new Error(
      `Credit note expected ${key} from a clean lifecycle instance; got ${response.key}`,
    );
  }
}

export const creditDraft = {
  id: "other.credit-note.draft",
  title: "Credit note: actions on a draft",
  covers: [
    "web.credit-note-row.variant-can-issue",
    "web.credit-note-row.variant-can-makepdf",
    "web.credit-note-row.variant-can-void",
  ],
  as: "owner",
  setup: seedDraft,
  open: creditOpen,
  settle: { text: "Make its PDF" },
} satisfies SimScenario;

export const creditNextNumber = {
  ...creditDraft,
  id: "other.credit-note.checking-number",
  title: "Credit note: number is still being checked before Issue",
  covers: [
    "web.credit-note-row.loading-kin-invoices-readingnumber",
    "web.credit-note-row.variant-asking-issue-next-reading",
  ],
  rules: [hang(nextNumber)],
  steps: [{ do: "tap", target: "Issue" }],
  settle: { text: "Checking the next number…" },
} satisfies SimScenario;

export const creditIssuePending = {
  ...creditDraft,
  id: "other.credit-note.issue-pending",
  webProof: otherWebProof("other.credit-note.issue-pending"),
  title: "Credit note: Issue submitted and still pending",
  covers: ["web.credit-note-row.pending-kin-credit-notes-issue", "web.credit-note-row.pending"],
  rules: [replace(nextNumber, { number: "CN/SIM/001" }), hang("kin.work.issue")],
  steps: [
    { do: "tap", target: "Issue" },
    { do: "tap", target: "Issue CN/SIM/001? › Issue" },
  ],
  settle: { text: "Make its PDF" },
} satisfies SimScenario;

export const creditVoidPending = {
  ...creditDraft,
  id: "other.credit-note.void-pending",
  webProof: otherWebProof("other.credit-note.void-pending"),
  title: "Credit note: Void submitted and still pending",
  covers: ["web.credit-note-row.pending-kin-credit-notes-voidaction"],
  rules: [hang("kin.work.void")],
  steps: [
    { do: "tap", target: "Void" },
    { do: "tap", target: "Void CN-1? › Void" },
  ],
  settle: { text: "Make its PDF" },
} satisfies SimScenario;

const editSteps = [
  { do: "tap", target: "More" },
  { do: "tap", target: "Credit note" },
] as const;
export const creditInvalid = {
  id: "other.credit-note.invalid-amount",
  title: "Credit note: a zero amount cannot be saved",
  covers: ["web.credit-note-row.banner-error"],
  as: "owner",
  open: invoiceOpen,
  steps: [
    ...editSteps,
    { do: "type", target: "Amount", value: "0" },
    { do: "tap", target: "Save draft" },
  ],
  settle: { text: "Enter an amount above zero." },
} satisfies SimScenario;

export const creditSavePending = {
  ...creditInvalid,
  id: "other.credit-note.save-pending",
  webProof: otherWebProof("other.credit-note.save-pending"),
  title: "Credit note: Save draft is still in progress",
  covers: [
    "web.credit-note-row.pending-kin-credit-notes-savedraft",
    "web.credit-note-row.pending-kin-work-copy-cancel",
  ],
  rules: [hang(draft)],
  steps: [
    ...editSteps,
    { do: "type", target: "Amount", value: "700" },
    { do: "type", target: "Reason", value: "One proof round was enough." },
    { do: "tap", target: "Save draft" },
  ],
  settle: { text: "Save draft" },
} satisfies SimScenario;
