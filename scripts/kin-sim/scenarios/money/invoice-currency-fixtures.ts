import { KIN_DEFAULT_HOME_CURRENCY, KinRecordDetail } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SimHandle } from "../../types.ts";
import { scene, tap } from "./fixtures.ts";
import { invoice, invoiceShape, phoneInvoice } from "./invoice-fixtures.ts";
import { foreignCodes, rateRule } from "./rate-fixtures.ts";

const [foreign] = foreignCodes(KIN_DEFAULT_HOME_CURRENCY);
if (foreign === undefined) throw new Error("There are no supported foreign currencies");
const currency = foreign;
const decode = Schema.decodeUnknownSync(KinRecordDetail);

const holdForeign = (mode: "missing" | "estimate" | "settled") => async (sim: SimHandle) => {
  const rates = await rateRule(sim, mode === "missing" ? 0 : 1);
  await invoiceShape(
    (invoice) => {
      const settled = mode === "settled";
      const amount = { currency, minor: 120_000 };
      return decode({
        ...invoice,
        state: settled ? "done" : "waiting",
        balance: { currency, minor: settled ? 0 : amount.minor },
        received: { currency, minor: settled ? amount.minor : 0 },
        amount,
        late: !settled,
        payments: settled
          ? [
              {
                paymentId: "sim-settled-foreign-transfer",
                amount,
                received: { currency: KIN_DEFAULT_HOME_CURRENCY, minor: 9_720_000 },
                rate: "81",
                paidOn: "2026-12-01",
                note: "Bank settlement for printed proofs",
                recordedAt: "2026-12-01T10:00:00.000Z",
                voidedAt: null,
                receipt: null,
              },
            ]
          : [],
      });
    },
    [rates],
  )(sim);
};

export function invoiceCurrency(mode: "missing" | "set-rate" | "estimate" | "settled") {
  const button = `Set a rate for ${currency}`;
  return scene(
    `invoice.foreign-${mode}`,
    mode === "missing"
      ? "Foreign invoice has no rate"
      : mode === "set-rate"
        ? "The owner starts a rate for this invoice currency"
        : mode === "estimate"
          ? "Foreign invoice explains its estimated home amount"
          : "Foreign invoice shows its actual home-currency settlement",
    invoice,
    mode === "missing"
      ? `No ${currency} rate set, so no estimate.`
      : mode === "set-rate"
        ? "Exchange rates"
        : mode === "estimate"
          ? "Exact figures, invoices and exports stay in their own currency."
          : "Use this rate for estimates",
    {
      setup: holdForeign(mode === "set-rate" ? "missing" : mode),
      phone:
        mode === "set-rate"
          ? phoneInvoice + " → Set a rate"
          : mode === "estimate"
            ? phoneInvoice + " → tap the total estimate"
            : phoneInvoice,
      ...(mode === "set-rate" ? { steps: [tap(button)] } : {}),
      ...(mode === "estimate" ? { steps: [tap("Total about")] } : {}),
      covers:
        mode === "missing"
          ? ["web.money-estimate.loading-view-estimate-null"]
          : mode === "set-rate"
            ? ["web.money-estimate.variant-open"]
            : mode === "estimate"
              ? ["web.money-estimate.popover-kin-currency-estimate", "phone.rates.estimate-text"]
              : ["web.money-estimate.status-props-settled"],
    },
  );
}
