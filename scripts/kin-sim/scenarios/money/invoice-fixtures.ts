import { KinPayment, KinRecord, KinRecordDetail, KinWorkListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { SimHandle, SimRule } from "../../types.ts";
import { replace } from "./fixtures.ts";

export const invoice = "money?task=INV-1";
export const phoneInvoice = "Money → Invoices → Retainer, Orbit Dental Care (INV-1)";
export const invoiceList = "money?list=invoices";
export const phoneInvoices = "kin/:environmentId/:orgId/lists/invoices";
export const listMethod = "kin.work.list";
export const listMatch = { list: "invoices" };

const getItem = "kin.work.get";
const invoiceKey = { key: "INV-1" };
const decodeDetail = Schema.decodeUnknownSync(KinRecordDetail);
const encodeDetail = Schema.encodeSync(KinRecordDetail);
const decodeList = Schema.decodeUnknownSync(KinWorkListResult);
const encodeList = Schema.encodeSync(KinWorkListResult);
const dateOfPayment = Schema.decodeUnknownSync(KinPayment.fields.paidOn);
const decodeRow = Schema.decodeUnknownSync(KinRecord);

export async function readInvoice(sim: SimHandle) {
  return decodeDetail(await sim.rpc("owner", getItem, invoiceKey));
}

export function invoiceShape(
  transform: (record: ReturnType<typeof decodeDetail>) => ReturnType<typeof decodeDetail>,
  extraRules: ReadonlyArray<SimRule> = [],
) {
  return async (sim: SimHandle) => {
    const invoice = await readInvoice(sim);
    await sim.setRules([
      ...extraRules,
      replace(getItem, encodeDetail(transform(invoice)), invoiceKey),
      replace("kin.watches.list", { watches: [] }, { recordKey: invoiceKey.key }),
    ]);
  };
}

export const asDraft = (...rules: ReadonlyArray<SimRule>) =>
  invoiceShape((invoice) => {
    const { fields: _fields, watch: _watch, ...row } = invoice;
    return { ...row, state: "open", fields: {}, late: false };
  }, rules);

export const asVoided = (...rules: ReadonlyArray<SimRule>) =>
  invoiceShape(
    ({ watch: _watch, ...invoice }) => ({ ...invoice, state: "dropped", late: false }),
    rules,
  );

export function invoiceRows(count: number) {
  return async (sim: SimHandle) => {
    const source = decodeList(await sim.rpc("owner", listMethod, listMatch));
    const row = source.records[0];
    if (!row) throw new Error("The lifecycle seed has no invoice row");
    const pageSize = 50;
    const pages = Array.from({ length: Math.max(1, Math.ceil(count / pageSize)) }, (_, page) => {
      const offset = page * pageSize;
      const records = Array.from({ length: Math.min(count - offset, pageSize) }, (_, i) => {
        const index = offset + i;
        return decodeRow({
          ...row,
          key: `INV-${400 + index}`,
          recordId: `rec_money_sim_${400 + index}`,
          title: `Studio printing order ${index + 1}`,
          fields: { number: `SIM/${400 + index}` },
        });
      });
      return {
        ...replace(
          listMethod,
          encodeList({
            ...source,
            records,
            total: count,
            nextCursor: offset + pageSize < count ? `sim-invoice-page-${page + 1}` : null,
          }),
          page === 0 ? listMatch : { ...listMatch, cursor: `sim-invoice-page-${page}` },
        ),
        id: `invoice.page.${page}`,
      };
    });
    await sim.setRules(pages.reverse());
  };
}

export function partPayment(
  kind: "unreceipted" | "receipt" | "taken-back" | "credit" | "split",
  ...rules: ReadonlyArray<SimRule>
) {
  return invoiceShape((invoice) => {
    const currency = invoice.amount?.currency;
    if (currency === undefined || invoice.amount === undefined)
      throw new Error("The seeded invoice has no billed amount");
    const amount = { currency, minor: 120_000 };
    const voided = kind === "taken-back";
    const { watch: _watch, ...record } = invoice;
    return {
      ...record,
      balance: { currency, minor: invoice.amount.minor - (voided ? 0 : amount.minor) },
      received: { currency, minor: voided ? 0 : amount.minor },
      payments: [
        {
          paymentId: "sim-invoice-payment",
          amount,
          paidOn: dateOfPayment("2026-12-01"),
          note: kind === "credit" ? "Earlier deposit" : "Deposit for printed proofs",
          recordedAt: "2026-12-01T10:00:00.000Z",
          voidedAt: voided ? "2026-12-02T10:00:00.000Z" : null,
          ...(kind === "credit" ? { fromCredit: true, appliedCredit: "RCT-50" } : {}),
          ...(kind === "split"
            ? { splitCredit: "B-28", source: { _tag: "statement" as const } }
            : {}),
          receipt:
            kind === "receipt"
              ? {
                  key: "RCT-50",
                  number: "RCT-SIM-050",
                  document: "D-50",
                  receivedOn: dateOfPayment("2026-12-01"),
                  amount,
                }
              : null,
        },
      ],
    };
  }, rules);
}

export function quoteShape(state: "draft" | "declined", ...rules: ReadonlyArray<SimRule>) {
  return async (sim: SimHandle) => {
    const match = { key: "QT-2" };
    const quote = decodeDetail(await sim.rpc("owner", getItem, match));
    await sim.setRules([
      ...rules,
      replace(
        getItem,
        encodeDetail({
          ...quote,
          state: state === "draft" ? "open" : "dropped",
          fields: state === "draft" ? {} : quote.fields,
        }),
        match,
      ),
    ]);
  };
}

export const asQuoteDraft = quoteShape("draft");
