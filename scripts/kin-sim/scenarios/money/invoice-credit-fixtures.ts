import { KIN_DEFAULT_HOME_CURRENCY, KinRecordDetail } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SimRule } from "../../types.ts";
import { invoiceShape } from "./invoice-fixtures.ts";

const decodeDetail = Schema.decodeUnknownSync(KinRecordDetail);

export function creditOffer(...rules: ReadonlyArray<SimRule>) {
  return invoiceShape(
    (invoice) =>
      decodeDetail({
        ...invoice,
        creditOffer: {
          receipt: "RCT-50",
          amount: {
            minor: 120_000,
            currency: invoice.amount?.currency ?? KIN_DEFAULT_HOME_CURRENCY,
          },
          receivedOn: "2026-12-01",
        },
      }),
    rules,
  );
}

export const withCredit = creditOffer();

export function invoiceHistory(count: number) {
  return invoiceShape((invoice) =>
    decodeDetail({
      ...invoice,
      sent: Array.from({ length: count }, (_, index) => ({
        to: [`accounts+${index + 1}@orbitdental.example`],
        subject: `Copy ${index + 1} of the December retainer`,
        at: "2026-12-01T10:00:00.000Z",
        threadId: null,
      })),
      links: [
        ...invoice.links,
        ...Array.from({ length: count }, (_, index) => ({
          kind: "record",
          relation: "evidence",
          target: `rec_money_sim_invoice_pdf_${index + 1}`,
          chatId: null,
          label: "Invoice PDF",
          createdAt: "2026-12-01T10:00:00.000Z",
          record: {
            recordId: `rec_money_sim_invoice_pdf_${index + 1}`,
            key: `D-${60 + index}`,
            title: `December retainer, issued PDF copy ${index + 1}`,
          },
        })),
      ],
    }),
  );
}
