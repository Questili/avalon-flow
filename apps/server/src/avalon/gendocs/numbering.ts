import { capText } from "../text.ts";
import {
  AvalonChatError,
  type AvalonNumberingRule,
  type AvalonOrgId,
  type AvalonRecordState,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { billedParty, billingClientId, hasBillTo } from "../work/billTo.ts";
import type { Documented } from "./amounts.ts";
import { followsCodingAgent } from "../lead/OutsideContent.ts";
import { CodingAgentTap, markedKey } from "../work/keyCall.ts";
import { companyMoney } from "../work/companyProfile.ts";
import {
  CREDIT_NOTE_TAP,
  CREDIT_NOTE_VOID,
  AvalonRecords,
  type Writer,
} from "../work/AvalonRecords.ts";
import { AVALON_OWN_REFUSAL, refuseAvalonOwn } from "../people/AvalonAccess.ts";
import { accountsForTax, isMoney, parseFields } from "../work/lists.ts";
import { dayIn, financialYearOf, formatMoney } from "../work/money.ts";
import {
  stillSuggestion,
  endOfDay,
  issuedInvoice,
  issuedNumber as recordRowsIssuedNumber,
  notFound,
  ownerZone,
  receiptNumbersIn,
  type RecordRow,
  termsDays,
  workFailure,
} from "../work/recordRows.ts";
import { playbookThreshold } from "../work/playbooks.ts";
import { type ListDef, listDef, numberingOf, unknownList } from "../work/registers.ts";
import { addDays } from "../dayText.ts";

/**
 * Numbers a list issues (CGST Rule 46(b)): consecutive within a series, at most 16 characters of
 * letters, digits, hyphen and slash, unique for a financial year. Issued by the server in one
 * transaction when an entry is issued, bound to it for good, and never reused: a voided entry
 * keeps its number, so the series has no gaps.
 */

export const MAX_NUMBER_LENGTH = 16;
/** A number Avalon keeps but never continues: one in no series of the list's rule. */
export const IMPORTED_SERIES = "imported";

/**
 * Where an issued number sits: `OBK/2026-27/013` and `OBK/26-27/013` in the list's series for
 * 26-27, `INV/2026/004` in the one for 2026 when the company's year starts in January
 * (`startMonth` 1), `OBK/13` in a running one, anything else in a series Avalon never continues.
 */
export const seriesOf = (rule: AvalonNumberingRule, number: string, startMonth: number) => {
  const prefix = rule.prefix.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&");
  if (rule.series === "running") {
    const found = new RegExp(`^${prefix}[/-](\\d{1,9})$`).exec(number);
    if (found !== null)
      return { series: `${rule.prefix}|running`, seq: Number.parseInt(found[1]!, 10) };
  } else {
    const calendar =
      startMonth === 1 ? new RegExp(`^${prefix}[/-](\\d{4})[/-](\\d{1,9})$`).exec(number) : null;
    if (calendar !== null)
      return { series: `${rule.prefix}|${calendar[1]}`, seq: Number.parseInt(calendar[2]!, 10) };
    const found = new RegExp(`^${prefix}[/-](?:\\d{2})?(\\d{2})-(\\d{2})[/-](\\d{1,9})$`).exec(
      number,
    );
    if (found !== null && (Number(found[1]) + 1) % 100 === Number(found[2]))
      return {
        series: `${rule.prefix}|${found[1]}-${found[2]}`,
        seq: Number.parseInt(found[3]!, 10),
      };
  }
  return { series: `${IMPORTED_SERIES}|${number}`, seq: 1 };
};
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const isChatError = Schema.is(AvalonChatError);
/** As every issue answers, so a caller reads `notice` whichever way it went. */
const answered = (issued: Issued): Issued => issued;

/** `26-27` for any day from 1 April 2026 to 31 March 2027 in a year from April; `2026` from January. */
const financialYear = (day: string, startMonth: number) => {
  const year = financialYearOf(day, startMonth);
  return startMonth === 1 ? year.slice(2) : year.slice(4);
};

const formatNumber = (rule: AvalonNumberingRule, year: string | null, seq: number) =>
  [
    rule.prefix,
    rule.series === "financial_year" ? year : null,
    String(seq).padStart(rule.width, "0"),
  ]
    .filter((part) => part !== null)
    .join("/");

/** Why a rule can't make numbers within the limit at its own width, or `undefined`. */
export const ruleProblem = (rule: AvalonNumberingRule) =>
  formatNumber(rule, "26-27", 10 ** rule.width - 1).length > MAX_NUMBER_LENGTH
    ? `${formatNumber(rule, "26-27", 1)} is too long: a number holds at most ${MAX_NUMBER_LENGTH} characters, so shorten the prefix or the width.`
    : undefined;

export type Issued = {
  readonly key: string;
  readonly number: string | null;
  readonly state: AvalonRecordState;
  readonly issued: boolean;
  /** Said plainly when its number follows entries dated after it. */
  readonly notice?: string;
};

export const issuedDetails = Effect.fn("AvalonNumbers.issued")(function* (
  orgId: AvalonOrgId,
  recordId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ number: string; taxByCustomer: number | null }>`SELECT number,
    tax_by_customer AS "taxByCustomer" FROM avalon_issued_numbers
    WHERE org_id = ${orgId} AND record_id = ${recordId} ORDER BY record_id`;
  return row;
});

