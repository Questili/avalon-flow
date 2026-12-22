import { KIN_ENGINE_COPY } from "@t3tools/client-runtime/kin/engine/copy";
import {
  formatKinMoney,
  parseKinMoney,
  type KinEngineCell,
  type KinEngineColumn,
  type KinEngineCommand,
  type KinEngineFormField,
  type KinEngineRow,
} from "@t3tools/contracts";

export type EngineSent = Extract<KinEngineCommand, { readonly do: "add" }>["with"];
export interface EngineOption {
  readonly id: string;
  readonly name: string;
}
/** What a form holds for a field while it is filled in: what was typed, or what was picked. */
export interface EngineDraft {
  readonly text: string;
  readonly picked: ReadonlyArray<EngineOption>;
}
export type EngineDrafts = Readonly<Record<string, EngineDraft>>;
export const ENGINE_BLANK: EngineDraft = { text: "", picked: [] };

export function engineDraftOf(cell: KinEngineCell | undefined): EngineDraft {
  if (cell === null || cell === undefined) return ENGINE_BLANK;
  if (typeof cell !== "object") return { text: String(cell), picked: [] };
  switch (cell._tag) {
    case "money": {
      const [one] = cell.amounts;
      return one === undefined
        ? ENGINE_BLANK
        : { text: formatKinMoney(one.minor, one.currency, { bare: true }), picked: [] };
    }
    case "people":
      return { text: "", picked: cell.who };
    case "links":
      return {
        text: "",
        picked: cell.to.flatMap((one) =>
          one.id === null ? [] : [{ id: one.id, name: one.title }],
        ),
      };
    case "files":
      return { text: "", picked: cell.files };
  }
}

export const engineIsMany = (type: KinEngineFormField["type"]) =>
  "many" in type && type.many === true;

/** The currency an amount is in: the one it starts with, another on the record, else the company's. */
export function engineCurrency(
  field: KinEngineFormField,
  row: Pick<KinEngineRow, "cells"> | null,
  home: string | null,
): string | null {
  for (const cell of [field.start, ...Object.values(row?.cells ?? {})])
    if (typeof cell === "object" && cell?._tag === "money" && cell.amounts[0] !== undefined)
      return cell.amounts[0].currency;
  return home;
}

const DAY = /^\d{4}-\d\d-\d\d$/;
const DAY_AND_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;
type Copy = (typeof KIN_ENGINE_COPY)[
  | "required"
  | "badNumber"
  | "badAmount"
  | "badDate"
  | "badTime"];

/** A field as it is sent, or why it can't be yet. Amounts go in whole minor units. */
export function engineFieldSent(
  field: KinEngineFormField,
  draft: EngineDraft,
  currency: string | null,
): { readonly value: EngineSent[string] } | { readonly problem: Copy } {
  const { type } = field;
  const text = draft.text.trim();
  if (type._tag === "yesno") return { value: text === "true" };
  if (type._tag === "person" || type._tag === "link" || type._tag === "file") {
    if (draft.picked.length === 0 && field.need) return { problem: KIN_ENGINE_COPY.required };
    const ids = draft.picked.map((one) => one.id);
    return { value: engineIsMany(type) ? ids : (ids[0] ?? null) };
  }
  if (text === "") return field.need ? { problem: KIN_ENGINE_COPY.required } : { value: null };
  switch (type._tag) {
    case "number": {
      const number = Number(text.replaceAll(/[,\s]/g, ""));
      return Number.isFinite(number) && (field.signed !== false || number >= 0)
        ? { value: number }
        : { problem: KIN_ENGINE_COPY.badNumber };
    }
    case "money": {
      const read = parseKinMoney(text, currency ?? "");
      return "money" in read &&
        read.money.currency === currency &&
        (field.signed === true || read.money.minor >= 0)
        ? { value: read.money.minor }
        : { problem: KIN_ENGINE_COPY.badAmount };
    }
    case "date":
      if (DAY.test(text) || (type.time && DAY_AND_TIME.test(text))) return { value: text };
      return { problem: type.time ? KIN_ENGINE_COPY.badTime : KIN_ENGINE_COPY.badDate };
    default:
      return { value: text };
  }
}

/** A change asks for the fields this person may set, each holding what is there now. */
export const engineAsksOf = (
  columns: ReadonlyArray<KinEngineColumn>,
  row: Pick<KinEngineRow, "cells">,
): ReadonlyArray<KinEngineFormField> =>
  columns
    .filter((column) => column.editable && !column.worked && column.type._tag !== "file")
    .map((column) => ({
      name: column.name,
      label: column.label,
      type: column.type,
      need: false,
      start: row.cells[column.name] ?? null,
    }));

const sameSent = (a: EngineSent[string], b: EngineSent[string]) =>
  JSON.stringify(a) === JSON.stringify(b);

export type EngineChecked =
  | { readonly ok: true; readonly fields: EngineSent }
  | { readonly ok: false; readonly problems: Readonly<Record<string, Copy>> };

/** Everything a form sends. A change sends only what changed, so two people's changes both stay. */
export function engineFormSent(input: {
  readonly asks: ReadonlyArray<KinEngineFormField>;
  readonly drafts: EngineDrafts;
  readonly currency: (field: KinEngineFormField) => string | null;
  readonly changesOnly: boolean;
}): EngineChecked {
  const problems: Record<string, Copy> = {};
  const fields: Record<string, EngineSent[string]> = {};
  for (const field of input.asks) {
    const currency = input.currency(field);
    const sent = engineFieldSent(field, input.drafts[field.name] ?? ENGINE_BLANK, currency);
    if ("problem" in sent) {
      problems[field.name] = sent.problem;
      continue;
    }
    if (input.changesOnly) {
      const was = engineFieldSent({ ...field, need: false }, engineDraftOf(field.start), currency);
      if ("value" in was && sameSent(was.value, sent.value)) continue;
    } else if (sent.value === null) continue;
    fields[field.name] = sent.value;
  }
  return Object.keys(problems).length > 0 ? { ok: false, problems } : { ok: true, fields };
}
