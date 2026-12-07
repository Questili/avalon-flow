import { scene } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.no-payments",
  "Issued invoice with no payments yet",
  invoice,
  "No payments yet.",
  {
    phone: phoneInvoice,
    webStateProof: {
      kind: "ordinary-state",
      contrast: {
        setup: async (sim) => {
          await sim.rpc("owner", "kin.work.recordPayment", {
            key: "INV-1",
            amount: { minor: 10000, currency: "INR" },
            paidOn: "2026-12-06",
            note: "Fixture retainer part payment",
            clientRequestId: "sim-proof-invoice-part-payment",
          });
        },
        ready: { target: "contains:Fixture retainer part payment", scroll: true },
      },
    },
    covers: [
      "web.invoice-actions-result.empty-invoice-payments-length-0",
      "phone.entry.body",
      "phone.entry.can-pay",
      "phone.invoice.payments",
    ],
  },
);