/** The number an entry was issued, if it has one. */
export const issuedNumber = (orgId: AvalonOrgId, recordId: string) =>
  Effect.map(issuedDetails(orgId, recordId), (row) => row?.number);

/**
 * Whether an entry is issued: Avalon numbered it, or it is an invoice printed with its number
 * (`issuedInvoice`, the one test the write guard and the invoice-amount card use too). Only a
 * draft is issued or priced; anything issued keeps its number and figures.
 */
export const alreadyIssued = Effect.fn("AvalonNumbers.alreadyIssued")(function* (
  orgId: AvalonOrgId,
  row: Parameters<typeof issuedInvoice>[1],
) {
  return (
    (yield* issuedNumber(orgId, row.recordId)) !== undefined || (yield* issuedInvoice(orgId, row))
  );
});
const issuedNumberOf = (fieldsJson: string) =>
  recordRowsIssuedNumber(parseFields(fieldsJson).number).number;

/** The series a number issued now goes in, and how far past it the old system's receipts reach. */
const seriesToday = Effect.fn("AvalonNumbers.seriesToday")(function* (
  orgId: AvalonOrgId,
  registerId: string,
  rule: AvalonNumberingRule,
) {
  const now = yield* Clock.currentTimeMillis;
  const zone = yield* ownerZone(orgId);
  const day = dayIn(now, zone);
  const { financialYearStartMonth: startMonth } = yield* companyMoney(orgId);
  const year = rule.series === "financial_year" ? financialYear(day, startMonth) : null;
  const series = `${rule.prefix}|${year ?? "running"}`;
  // A receipt number the old system issued may still sit only in a payment's note: past it.
  const floor =
    registerId === "receipts" ? yield* notedFloor(orgId, rule, year, series, startMonth) : 0;
  return { now, zone, day, year, series, floor, startMonth };
});

const printedNumber = (number: string) => {
  if (number.length > MAX_NUMBER_LENGTH || !/^[A-Za-z0-9/-]+$/.test(number)) return undefined;
  const match = /^(.*?)([0-9]+)$/.exec(number);
  if (match === null || match[2]!.length > 9) return undefined;
  return { stem: match[1]!, width: match[2]!.length };
};

const rebasedStem = (stem: string, previousDay: string, day: string, startMonth: number) => {
  const match = /^(.*?)([0-9]{4}-[0-9]{2}|[0-9]{2}-[0-9]{2}|[0-9]{4})([-/])$/.exec(stem);
  if (match === null) return stem;
  const [, prefix, token, separator] = match;
  if (token!.length === 4 && token === previousDay.slice(0, 4))
    return `${prefix}${day.slice(0, 4)}${separator}`;
  if (startMonth === 1) return stem;
  const year = (value: string) =>
    financialYearOf(value, startMonth).slice(token!.length === 7 ? 2 : 4);
  return token === year(previousDay) ? `${prefix}${year(day)}${separator}` : stem;
};

