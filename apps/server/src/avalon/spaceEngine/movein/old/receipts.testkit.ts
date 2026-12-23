import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Numbers from "./numbering.testkit.ts";
import {
  AvalonChatError,
  type AvalonMoney,
  type AvalonOrgId,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";
import { AvalonRecords, paymentIdFor, type Writer } from "./AvalonRecords.ts";
import { dayIn, formatMoney } from "../../../work/money.ts";
import {
  isSuggestion,
  notedReceiptNumbers,
  ownerZone,
  type RecordRow,
  stillSuggestion,
} from "./recordRows.ts";
import { billedParty, billingClientId } from "./billTo.ts";
import { parseFields } from "./lists.ts";
import { defineList, isUnissuedDraft, listCurrency, listDef, PRESETS } from "./registers.ts";

/**
 * Receipts: money received, numbered per financial year, made once. Each numbered one stands on
 * a payment: an invoice's, or an advance's own, recorded as it is numbered and moved onto the
 * invoice it is set against. A payment's receipt keeps a number an import's note gave it. Only
 * this module ties a receipt to its payment and invoice.
 */

const RECEIPTS = "receipts";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

const isChatError = Schema.is(AvalonChatError);

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null);

/** `QST-RN/2026-27/001`: a number another system issued, by its shape. */
const ISSUED_SHAPE = /^([A-Za-z][A-Za-z0-9-]{0,7})\/(?:\d{2})?\d{2}-\d{2}\/(\d{1,9})$/;

const principalOf = (writer: Writer): AvalonWorkPrincipal | undefined =>
  writer.actor._tag === "person"
    ? { _tag: "person", personId: writer.actor.personId }
    : writer.actor._tag === "agent"
      ? { _tag: "agent", agentId: writer.actor.agentId }
      : undefined;

/**
 * The receipts list, made from Avalon's preset the first time the owner asks for a receipt. Its
 * series takes the prefix the old system's receipt numbers carry, so Avalon continues that series.
 */
export const receiptsList = Effect.fn("AvalonReceipts.list")(function* (orgId: AvalonOrgId) {
  const existing = yield* listDef(orgId, RECEIPTS);
  if (existing !== undefined) return existing;
  const sql = yield* SqlClient.SqlClient;
  const notes = yield* sql<{ note: string }>`SELECT note FROM avalon_record_payments
    WHERE org_id = ${orgId} AND origin_key LIKE 'import:%' AND note LIKE '%/%-%/%'
    ORDER BY payment_id LIMIT 10000`;
  const numbers = yield* notedReceiptNumbers(
    orgId,
    notes.map((row) => row.note),
  );
  const seen = new Map<string, { count: number; width: number }>();
  for (const number of new Set(numbers.values())) {
    const found = ISSUED_SHAPE.exec(number);
    // One Avalon couldn't write in its own form, `QST-RN/26-27/001`, says nothing of the series.
    if (found === null || `${found[1]}/26-27/${found[2]}`.length > Numbers.MAX_NUMBER_LENGTH)
      continue;
    const one = seen.get(found[1]!) ?? { count: 0, width: 1 };
    seen.set(found[1]!, {
      count: one.count + 1,
      width: Math.max(one.width, Math.min(6, found[2]!.length)),
    });
  }
  const [prefix, usual] = [...seen.entries()].toSorted((a, b) => b[1].count - a[1].count)[0] ?? [];
  const preset = PRESETS.receipts;
  const numbering =
    prefix === undefined || usual === undefined
      ? preset.numbering!
      : { prefix, series: "financial_year" as const, width: usual.width };
  yield* defineList(
    orgId,
    {
      _tag: "new",
      id: RECEIPTS,
      name: preset.name,
      prefix: preset.prefix,
      definition: {
        noun: preset.noun,
        states: preset.states,
        stateLabels: preset.stateLabels,
        defaultState: preset.defaultState,
        categories: preset.categories,
        fields: preset.fields,
        sensitive: preset.sensitive,
        amount: preset.amount,
        ...(yield* listCurrency(orgId)),
        ...(preset.dueLabel === undefined ? {} : { dueLabel: preset.dueLabel }),
        ...(preset.dateLabel === undefined ? {} : { dateLabel: preset.dateLabel }),
        numbering,
      },
    },
    yield* Clock.currentTimeMillis,
  ).pipe(
    // Two first receipts at once: the other made it, which is the same list.
    Effect.catchIf(
      (error) => isChatError(error) && error.reason === "conflict",
      () => Effect.void,
    ),
  );
  const made = yield* listDef(orgId, RECEIPTS);
  if (made === undefined) return yield* invalid("Avalon Flow couldn't make the receipts list.");
  return made;
});

