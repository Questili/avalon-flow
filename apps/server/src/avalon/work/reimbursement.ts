import type { AvalonListField } from "@t3tools/contracts";
import type * as SqlClient from "effect/sql/SqlClient";

import { fieldText, type FieldValues } from "./lists.ts";

/**
 * The company funds an expense unless `fundedBy` names a partner who paid it themselves, or an
 * unmatched one is marked owed or repaid. A partner's is owed back until `repaid` (on `repaidOn`),
 * unless `not reimbursable`. An import's address with neither is not yet said: counted as the
 * company's until the owner says who it was (`unsaidImport`).
 */

export const FUNDED_BY = "fundedBy";
export const REIMBURSEMENT = "reimbursement";
export const REPAID_ON = "repaidOn";
export const REPAYMENT_FIELDS_UNAVAILABLE =
  "Reimbursement or Repaid on is retired or missing from Expenses";
/** The address an import gave for who paid personally; read to show and match who it was. */
export const IMPORTED_PARTNER = "paidPersonallyBy";

const REIMBURSEMENT_STATES = ["owed", "repaid", "not reimbursable"] as const;
export type ReimbursementState = (typeof REIMBURSEMENT_STATES)[number];

/** The Expenses template's fields for it, in the order a form shows them. */
export const REIMBURSEMENT_FIELDS: ReadonlyArray<AvalonListField> = [
  { key: FUNDED_BY, label: "Funded by", type: "person", sensitive: false },
  {
    key: REIMBURSEMENT,
    label: "Reimbursement",
    type: "choice",
    choices: [...REIMBURSEMENT_STATES],
    sensitive: false,
  },
  { key: REPAID_ON, label: "Repaid on", type: "date", sensitive: false },
];

type InUse = ReadonlyArray<{ readonly key: string; readonly retired?: true | undefined }>;
const inUse = (fields: InUse, key: string) =>
  fields.some((field) => field.key === key && !field.retired);
/** Whether Expenses can record that a partner was paid back. */
export const recordsRepayment = (fields: InUse) =>
  inUse(fields, REIMBURSEMENT) && inUse(fields, REPAID_ON);
/** Funded by means owed until repaid, so it is never in use without both repayment fields. */
export const fundingStranded = (fields: InUse) =>
  inUse(fields, FUNDED_BY) && !recordsRepayment(fields);

/**
 * Why Expenses can't take these fields: one under a key Avalon keeps for who funded an expense that
 * isn't Avalon's own kind, so Money would read its values as funding, or Funded by on its own.
 */
export const fundingKeyRefusal = (
  fields: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly type: string;
    readonly choices?: ReadonlyArray<string> | undefined;
    readonly retired?: true | undefined;
  }>,
) => {
  const taken = fields.find((field) => {
    const own = REIMBURSEMENT_FIELDS.find((one) => one.key === field.key);
    return (
      own !== undefined &&
      (own.type !== field.type ||
        (own.choices ?? []).length !== (field.choices ?? []).length ||
        (own.choices ?? []).some((choice) => !(field.choices ?? []).includes(choice)))
    );
  });
  if (taken !== undefined)
    return `Expenses keeps ${taken.key} for who funded an expense; name ${taken.label} differently.`;
  return fundingStranded(fields)
    ? `Funded by needs Reimbursement (a choice of ${REIMBURSEMENT_STATES.join(", ")}) and Repaid on (a date) beside it, so what is owed can be marked paid back. Add all three, or name it differently.`
    : undefined;
};

/** Said when Funded by would be in use with nowhere to mark the partner paid back. */
export const FUNDING_NEEDS_REPAYMENT =
  "Funded by needs Reimbursement and Repaid on in use too: without them nobody can be marked paid back, so the money stays owed. Stop using Funded by first, or keep all three. Nothing was changed.";
/** Said when the repayment fields would go while an expense is still owed to a partner. */
export const REPAYMENTS_STILL_OWED =
  "Some expenses are still owed to whoever paid for them. Mark those paid back in Money first, then stop using these fields. Nothing was changed.";

/** Said when Expenses has no Funded by field to record it in: a list holds at most 20 fields. */
export const NO_ROOM_FOR_FUNDING =
  "Expenses has no room for Funded by: a list holds at most 20 fields, so who paid from their own money can't be recorded.";