const planNumber = Effect.fn("AvalonNumbers.plan")(function* (
  orgId: AvalonOrgId,
  registerId: string,
  rule: AvalonNumberingRule,
) {
  const sql = yield* SqlClient.SqlClient;
  const today = yield* seriesToday(orgId, registerId, rule);
  const sequence = (series: string) =>
    sql<{ seq: number }>`SELECT last_seq AS seq FROM avalon_number_series
      WHERE org_id = ${orgId} AND register_id = ${registerId} AND series = ${series}`.pipe(
      Effect.map((rows) => rows[0]?.seq ?? 0),
    );
  const configuredAt = (seq: number) => ({
    series: today.series,
    seq,
    number: formatNumber(rule, today.year, seq),
  });
  const counted = Math.max(yield* sequence(today.series), today.floor);
  let configured = configuredAt(counted + 1);
  if (registerId !== "invoices")
    return { today, configured, chosen: configured, warning: undefined };

  const previous = sql`FROM avalon_records r LEFT JOIN avalon_issued_numbers n
    ON n.org_id = r.org_id AND n.record_id = r.record_id
    WHERE r.org_id = ${orgId} AND r.register_id = ${registerId} AND r.confirmed = 1`;
  const number = sql`COALESCE(n.number, CASE WHEN json_type(r.fields_json, '$.number') = 'text'
    THEN NULLIF(TRIM(json_extract(r.fields_json, '$.number')), '') END)`;
  const printedFloor = Effect.fnUntraced(function* (stem: string) {
    const start = stem.length + 1;
    const [old] = yield* sql<{ seq: number | null }>`SELECT
      MAX(CAST(SUBSTR(${number}, ${start}) AS INTEGER)) AS seq
      ${previous} AND ${number} GLOB ${stem + "[0-9]*"}
        AND LENGTH(SUBSTR(${number}, ${start})) BETWEEN 1 AND 9
        AND SUBSTR(${number}, ${start}) NOT GLOB '*[^0-9]*'`;
    return old?.seq ?? 0;
  });
  const configuredStem = printedNumber(formatNumber(rule, today.year, 1))?.stem;
  if (configuredStem !== undefined)
    configured = configuredAt(Math.max(counted, yield* printedFloor(configuredStem)) + 1);
  const useConfigured = { today, configured, chosen: configured, warning: undefined };

  const [last] = yield* sql<{ number: string; date: number }>`SELECT ${number} AS number,
      COALESCE(n.issued_at, r.date_at, r.created_at) AS date
    ${previous} AND ${number} IS NOT NULL ORDER BY date DESC, n.seq DESC, r.record_id DESC LIMIT 1`;
  if (last === undefined) return useConfigured;
  const pattern = printedNumber(last.number);
  if (pattern === undefined) return useConfigured;
  const stem = rebasedStem(pattern.stem, dayIn(last.date, today.zone), today.day, today.startMonth);
  const format = (seq: number) => stem + String(seq).padStart(pattern.width, "0");
  const parsed = seriesOf(rule, format(1), today.startMonth);
  const series = parsed.series === today.series ? today.series : `history|${stem}`;
  const seq =
    Math.max(
      yield* printedFloor(stem),
      series === today.series ? configured.seq - 1 : yield* sequence(series),
    ) + 1;
  const chosen = { series, seq, number: format(seq) };
  const warning =
    chosen.number === configured.number
      ? undefined
      : { configuredNumber: configured.number, lastNumber: last.number };
  return { today, configured, chosen, warning };
});

// Both billing issues and plain register actions run this inside their write transaction.
// An imported floor can advance the head by more than one, but a stale plan can never rewind it.
const recordIssue = Effect.fn("AvalonNumbers.recordIssue")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  row: RecordRow,
  def: ListDef,
  { series, seq, number }: { series: string; seq: number; number: string },
  now: number,
  taxByCustomer: number | null,
) {
  const sql = yield* SqlClient.SqlClient;
  if (number.length > MAX_NUMBER_LENGTH)
    return yield* invalid(
      `${def.name}'s next number, ${number}, is over ${MAX_NUMBER_LENGTH} characters; the owner can widen or shorten its numbering.`,
    );
  const [advanced] =
    yield* sql`INSERT INTO avalon_number_series (org_id, register_id, series, last_seq)
        VALUES (${orgId}, ${def.id}, ${series}, ${seq})
        ON CONFLICT (org_id, register_id, series) DO UPDATE SET last_seq = excluded.last_seq
        WHERE avalon_number_series.last_seq < excluded.last_seq RETURNING last_seq`;
  if (!advanced) return yield* invalid("The next number changed. Review it again.");
  const by =
    writer.actor._tag === "person"
      ? { kind: "person", id: writer.actor.personId }
      : writer.actor._tag === "agent"
        ? { kind: "agent", id: writer.actor.agentId }
        : undefined;
  if (by === undefined) return yield* invalid("Only the owner or an agent issues a number.");
  yield* sql`INSERT INTO avalon_issued_numbers (org_id, register_id, series, seq, number,
            record_id, issued_at, issued_by_kind, issued_by_id, tax_by_customer)
          VALUES (${orgId}, ${def.id}, ${series}, ${seq}, ${number}, ${row.recordId}, ${now},
            ${by.kind}, ${by.id}, ${taxByCustomer})`;
});

