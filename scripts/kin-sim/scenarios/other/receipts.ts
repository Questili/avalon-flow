import { fixtureCurrency } from "./fixture-currency.ts";
import { moreMoney, plainMoney } from "./money-plain.ts";
import { failedRead, hang, type FaultKind } from "./read-faults.ts";
import type { SimScenario } from "./types.local.ts";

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
