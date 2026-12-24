import { avalonBankDirection, type AvalonOrgId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { mentionsMoney } from "../../../memory/sensitivity.ts";
import { homeCurrency } from "../../../work/companyProfile.ts";
import type { Statement, StatementRow } from "../../../work/statements/statementTable.ts";
import type { FieldValue } from "./lists.ts";
import {
  defineList,
  type FieldDef,
  type ListDef,
  listDef,
  type StoredDefinition,
} from "./registers.ts";

/** The bank list as the app made it and wrote a statement's rows into it, before the move. */

const BANK_LIST_ID = "bank_transactions";

const field = (
  key: string,
  label: string,
  type: FieldDef["type"],
  more: Partial<FieldDef> = {},
): FieldDef => ({
  key,
  label,
  type,
  sensitive: type === "money",
  ...more,
});

const FIELDS: ReadonlyArray<FieldDef> = [
  field("direction", "Direction", "choice", { choices: ["debit", "credit"] }),
  field("reference", "Reference", "text"),
  field("account", "Account", "text"),
  field("balance", "Balance", "money"),
];

const CATEGORIES = [
  "payment received",
  "expense",
  "transfer",
  "salary",
  "tax",
  "charges",
  "interest",
  "other",
];

const STATE_LABELS = { open: "Unexplained", done: "Explained", dropped: "Ignored" } as const;

const definition = (currency: string): StoredDefinition => ({
  noun: "bank transaction",
  states: ["open", "done", "dropped"],
  stateLabels: STATE_LABELS,
  defaultState: "open",
  categories: CATEGORIES,
  fields: FIELDS,
  sensitive: true,
  amount: true,
  currency,
  dateLabel: "Date",
});

export const ensureBankList = Effect.fn("AvalonBankList.ensure")(function* (
  orgId: AvalonOrgId,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const held = yield* listDef(orgId, BANK_LIST_ID);
  if (held !== undefined) return held;
  yield* defineList(
    orgId,
    {
      _tag: "new",
      id: BANK_LIST_ID,
      name: "Bank transactions",
      prefix: "BNK",
      definition: definition(yield* homeCurrency(orgId)),
    },
    now,
  );
  yield* sql`UPDATE avalon_registers SET bank_register = 1
    WHERE org_id = ${orgId} AND register_id = ${BANK_LIST_ID}`;
  return (yield* listDef(orgId, BANK_LIST_ID))!;
});

/** How a statement names its account on each row: "HDFC Bank ••4821". */
const accountLabel = (statement: Pick<Statement, "bank" | "account" | "kind">) =>
  statement.account === null
    ? (statement.bank ?? (statement.kind === "card" ? "Card" : "Bank account"))
    : `${statement.bank ?? (statement.kind === "card" ? "Card" : "Account")} ••${statement.account}`;

/** What a row's entry holds: its direction in the list's own words, reference, account, balance. */
export const rowFields = (def: ListDef, statement: Statement, row: StatementRow) => {
  const fields: Record<string, FieldValue> = {};
  const has = (key: string) => def.fields.find((one) => one.key === key && one.retired !== true);
  const direction = has("direction");
  if (direction !== undefined) {
    const value =
      direction.type === "choice"
        ? direction.choices?.find((one) => avalonBankDirection(one) === row.direction)
        : row.direction;
    if (value !== undefined) fields.direction = value;
  }
  if (has("reference")?.type === "text" && row.reference !== null)
    fields.reference = row.reference.slice(0, 500);
  if (has("account")?.type === "text") fields.account = accountLabel(statement);
  if (has("balance")?.type === "money" && row.balanceMinor !== null && row.balanceMinor >= 0)
    fields.balance = { minor: row.balanceMinor, currency: statement.currency };
  return fields;
};

/** A row's title: its narration without amounts, which titles never hold. */
export const rowTitle = (row: StatementRow) => {
  const cleaned = row.description
    .replace(/\b(USD|EUR|GBP|SGD|AED|AUD|CAD|JPY|CHF|INR|Rs\.?)\s?[\d,.]+/gi, "")
    .replace(/[₹$€£]\s?[\d,.]+/g, "")
    .replace(/\b\d[\d,]*\.\d{2}\b/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 280);
  return cleaned === "" || mentionsMoney(cleaned)
    ? `${row.direction === "credit" ? "Money in" : "Money out"} on ${row.date}`
    : cleaned;
};