export type Funding =
  | { readonly by: "company" }
  | {
      readonly by: "partner";
      /** The partner as an Avalon person id, or null when an import named someone Avalon can't match. */
      readonly personId: string | null;
      /** What the import said instead, when there is no person. */
      readonly unmatched: string | null;
      readonly state: ReimbursementState;
      /** The day it was paid back, `YYYY-MM-DD`, once repaid. */
      readonly repaidOn: string | null;
    };

const isState = (value: string | null): value is ReimbursementState =>
  (REIMBURSEMENT_STATES as ReadonlyArray<string | null>).includes(value);

/** An import's partner address as Avalon compares it: JS `trim` (tabs, CR, NBSP) and Unicode case. */
export const partnerAddress = (raw: string | null) => raw?.trim().toLowerCase() ?? "";

/** Who funded an expense, from its fields. */
export const fundingOf = (fields: FieldValues): Funding => {
  const funder = fieldText(fields, FUNDED_BY);
  const personId = funder?.startsWith("person:") === true ? funder.slice(7) : null;
  const marked = fieldText(fields, REIMBURSEMENT);
  const state = isState(marked) ? marked : null;
  if (personId === null && state !== "owed" && state !== "repaid") return { by: "company" };
  const imported = partnerAddress(fieldText(fields, IMPORTED_PARTNER));
  return {
    by: "partner",
    personId,
    unmatched: personId === null && imported !== "" ? imported : null,
    state: state ?? "owed",
    repaidOn: state === "repaid" ? (fieldText(fields, REPAID_ON)?.slice(0, 10) ?? null) : null,
  };
};

const valueOf = (sql: SqlClient.SqlClient, key: string) =>
  sql`json_extract(r.fields_json, ${`$.${key}`})`;

/** An expense `r` a partner funded: `fundingOf` in SQL, case-sensitive like it (GLOB, not LIKE). */
export const partnerFunded = (sql: SqlClient.SqlClient) =>
  sql`(COALESCE(${valueOf(sql, FUNDED_BY)}, '') GLOB 'person:*'
    OR COALESCE(${valueOf(sql, REIMBURSEMENT)}, '') IN ('owed', 'repaid'))`;

/** An expense `r` the company still owes the partner who funded it. */
export const owedToPartner = (sql: SqlClient.SqlClient) =>
  sql`(${partnerFunded(sql)} AND COALESCE(${valueOf(sql, REIMBURSEMENT)}, 'owed') = 'owed')`;

/** An expense `r` an import says a partner paid, with no funder or reimbursement said yet. */
export const unsaidImport = (sql: SqlClient.SqlClient) =>
  sql`(${valueOf(sql, FUNDED_BY)} IS NULL AND ${valueOf(sql, REIMBURSEMENT)} IS NULL
    AND trim(COALESCE(${valueOf(sql, IMPORTED_PARTNER)}, '')) <> '')`;

/** A repaid expense `r`'s repaid day, `YYYY-MM-DD`, or null. */
export const repaidDay = (sql: SqlClient.SqlClient) =>
  sql`substr(${valueOf(sql, REPAID_ON)}, 1, 10)`;

/** Why a `fundedBy` value is refused: only a person pays from their own money. */
export const fundedByRefusal = (value: unknown) =>
  typeof value === "string" && !value.startsWith("person:")
    ? "Funded by takes the person who paid from their own money, not an agent."
    : undefined;

/**
 * Whether an expense `r` was company cash out: the company paid it, or paid its partner back.
 * One a partner gave, or is still owed for, never left the company's accounts.
 */
export const companyCashOut = (sql: SqlClient.SqlClient) =>
  sql`(NOT ${partnerFunded(sql)} OR COALESCE(${valueOf(sql, REIMBURSEMENT)}, '') = 'repaid')`;

/**
 * The day a company-cash-out expense `r` left the accounts when that isn't its own date: a
 * partner's repaid day, `YYYY-MM-DD`. NULL for the company's own, or a repaid one with no day.
 */
export const partnerRepaidDay = (sql: SqlClient.SqlClient) =>
  sql`CASE WHEN ${partnerFunded(sql)} THEN ${repaidDay(sql)} END`;
