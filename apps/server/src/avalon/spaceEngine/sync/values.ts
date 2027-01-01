// A service's values as this kind keeps them, by the same readers an import's cells go through.
import { isAvalonCurrency } from "@t3tools/contracts/avalonCurrency";
import type { AvalonEngineSyncPlan } from "@t3tools/contracts/avalonEngineSync";
import type { AvalonEngineTransferField } from "@t3tools/contracts/avalonEngineTransfer";

import { clean } from "../../connections/ResultText.ts";
import { shortHash } from "../../shortHash.ts";
import { capText } from "../../text.ts";
import { currencyDigits } from "../../work/money.ts";
import type { C, CKind } from "../lang.ts";
import { rightsOf } from "../service/rights.ts";
import { transferFields } from "../transfer/columns.ts";
import { nameFinder } from "../transfer/matching.ts";
import { readCell } from "../transfer/readCell.ts";
import type { Who } from "../types.ts";
import type { Row } from "./answer.ts";

/** The service as the engine sees it: no person, and nothing of its own kind is closed to it. */
export const serviceWho = (syncId: string): Who => ({
  id: `app:${syncId}`,
  owner: true,
  roles: [],
});

/** What one value there can fill. Links, people and files need more than the value to be told. */
const FILLED = new Set(["text", "number", "money", "date", "datetime", "choice", "yesno"]);

/** The fields of a kind a service may fill. */
export const fillable = (c: C, kind: string): ReadonlyArray<AvalonEngineTransferField> =>
  transferFields(c, rightsOf(c, serviceWho("")), kind).filter(
    (field) =>
      field.kind === "currency" ||
      (FILLED.has(field.kind) &&
        (field.kind !== "money" || ["home", "@"].includes(c.kinds[kind]!.cur))),
  );

/** Why no service can keep this kind, in words for an owner. */
export const notKept = (kind: CKind): string | undefined =>
  kind.part
    ? "These belong to another record, so they come with it."
    : kind.d.posted
      ? "These are never changed once added, so nothing can keep them up to date."
      : kind.repeat
        ? "These repeat by themselves here."
        : undefined;

/** A field that has to be filled and that neither the service nor the Space itself fills. */
export const unfilled = (
  kind: CKind,
  fields: ReadonlyArray<AvalonEngineTransferField>,
  mapped: ReadonlySet<string>,
) => {
  const byMe = Object.values(kind.fields).find(
    (field) => field.d.need && !mapped.has(field.name) && !field.d.auto && field.start?.op === "me",
  );
  return (
    byMe?.name ??
    Object.values(kind.fields).find(
      (field) =>
        (field.d.need || field.d.need_at?.includes(kind.stages[0] ?? "")) &&
        !field.d.auto &&
        field.start === undefined &&
        !mapped.has(field.name) &&
        field.d.type !== "serial",
    )?.name ??
    fields.find((field) => field.need && !field.hasStart && !mapped.has(field.name))?.name
  );
};

export type Reading = {
  readonly kind: CKind;
  readonly plan: AvalonEngineSyncPlan;
  readonly fields: ReadonlyMap<string, AvalonEngineTransferField>;
  readonly home: string;
  readonly country: string | null | undefined;
  readonly zone: string;
  /** Changes when the same row would be kept in another way. */
  readonly mark: string;
};

export const readingOf = (
  c: C,
  plan: AvalonEngineSyncPlan,
  around: Pick<Reading, "home" | "country" | "zone">,
): Reading => {
  const kind = c.kinds[plan.kind]!;
  const defs = plan.fields.map(({ field }) => kind.fields[field]?.d);
  return {
    kind,
    plan,
    fields: new Map(fillable(c, plan.kind).map((field) => [field.name, field])),
    ...around,
    mark: shortHash(JSON.stringify([plan.fields, defs, kind.cur, around]), 12),
  };
};

/** What a row says of what is kept of it, so the same words twice change nothing. */
export const toldOf = (reading: Reading, row: Row) =>
  shortHash(
    JSON.stringify([
      reading.mark,
      reading.plan.fields.map(({ from }) => row[from] ?? null),
      reading.fields.has("currency") ? null : (row["currency"] ?? null),
    ]),
    24,
  );

const nobody = nameFinder([], { left: 0, missed: false });

/** A plain value as the text an import reads, or undefined when it is none. */
const textOf = (value: unknown): string | undefined => {
  switch (typeof value) {
    case "string":
      return clean(value).trim();
    case "number":
      return Number.isFinite(value) ? String(value) : undefined;
    case "boolean":
      return value ? "yes" : "no";
    default:
      return undefined;
  }
};

/**
 * A row as what to write: each field it fills, blank where the service has nothing or says what can't
 * be kept here, and why of the first such one. A value that doesn't fit is never left as it was:
 * that would show something the service no longer says.
 */
export const readRow = (
  reading: Reading,
  row: Row,
): { readonly with: Readonly<Record<string, unknown>>; readonly no?: string } => {
  const { kind, plan, fields, home, country, zone } = reading;
  const given: Record<string, unknown> = {};
  let no: string | undefined;
  const own = kind.cur === "@";
  const source = new Map(plan.fields.map(({ field, from }) => [field, from]));
  const said = row[source.get("currency") ?? "currency"];
  const currency = typeof said === "string" ? said.trim().toUpperCase() : "";
  const known = isAvalonCurrency(currency) ? currency : undefined;
  // An amount without its currency would be read as the company's own.
  if (own && known !== undefined) given["currency"] = known;
  for (const { field: name, from } of plan.fields) {
    const field = fields.get(name);
    if (field === undefined) continue;
    if (field.kind === "currency") {
      if (known === undefined && said != null && said !== "")
        no ??= `${field.label}: “${capText(String(said), 20)}” isn't a currency.`;
      continue;
    }
    const value = row[from] ?? null;
    given[name] = null;
    if (value === null || value === "") continue;
    const isMoney = field.kind === "money";
    const unit = own ? (known ?? home) : home;
    // An app adds up in more decimals than the currency has.
    const text =
      isMoney && typeof value === "number" && Number.isFinite(value)
        ? value.toFixed(currencyDigits(unit))
        : textOf(value);
    if (text === undefined) {
      no ??= `${field.label}: this isn't one plain value.`;
      continue;
    }
    if (text === "") continue;
    if (isMoney && !own && known !== undefined && known !== home) {
      no ??= `${field.label}: this is in ${known}, and these are kept in ${home}.`;
      continue;
    }
    const read = readCell(kind.fields[name]!, field, text, {
      header: "",
      people: nobody,
      kept: isMoney ? unit : undefined,
      currency: undefined,
      home,
      country,
      // Services write numbers one way, whatever the company's own is.
      decimalMark: ".",
      dateFormat: undefined,
      year: "",
      zone,
    });
    if ("say" in read) no ??= `${field.label}: “${capText(text, 40)}”. ${read.say}`;
    else given[name] = read.value;
  }
  return { with: given, ...(no === undefined ? {} : { no }) };
};
/** Fields that would name whoever adds a record, which here is nobody. */
export const unsaidBy = (kind: CKind, filled: Readonly<Record<string, unknown>>) =>
  Object.fromEntries(
    Object.values(kind.fields).flatMap((field) =>
      field.start?.op === "me" && !field.d.auto && !(field.name in filled)
        ? [[field.name, null] as const]
        : [],
    ),
  );