const running = (prefix: string): AvalonNumberingRule => ({ prefix, series: "running", width: 3 });

export const actionNumberPreview = Effect.fn("AvalonNumbers.actionPreview")(function* (
  orgId: AvalonOrgId,
  def: ListDef,
  prefix: string,
) {
  const rule = numberingOf(def) ?? running(prefix);
  if (rule.prefix !== prefix || ruleProblem(rule))
    return yield* invalid("Check the numbering rule.");
  const { chosen } = yield* planNumber(orgId, def.id, rule);
  if (chosen.number.length > MAX_NUMBER_LENGTH)
    return yield* invalid("The next number is too long.");
  return chosen.number;
});

/** Plain registers without a billing rule can still issue a running number on a governed action. */
export const issueRunning = Effect.fn("AvalonNumbers.issueRunning")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  row: RecordRow,
  def: ListDef,
  prefix: string,
) {
  if (numberingOf(def) || row.registerId !== def.id || writer.actor._tag !== "person")
    return yield* invalid("Check the numbering rule.");
  const { chosen, today } = yield* planNumber(orgId, def.id, running(prefix));
  yield* recordIssue(orgId, writer, row, def, chosen, today.now, null);
  return chosen.number;
}, workFailure);

/**
 * Days an invoice issued with no due date is given to be paid: its client's terms when they
 * name days ("Net 30"), else the playbook's `payment_due_days`.
 */
const paymentDays = Effect.fn("AvalonNumbers.paymentDays")(function* (
  orgId: AvalonOrgId,
  row: RecordRow,
) {
  const sql = yield* SqlClient.SqlClient;
  const partyId = billingClientId(row);
  const inheritsProject = partyId === null && billedParty(row, undefined) === undefined;
  const [client] = yield* sql<{ id: string; terms: string | null }>`SELECT c.record_id AS id,
      json_extract(c.fields_json, '$.terms') AS terms
    FROM avalon_records c
    WHERE c.org_id = ${orgId} AND c.register_id = 'clients' AND c.record_id = COALESCE(
      ${partyId}, (SELECT p.party_id FROM avalon_records p
        WHERE p.org_id = ${orgId} AND p.record_id = ${inheritsProject ? row.projectId : null}))`;
  return (
    termsDays(client?.terms) ??
    (yield* playbookThreshold(orgId, "payment_due_days", client?.id)).value
  );
});

/** Issuing makes an entry owed (an invoice is Issued); a quote stays a draft until it is sent. */
const issuedOwes = (def: ListDef) => def.states.includes("waiting") && def.id !== "quotes";

/**
 * The number issuing the entry `key` would give it now, read without taking it: `null` when it
 * has one, is void, or its list doesn't number its entries.
 */
export const numberPreview = Effect.fn("AvalonNumbers.preview")(function* (
  orgId: AvalonOrgId,
  key: string,
) {
  const row = yield* (yield* AvalonRecords).get(orgId, key);
  if (row === undefined) return yield* notFound(key);
  const def = yield* listDef(orgId, row.registerId);
  const rule = def === undefined ? undefined : numberingOf(def);
  if (
    def === undefined ||
    rule === undefined ||
    row.state === "dropped" ||
    (yield* alreadyIssued(orgId, row))
  )
    return { number: null };
  const { chosen, warning } = yield* planNumber(orgId, def.id, rule);
  if (chosen.number.length > MAX_NUMBER_LENGTH) return { number: null };
  return { number: chosen.number, ...(warning === undefined ? {} : { warning }) };
}, workFailure);