/**
 * Ties a receipt to its payment and the payment's invoice, logged as a change. Written here only:
 * `AvalonRecords` refuses these fields from every other writer, so no one can point a receipt.
 */
const tie = Effect.fn("AvalonReceipts.tie")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  receipt: RecordRow,
  to: { readonly invoice: string; readonly payment: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const records = yield* AvalonRecords;
  const fields = parseFields(receipt.fieldsJson);
  const changes = (["invoice", "payment"] as const)
    .filter((field) => fields[field] !== to[field])
    .map((field) => ({ field, from: text(fields[field]), to: to[field] }));
  if (changes.length === 0) return;
  yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json,
      '$.invoice', ${to.invoice}, '$.payment', ${to.payment})
    WHERE org_id = ${orgId} AND record_id = ${receipt.recordId}`;
  yield* records.update(orgId, writer, receipt.key, {}, undefined, changes);
});

/** Records an advance's money on the receipt itself, which then stands on it. */
export const standOn = Effect.fn("AvalonReceipts.standOn")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  receipt: Pick<RecordRow, "recordId" | "key">,
  {
    amount,
    paidOn,
    originKey,
  }: { readonly amount: AvalonMoney; readonly paidOn: string; readonly originKey: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const paymentId = paymentIdFor(orgId, originKey);
  const now = yield* Clock.currentTimeMillis;
  const by = principalOf(writer);
  yield* sql`INSERT INTO avalon_record_payments (org_id, payment_id, record_id, amount_minor,
      currency, paid_on, note, origin_key, created_at, created_by_kind, created_by_id, withheld)
    VALUES (${orgId}, ${paymentId}, ${receipt.recordId}, ${amount.minor}, ${amount.currency},
      ${paidOn}, '', ${originKey}, ${now}, ${writer.actor._tag},
      ${by === undefined ? null : by._tag === "person" ? by.personId : by.agentId}, 0)`;
  yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.payment', ${paymentId})
    WHERE org_id = ${orgId} AND record_id = ${receipt.recordId}`;
  yield* (yield* AvalonRecords).update(orgId, writer, receipt.key, {}, undefined, [
    { field: "payment", from: null, to: `${formatMoney(amount)} on ${paidOn}` },
  ]);
});

/**
 * Why nothing can be set against this entry, if so: only an issued invoice or a list paid over
 * time is owed money, checked before a card is drawn and again in the write.
 */
export const againstRefusal = Effect.fn("AvalonReceipts.againstRefusal")(function* (
  orgId: AvalonOrgId,
  target: RecordRow,
) {
  if (target.takesPayments !== 1)
    return invalid(
      `${target.key} is not an invoice, so nothing can be set against it. Nothing changed.`,
    );
  if (target.state === "dropped")
    return invalid(`${target.key} is void; it takes no payments. Nothing changed.`);
  if (yield* isUnissuedDraft(orgId, target))
    return invalid(
      `${target.key} is a draft, so nothing is owed on it yet. Issue it first, then set the advance against it. Nothing changed.`,
    );
  return undefined;
});

/**
 * Sets an advance receipt against an invoice of the same client: a payment on the invoice of the
 * receipt's whole amount on the day it was received, its note the receipt's number, which takes
 * the place of the advance's own. Once only, to one invoice, and never more than the invoice
 * still owes.
 */
