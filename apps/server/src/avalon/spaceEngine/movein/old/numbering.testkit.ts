import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import {
  AvalonChatError,
  type AvalonNumberingRule,
  type AvalonOrgId,
  type AvalonRecordState,
} from "@t3tools/contracts";
import { followsCodingAgent } from "../../../lead/OutsideContent.ts";
import { CodingAgentTap, CodingAgentCall } from "../../../work/keyCall.ts";
import { CREDIT_NOTE_TAP, CREDIT_NOTE_VOID, AvalonRecords, type Writer } from "./AvalonRecords.ts";
import { AVALON_OWN_REFUSAL, refuseAvalonOwn } from "../../../people/AvalonAccess.ts";
import { notFound, workFailure } from "./recordRows.ts";
import { type ListDef, listDef, numberingOf, unknownList } from "./registers.ts";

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

/** Issuing makes an entry owed (an invoice is Issued); a quote stays a draft until it is sent. */
const issuedOwes = (def: ListDef) => def.states.includes("waiting") && def.id !== "quotes";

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
  if (
    (writer.codingAgentKey ?? (yield* CodingAgentCall)) !== undefined &&
    (yield* CodingAgentTap) === undefined
  )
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
