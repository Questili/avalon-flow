import { scene } from "./fixtures.ts";
import { invoice, phoneInvoice, readInvoice } from "./invoice-fixtures.ts";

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
          const record = await readInvoice(sim);
          if (record.amount === undefined || record.dateAt === undefined)
            throw new Error("The seeded invoice needs its billed amount and issue date");
          await sim.rpc("owner", "kin.work.recordPayment", {
            key: record.key,
            amount: { minor: 10_000, currency: record.amount.currency },
            paidOn: record.dateAt.slice(0, 10),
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