export const setAgainst = Effect.fn("AvalonReceipts.setAgainst")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  receiptKey: string,
  invoiceKey: string,
  receiptOnly: boolean,
) {
  const records = yield* AvalonRecords;
  const receipt = yield* records.get(orgId, receiptKey);
  if (receipt === undefined || receipt.registerId !== RECEIPTS)
    return yield* invalid(`${receiptKey} isn't a receipt. Nothing changed.`);
  const fields = parseFields(receipt.fieldsJson);
  const invoice = yield* records.get(orgId, invoiceKey);
  if (invoice === undefined) return yield* invalid(`No entry ${invoiceKey}. Nothing changed.`);
  const unpayable = yield* againstRefusal(orgId, invoice);
  if (unpayable !== undefined) return yield* unpayable;
  // Neither side counts as money yet: setting one against the other would make it count.
  const suggested = [receipt, invoice].find(isSuggestion);
  if (suggested !== undefined) return yield* invalid(stillSuggestion(suggested.key));
  if (
    receipt.partyId === null &&
    (invoice.registerId !== "invoices" ||
      billingClientId(invoice) !== null ||
      billedParty(invoice, undefined) === undefined)
  )
    return yield* invalid(
      `${receipt.key} names no client, so it can't be set against an invoice. Nothing changed.`,
    );
  const sql = yield* SqlClient.SqlClient;
  const held = typeof fields.payment === "string" ? fields.payment : undefined;
  let own: { readonly id: string; readonly paidOn: string } | undefined;
  if (held !== undefined) {
    const [payment] = yield* sql<{ voidedAt: number | null; recordId: string; paidOn: string }>`
      SELECT voided_at AS "voidedAt", record_id AS "recordId", paid_on AS "paidOn"
      FROM avalon_record_payments WHERE org_id = ${orgId} AND payment_id = ${held}`;
    // Void stays void: the money it stood on was taken back, so it stands on nothing new.
    if (payment === undefined || payment.voidedAt !== null)
      return yield* invalid(
        `${receipt.key} stood on a payment that was taken back, so it is void. Nothing changed. If the money did come in, record it as a new payment or advance.`,
      );
    // Its own payment moves onto the invoice; one an invoice already took was set before.
    if (payment.recordId === receipt.recordId) own = { id: held, paidOn: payment.paidOn };
    else {
      if (fields.invoice === invoice.key) return receipt.key;
      return yield* invalid(
        `${receipt.key} is already set against ${String(fields.invoice)}. Nothing changed.`,
      );
    }
  }
  if (receipt.amountMinor === null || receipt.currency === null || receipt.dateAt === null)
    return yield* invalid(`${receipt.key} has no amount or date to set against an invoice.`);
  if (invoice.partyId !== receipt.partyId)
    return yield* invalid(
      `${receipt.key} was received from another client than ${invoice.key}'s. Nothing changed.`,
    );
  const advance = { minor: receipt.amountMinor, currency: receipt.currency };
  // Moved, the money keeps the day it came in, whatever the receipt's date says since.
  const paidOn = own?.paidOn ?? dayIn(receipt.dateAt, yield* ownerZone(orgId));
  if (invoice.amountMinor !== null) {
    const owed = { minor: invoice.amountMinor - invoice.paid, currency: invoice.currency ?? "" };
    if (owed.currency !== advance.currency || owed.minor < advance.minor)
      return yield* invalid(
        `${invoice.key} has ${formatMoney(owed)} left to pay, less than the ${formatMoney(advance)} advance ${receipt.key}. Nothing changed.`,
      );
  }
  if (receiptOnly) return yield* invalid(MOVED_SINCE);
  const number = (yield* Numbers.issuedNumber(orgId, receipt.recordId)) ?? receipt.key;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      if (own !== undefined) {
        yield* sql`UPDATE avalon_record_payments SET voided_at = ${yield* Clock.currentTimeMillis}
          WHERE org_id = ${orgId} AND payment_id = ${own.id}`;
        yield* records.update(orgId, writer, receipt.key, {}, undefined, [
          {
            field: "payment",
            from: `${formatMoney(advance)} on ${paidOn}`,
            to: `set against ${invoice.key}`,
          },
        ]);
      }
      const { paymentId } = yield* records.pay(orgId, writer, invoice.key, {
        amount: advance,
        paidOn,
        note: number,
        originKey: `receipt:${receipt.recordId}${held === undefined ? "" : `:after:${held}`}`,
      });
      yield* records.link(orgId, writer, receipt.recordId, {
        kind: "record",
        target: invoice.recordId,
        relation: "relates",
        label: invoice.key,
      });
      yield* tie(orgId, writer, receipt, { invoice: invoice.key, payment: paymentId });
      return receipt.key;
    }),
  );
});

/** An agent's receipt judged to move no money finds that it would, in its own transaction. */
const MOVED_SINCE =
  "What this receipt stands on changed while Avalon Flow was making it, so nothing was made or recorded. Call avalon_receipt again.";