/**
 * Issues the entry `key`: the next number in its list's series for today in the owner's zone,
 * written to its `number` field, its state moved from draft to issued and its date set if it
 * had none: to `cardDay`, the day an Issue card showed, else today. Asking again returns the
 * number it has and changes nothing.
 */
export const issue = Effect.fn("AvalonNumbers.issue")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  key: string,
  /** What the entry's documents come to (`amounts.ts`): the amount and tax it is issued with. */
  documented?: Documented,
  confirmedNumber?: string,
  cardDay?: string,
) {
  yield* byAPerson(orgId, writer);
  const sql = yield* SqlClient.SqlClient;
  const records = yield* AvalonRecords;
  yield* refuseAvalonOwn(orgId, writer, AVALON_OWN_REFUSAL.number);
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const row = yield* records.get(orgId, key);
      if (row === undefined) return yield* notFound(key);
      if (row.registerId === "credit_notes" && writer.creditNote !== true)
        return yield* new AvalonChatError({ reason: "not_allowed", message: CREDIT_NOTE_TAP });
      const def = yield* listDef(orgId, row.registerId);
      if (def === undefined) return yield* unknownList(row.registerId);
      const rule = numberingOf(def);
      if (rule === undefined) return yield* invalid(`${def.name} doesn't number its entries.`);
      const had = yield* issuedNumber(orgId, row.recordId);
      if (had !== undefined)
        return answered({ key: row.key, number: had, state: row.state, issued: false });
      // An invoice printed with its number before Avalon issued it is issued all the same.
      if (yield* issuedInvoice(orgId, row))
        return yield* invalid(
          `${row.key} is already issued as ${issuedNumberOf(row.fieldsJson) ?? "its number"}, so it keeps that number and its figures. Nothing was issued.`,
        );
      if (row.state === "dropped")
        return yield* invalid(`${row.key} is void, so it gets no number. Make a new one instead.`);
      // A suggestion takes no number in the company's series until a person keeps it.
      if (row.confirmed === 0) return yield* invalid(stillSuggestion(row.key));
      // An issued entry always carries its amount, whatever its list says about amounts.
      if (!def.amount)
        return yield* invalid(
          `${def.name} keeps no amounts, and an issued entry always carries its amount, so ${row.key} wasn't issued. Nothing was issued.`,
        );
      const priced = pricedBy(row, def, documented);
      if (isChatError(priced)) return yield* priced;
      const {
        today: { now, zone, day },
        configured,
        chosen,
        warning,
      } = yield* planNumber(orgId, def.id, rule);
      if (warning !== undefined && writer.actor._tag !== "person")
        return yield* invalid(
          `This number, ${warning.configuredNumber}, doesn't follow your earlier invoices (last: ${warning.lastNumber}). Use ${chosen.number} instead? Open ${row.key} and confirm Issue to use it. Nothing was issued.`,
        );
      if (
        confirmedNumber !== undefined &&
        (writer.actor._tag !== "person" ||
          (confirmedNumber !== chosen.number && confirmedNumber !== configured.number))
      )
        return yield* invalid(
          "The next number changed. Open Issue to review it again. Nothing was issued.",
        );
      const { series, seq, number } = confirmedNumber === configured.number ? configured : chosen;
      const clientId = billingClientId(row);
      const client =
        clientId === null || !hasBillTo(def.id)
          ? undefined
          : yield* records.getById(orgId, clientId);
      const taxByCustomer =
        client !== undefined && accountsForTax(parseFields(client.fieldsJson)) ? 1 : null;
      yield* recordIssue(orgId, writer, row, def, { series, seq, number }, now, taxByCustomer);
      if (def.fields.some((field) => field.key === "number"))
        yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.number', ${number})
            WHERE org_id = ${orgId} AND record_id = ${row.recordId}`;
      const issueDay = cardDay ?? day;
      const dated =
        row.dateAt === null && def.builtIn === null ? endOfDay(issueDay, zone) : row.dateAt;
      // Allowed, as the owner may need it, but never silent: its number follows later-dated ones.
      const [later] =
        dated === null
          ? []
          : yield* sql<{ number: string; dateAt: number }>`SELECT n.number, r.date_at AS "dateAt"
              FROM avalon_issued_numbers n
              JOIN avalon_records r ON r.org_id = n.org_id AND r.record_id = n.record_id
              WHERE n.org_id = ${orgId} AND n.register_id = ${def.id} AND n.series = ${series}
                AND n.record_id <> ${row.recordId} AND r.date_at > ${dated}
              ORDER BY r.date_at DESC, n.seq DESC LIMIT 1`;
      // Avalon's own words from its own values (a number is letters, digits, / and -), never a list's.
      const notice =
        later === undefined || dated === null || dayIn(later.dateAt, zone) <= dayIn(dated, zone)
          ? undefined
          : `${number} is dated ${shownDay(dayIn(dated, zone))}, before ${later.number} (${shownDay(dayIn(later.dateAt, zone))}), which was issued first: its number comes after entries dated later.`;
      const dueDays =
        def.id === "invoices" && row.dueAt === null ? yield* paymentDays(orgId, row) : undefined;
      const issuedDay = dated === null ? issueDay : dayIn(dated, zone);
      const updated = yield* records.update(
        orgId,
        writer,
        row.key,
        {
          ...(dueDays === undefined
            ? {}
            : { dueAt: endOfDay(addDays(issuedDay, dueDays), zone), dueAllDay: true }),
          ...(row.state === "open" && issuedOwes(def) ? { state: "waiting" as const } : {}),
          ...(row.dateAt === null && def.builtIn === null
            ? { dateAt: endOfDay(issueDay, zone), dateAllDay: true }
            : {}),
          ...priced,
        },
        undefined,
        [{ field: "number", from: null, to: number }],
      );
      if (notice !== undefined)
        yield* records.update(orgId, { actor: { _tag: "system" }, via: writer.via }, row.key, {
          notes: updated.notes === "" ? notice : `${updated.notes}\n\n${notice}`,
        });
      return answered({
        key: updated.key,
        number,
        state: updated.state,
        issued: true,
        ...(notice === undefined ? {} : { notice }),
      });
    }),
  );
}, workFailure);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shownDay = (day: string) =>
  `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

/**
 * What issuing writes to an entry: the total and tax its documents come to, which must be what it
 * already records when it records them; else its own amount. One with neither is refused.
 */
const pricedBy = (row: RecordRow, def: ListDef, documented: Documented | undefined) => {
  if (documented?._tag === "refused")
    return invalid(`${row.key} wasn't issued: ${documented.reason} Nothing was issued.`);
  if (documented === undefined) {
    if (row.amountMinor !== null) return {};
    return invalid(
      `${row.key} has no amount. Make its document from its lines, or give it its amount, then issue it. Nothing was issued.`,
    );
  }
  const { total, tax } = documented.figures;
  const recorded =
    row.amountMinor === null ? undefined : { minor: row.amountMinor, currency: row.currency ?? "" };
  if (
    recorded !== undefined &&
    (recorded.minor !== total.minor || recorded.currency !== total.currency)
  )
    return invalid(
      `${row.key} is recorded at ${formatMoney(recorded)}, but its document comes to ${formatMoney(total)}. Correct whichever is wrong, the entry's amount or the document's lines or recipe, then issue it. Nothing was issued.`,
    );
  const taxField = def.fields.some((field) => field.key === "tax" && field.type === "money");
  const stored = parseFields(row.fieldsJson).tax;
  const storedTax = stored !== undefined && stored !== null && isMoney(stored) ? stored : undefined;
  if (
    taxField &&
    storedTax !== undefined &&
    (storedTax.minor !== tax.minor || storedTax.currency !== tax.currency)
  )
    return invalid(
      `${row.key} records ${formatMoney(storedTax)} of tax, but its document charges ${formatMoney(tax)}. Correct whichever is wrong, then issue it. Nothing was issued.`,
    );
  return {
    ...(recorded === undefined ? { amount: total } : {}),
    ...(taxField && storedTax === undefined ? { fields: { tax } } : {}),
  };
};

/**
 * The highest number in `series` an imported payment, not taken back, holds in its note as the
 * receipt the old system gave it. Only an import writes such a number, and one Avalon could never
 * issue after (over the length limit) is no number at all.
 */
const notedFloor = Effect.fn("AvalonNumbers.notedFloor")(function* (
  orgId: AvalonOrgId,
  rule: AvalonNumberingRule,
  year: string | null,
  series: string,
  startMonth: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const notes = yield* sql<{ note: string }>`SELECT note FROM avalon_record_payments
    WHERE org_id = ${orgId} AND origin_key LIKE 'import:%' AND voided_at IS NULL
      AND instr(note, ${rule.prefix}) > 0
    ORDER BY payment_id LIMIT 10000`;
  let highest = 0;
  for (const { note } of notes)
    for (const number of receiptNumbersIn(note)) {
      const at = seriesOf(rule, number, startMonth);
      if (at.series === series && formatNumber(rule, year, at.seq).length <= MAX_NUMBER_LENGTH)
        highest = Math.max(highest, at.seq);
    }
  return highest;
});

/**
 * Gives the entry `key` a number another system already issued, instead of a new one: kept for
 * good like an issued one, and its series moves past it so Avalon never issues it again. Asking
 * again with the same number changes nothing.
 */
export const adopt = Effect.fn("AvalonNumbers.adopt")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  key: string,
  number: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const records = yield* AvalonRecords;
  yield* refuseAvalonOwn(orgId, writer, AVALON_OWN_REFUSAL.number);
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const row = yield* records.get(orgId, key);
      if (row === undefined) return yield* notFound(key);
      if (row.registerId === "credit_notes")
        return yield* new AvalonChatError({ reason: "not_allowed", message: CREDIT_NOTE_TAP });
      const def = yield* listDef(orgId, row.registerId);
      if (def === undefined) return yield* unknownList(row.registerId);
      const rule = numberingOf(def);
      if (rule === undefined) return yield* invalid(`${def.name} doesn't number its entries.`);
      const had = yield* issuedNumber(orgId, row.recordId);
      if (had !== undefined) {
        if (had === number)
          return { key: row.key, number, state: row.state, issued: false } satisfies Issued;
        return yield* invalid(`${row.key} already has the number ${had}.`);
      }
      if (!/^[A-Za-z0-9/-]{1,32}$/.test(number))
        return yield* invalid(`${capText(number, 40)} isn't a number Avalon Flow can keep.`);
      const { series, seq } = seriesOf(
        rule,
        number,
        (yield* companyMoney(orgId)).financialYearStartMonth,
      );
      if (
        !series.startsWith(`${IMPORTED_SERIES}|`) &&
        formatNumber(rule, series.split("|")[1] ?? null, seq + 1).length > MAX_NUMBER_LENGTH
      )
        return yield* invalid(
          `${number} would leave no number of at most ${MAX_NUMBER_LENGTH} characters after it in its series.`,
        );
      const clash = yield* sql`SELECT 1 FROM avalon_issued_numbers WHERE org_id = ${orgId}
        AND register_id = ${def.id}
        AND (number = ${number} OR (series = ${series} AND seq = ${seq})) LIMIT 1`;
      if (clash.length > 0) return yield* invalid(`${number} is already issued in Avalon Flow.`);
      const by =
        writer.actor._tag === "person"
          ? { kind: "person", id: writer.actor.personId }
          : writer.actor._tag === "agent"
            ? { kind: "agent", id: writer.actor.agentId }
            : undefined;
      if (by === undefined) return yield* invalid("Only the owner or an agent issues a number.");
      const now = yield* Clock.currentTimeMillis;
      yield* sql`INSERT INTO avalon_issued_numbers (org_id, register_id, series, seq, number,
          record_id, issued_at, issued_by_kind, issued_by_id)
        VALUES (${orgId}, ${def.id}, ${series}, ${seq}, ${number}, ${row.recordId}, ${now},
          ${by.kind}, ${by.id})`;
      if (!series.startsWith(`${IMPORTED_SERIES}|`))
        yield* sql`INSERT INTO avalon_number_series (org_id, register_id, series, last_seq)
          VALUES (${orgId}, ${def.id}, ${series}, ${seq})
          ON CONFLICT (org_id, register_id, series) DO UPDATE
            SET last_seq = MAX(avalon_number_series.last_seq, excluded.last_seq)`;
      if (def.fields.some((field) => field.key === "number"))
        yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.number', ${number})
          WHERE org_id = ${orgId} AND record_id = ${row.recordId}`;
      const updated = yield* records.update(
        orgId,
        writer,
        row.key,
        row.state === "open" && issuedOwes(def) ? { state: "waiting" as const } : {},
        undefined,
        [{ field: "number", from: null, to: number }],
      );
      return { key: updated.key, number, state: updated.state, issued: true } satisfies Issued;
    }),
  );
}, workFailure);

/**
 * Takes a void entry back: paid when its payments cover it, else owed again once it has its number,
 * else a draft. Its number, series and payments are as they were. A void receipt stays void: the
 * payment it was for may have a new one already.
 */
export const unvoidEntry = Effect.fn("AvalonNumbers.unvoid")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  key: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const records = yield* AvalonRecords;
  yield* refuseAvalonOwn(orgId, writer, AVALON_OWN_REFUSAL.number);
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const row = yield* records.get(orgId, key);
      if (row === undefined) return yield* notFound(key);
      if (row.registerId === "credit_notes") return yield* invalid(CREDIT_NOTE_VOID);
      const def = yield* listDef(orgId, row.registerId);
      if (def === undefined) return yield* unknownList(row.registerId);
      if (def.id === "receipts")
        return yield* invalid(`${row.key} is a void receipt, and stays void. Make a new one.`);
      const number = (yield* issuedNumber(orgId, row.recordId)) ?? null;
      if (row.state !== "dropped")
        return { key: row.key, number, state: row.state, issued: false } satisfies Issued;
      const paidUp = row.amountMinor !== null && row.amountMinor - row.paid <= 0;
      const state =
        paidUp && def.states.includes("done")
          ? ("done" as const)
          : number !== null && issuedOwes(def)
            ? ("waiting" as const)
            : ("open" as const);
      const updated = yield* records.update(orgId, writer, row.key, { state });
      return { key: updated.key, number, state: updated.state, issued: false } satisfies Issued;
    }),
  );
}, workFailure);

const BY_THE_PERSON = new AvalonChatError({
  reason: "not_allowed",
  message:
    "Words from a person's coding agent can't issue or void an entry: the person issues or voids it in Avalon Flow.",
});
/**
 * Issuing and voiding need a person: never a direct write through a coding agent's key, nor a turn that
 * follows words it sent or wrote, directly or passed on.
 */
const byAPerson = Effect.fn("AvalonNumbers.byAPerson")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
) {
  if ((yield* markedKey(writer)) !== undefined && (yield* CodingAgentTap) === undefined)
    return yield* BY_THE_PERSON;
  if (
    writer.actor._tag === "agent" &&
    writer.wakeupId !== undefined &&
    (yield* followsCodingAgent({ orgId, wakeupId: writer.wakeupId }))
  )
    return yield* BY_THE_PERSON;
});

/** Voids the entry: kept, with its number if it was issued. Voiding a void entry changes nothing. */
export const voidEntry = Effect.fn("AvalonNumbers.void")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
  key: string,
) {
  yield* byAPerson(orgId, writer);
  const sql = yield* SqlClient.SqlClient;
  const records = yield* AvalonRecords;
  yield* refuseAvalonOwn(orgId, writer, AVALON_OWN_REFUSAL.number);
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const row = yield* records.get(orgId, key);
      if (row === undefined) return yield* notFound(key);
      if (row.registerId === "credit_notes" && writer.creditNote !== true)
        return yield* new AvalonChatError({ reason: "not_allowed", message: CREDIT_NOTE_TAP });
      const def = yield* listDef(orgId, row.registerId);
      if (def === undefined) return yield* unknownList(row.registerId);
      if (numberingOf(def) === undefined || !def.states.includes("dropped"))
        return yield* invalid(`${def.name} entries aren't voided; close them instead.`);
      const number = (yield* issuedNumber(orgId, row.recordId)) ?? null;
      if (row.state === "dropped")
        return { key: row.key, number, state: row.state, issued: false } satisfies Issued;
      const updated = yield* records.update(orgId, writer, row.key, { state: "dropped" });
      return { key: updated.key, number, state: updated.state, issued: false } satisfies Issued;
    }),
  );
}, workFailure);
