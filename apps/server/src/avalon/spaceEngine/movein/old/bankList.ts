import { avalonBankDirection, type AvalonOrgId, type AvalonRecordState } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { DAY_MS } from "../../../durations.ts";
import { shortHash } from "../../../shortHash.ts";
import { dayIn } from "../../../work/money.ts";
import type { Statement } from "../../../work/statements/statementTable.ts";
import { type FieldValue, parseFields } from "./lists.ts";
import { ownerZone } from "./recordRows.ts";
import { type ListDef, listDef } from "./registers.ts";

/**
 * Bank transactions: every statement row Avalon has saved, one entry each, in a list Avalon makes
 * itself or adopts when the owner already keeps one by that name (an import's, say). A row is
 * the same row however often it is sent: by account, day, amount, reference or narration, and
 * its place among identical rows that day. Its amount is never spend or income in Money.
 */

const BANK_LIST_ID = "bank_transactions";

/**
 * A list Avalon may take as the bank: the company's own, never a team list, which is the team's.
 * K251 repeats this in its own SQL; a migration test runs the same lists through both.
 */
const bankCandidate = (sql: SqlClient.SqlClient) =>
  sql`built_in = 0 AND json_type(definition_json, '$.team') IS NOT 'true'`;

/**
 * The company's bank register: the list Avalon marked as it (`ensureBankList`), else Avalon's own id
 * when Avalon may take it. Read only, so there may be none yet. Renamed, it is still the bank.
 */
export const findBankList = Effect.fn("AvalonBankList.find")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ id: string }>`SELECT register_id AS id FROM avalon_registers
    WHERE org_id = ${orgId} AND built_in = 0
      AND (bank_register = 1 OR (register_id = ${BANK_LIST_ID} AND ${bankCandidate(sql)}))
    ORDER BY bank_register DESC LIMIT 1`;
  return row === undefined ? undefined : yield* listDef(orgId, row.id);
});

/** Which way an entry's money went, from its direction field in the list's own words. */
export const directionOf = (fields: Record<string, FieldValue>) =>
  avalonBankDirection(fields.direction);

/** The states a row moves between, in whatever states the adopted list has. */
export const bankStates = (def: ListDef) => {
  const explained: AvalonRecordState = def.states.includes("done") ? "done" : def.defaultState;
  return {
    open: def.states.includes("open") ? ("open" as const) : def.defaultState,
    explained,
    ignored: def.states.includes("dropped") ? ("dropped" as const) : explained,
  };
};

export const last4 = (text: string | null) =>
  text === null ? null : (/(\d{4})\D*$/.exec(text)?.[1] ?? null);
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");
/** A reference as one bank or reader prints it and another drops its leading zeros or spaces. */
export const referenceKey = (text: string) => squash(text).replace(/^0+/, "");
/**
 * The account a row's identity names: its keyed id and currency, so only the same account's rows
 * are one; an unidentified account's only within its own statement. A statement first read before
 * identities keeps its last four digits, so its rows stay the rows it saved.
 */
const identityOf = (statement: Statement, statementId: string) =>
  statement.accountId === undefined
    ? (statement.account ?? "")
    : `${statement.accountId ?? `st:${statementId}`}|${statement.currency}`;

/**
 * A row's identity: the same row from any statement of the account has the same one, however a
 * reader spaced its narration or printed its reference. `legacy` is the key rows saved before
 * references dropped their leading zeros have.
 */
export const rowFingerprints = (
  statement: Statement,
  statementId: string,
  legacy = false,
): ReadonlyArray<string> => {
  const account = identityOf(statement, statementId);
  const seen = new Map<string, number>();
  return statement.rows.map((row) => {
    const narration = `d:${squash(row.description).slice(0, 60)}`;
    const said = legacy
      ? row.reference === null || row.reference === ""
        ? narration
        : `r:${squash(row.reference)}`
      : referenceKey(row.reference ?? "") === ""
        ? narration
        : `r:${referenceKey(row.reference ?? "")}`;
    const base = [account, row.date, row.amountMinor, row.direction, said].join("|");
    const position = seen.get(base) ?? 0;
    seen.set(base, position + 1);
    return shortHash(`${base}|${position}`, 32);
  });
};
export const originKeyOf = (fingerprint: string) => `bank:${fingerprint}`;

/** A card's payment from a Bank transactions credit: `bank-credit:<credit id>:<card>:<part>`. */
export const BANK_CREDIT_ORIGIN = "bank-credit:";

/** An entry Avalon made from a bank alert mail (`bankAlerts.ts`). */
const isAlertEntry = (entry: { readonly originKey: string }) =>
  entry.originKey.startsWith("alert:");

export type KnownRow = {
  readonly recordId: string;
  readonly key: string;
  readonly state: AvalonRecordState;
};

