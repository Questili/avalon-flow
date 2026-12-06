import { otherWebProof } from "./proof-expectations.ts";
import { replace } from "./list-variants.ts";
import { hang } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

const open = {
  web: "/kin/$environmentId/$orgId/money?list=invoices&task=INV-1",
  phone: "Open Money, Invoices, then INV-1",
};
const method = "kin.watches.list";
const forInvoice = (rule: ReturnType<typeof replace>) => ({
  ...rule,
  match: { method, payloadContains: { recordKey: "INV-1" } },
});
export const watchMissing = {
  id: "other.watch-line.no-watch",
  webProof: otherWebProof("other.watch-line.no-watch"),
  title: "Invoice: no watch line when there is no watch",
  covers: ["web.watch-line.loading-watch-undefined-view-null"],
  as: "owner",
  open,
  rules: [forInvoice(replace(method, { watches: [] }))],
  settle: { text: "Retainer, Orbit Dental Care" },
} satisfies SimScenario;

export const watchLookPending = {
  ...watchMissing,
  id: "other.watch-line.look-pending",
  webProof: otherWebProof("other.watch-line.look-pending"),
  title: "Invoice: Look now has not answered",
  covers: ["web.watch-line.pending-kin-watch-copy"],
  rules: [hang("kin.watches.look")],
  steps: [{ do: "tap", target: "Look now" }],
  settle: { text: "Look now" },
} satisfies SimScenario;