/**
 * Rows of this statement already in the list: by their own key when Avalon saved them, else by what
 * an entry says (day, amount, currency, direction, account, reference or narration), one entry
 * per row. Found that way for an unidentified account, or as a row Avalon saved under another
 * identity, it is only a possible duplicate, for the owner to judge.
 */
export const knownRows = Effect.fn("AvalonBankList.known")(function* (
  orgId: AvalonOrgId,
  def: ListDef | undefined,
  statement: Statement,
  statementId: string,
) {
  const known = new Map<number, KnownRow>();
  const possible = new Map<number, KnownRow>();
  if (def === undefined || statement.rows.length === 0) return { known, possible };
  const sql = yield* SqlClient.SqlClient;
  const zone = yield* ownerZone(orgId);
  const keyed = new Map(
    [
      ...rowFingerprints(statement, statementId, true),
      ...rowFingerprints(statement, statementId),
    ].map((one, at) => [originKeyOf(one), at % statement.rows.length]),
  );
  const origins = [...keyed.keys()];
  for (let at = 0; at < origins.length; at += 500) {
    const rows = yield* sql<{
      recordId: string;
      key: string;
      state: AvalonRecordState;
      originKey: string;
    }>`
      SELECT record_id AS "recordId", key, state, origin_key AS "originKey" FROM avalon_records
      WHERE org_id = ${orgId} AND register_id = ${def.id} AND origin_key IN ${sql.in(origins.slice(at, at + 500))}
      ORDER BY record_id`;
    for (const row of rows) known.set(keyed.get(row.originKey)!, row);
  }
  const days = statement.rows.map((row) => row.date).toSorted();
  // A day either side, since an import may have stored a day in another zone.
  const from = Date.parse(`${days[0]}T00:00:00Z`) - 2 * DAY_MS;
  const to = Date.parse(`${days.at(-1)}T00:00:00Z`) + 2 * DAY_MS;
  const others = yield* sql<{
    recordId: string;
    key: string;
    state: AvalonRecordState;
    title: string;
    notes: string;
    amountMinor: number | null;
    currency: string | null;
    dateAt: number | null;
    fieldsJson: string;
    originKey: string;
  }>`SELECT record_id AS "recordId", key, state, title, notes, amount_minor AS "amountMinor",
      currency, date_at AS "dateAt", fields_json AS "fieldsJson", origin_key AS "originKey"
    FROM avalon_records WHERE org_id = ${orgId} AND register_id = ${def.id}
      AND date_at >= ${from} AND date_at <= ${to}
    ORDER BY date_at, key`;
  const claimed = new Set([...known.values()].map((one) => one.recordId));
  for (const [index, row] of statement.rows.entries()) {
    if (known.has(index)) continue;
    /** The same day, amount, currency, way and account, as far as an entry says them. */
    const alike = (other: (typeof others)[number]) => {
      if (
        claimed.has(other.recordId) ||
        other.amountMinor !== row.amountMinor ||
        (other.currency ?? def?.currency) !== statement.currency ||
        other.dateAt === null
      )
        return false;
      if (dayIn(other.dateAt, zone) !== row.date) return false;
      const fields = parseFields(other.fieldsJson);
      const direction = typeof fields.direction === "string" ? fields.direction : null;
      if (direction !== null && avalonBankDirection(direction) !== row.direction) return false;
      const account = last4(typeof fields.account === "string" ? fields.account : null);
      return account === null || statement.account === null || account === statement.account;
    };
    const referenceOf = (other: (typeof others)[number]) => {
      const fields = parseFields(other.fieldsJson);
      return typeof fields.reference === "string" ? referenceKey(fields.reference) : "";
    };
    const said = row.reference === null ? "" : referenceKey(row.reference);
    const found = others.find((other) => {
      if (!alike(other)) return false;
      const reference = referenceOf(other);
      if (reference !== "" && said !== "") return reference === said;
      const words = squash(`${other.title} ${other.notes}`);
      const narration = squash(row.description);
      return (
        words.includes(narration.slice(0, 24)) ||
        narration.includes(squash(other.title).slice(0, 24))
      );
    });
    // A bank alert's entry is the row it is by reference, else by day and amount when it is the
    // only alert like it; one whose reference reads otherwise is only possibly that row.
    const alerts =
      found === undefined ? others.filter((other) => isAlertEntry(other) && alike(other)) : [];
    const match = found ?? (alerts.length === 1 ? alerts[0] : undefined);
    if (match === undefined) continue;
    claimed.add(match.recordId);
    // Avalon's own row with another identity may be another account's that ends the same way.
    const sure = isAlertEntry(match)
      ? statement.account !== null &&
        (found !== undefined || referenceOf(match) === "" || said === "")
      : statement.accountId === undefined ||
        (statement.accountId !== null && !match.originKey.startsWith("bank:"));
    (sure ? known : possible).set(index, {
      recordId: match.recordId,
      key: match.key,
      state: match.state,
    });
  }
  return { known, possible };
});
