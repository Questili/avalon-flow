import type { SpaceOption } from "@t3tools/client-runtime/kin/kinSpaceFields";
import { kinMoneyDraft } from "@t3tools/client-runtime/kin/kinLists";
import {
  isKinCurrency,
  parseKinMoney,
  type KinEngineCell,
  type KinEngineColumn,
  type KinEngineCommand,
  type KinEngineFormField,
} from "@t3tools/contracts";

type Sent = Extract<KinEngineCommand, { readonly do: "add" }>["with"][string];
/** What a form holds for one field while it is filled. */
export interface EngineDraft {
  readonly text: string;
  readonly held: ReadonlyArray<SpaceOption>;
}
export type EngineDrafts = Readonly<Record<string, EngineDraft>>;
export const BLANK: EngineDraft = { text: "", held: [] };

export function engineDraft(cell: KinEngineCell | undefined): EngineDraft {
  if (cell === null || cell === undefined) return BLANK;
  if (typeof cell === "boolean") return { text: cell ? "yes" : "", held: [] };
  if (typeof cell !== "object") return { text: String(cell), held: [] };
  switch (cell._tag) {
    case "money": {
      const [one] = cell.amounts;
      return one === undefined ? BLANK : { text: kinMoneyDraft(one, one.currency), held: [] };
    }
    case "links":
      return {
        text: "",
        held: cell.to.flatMap((one) => (one.id === null ? [] : [{ id: one.id, name: one.title }])),
      };
    case "people":
      return { text: "", held: cell.who };
    case "files":
      return { text: "", held: cell.files };
  }
}

const isMany = (type: KinEngineFormField["type"]) =>
  "many" in type && typeof type.many === "boolean" && type.many;

export type EngineFieldProblem = "missing" | "amount" | "number";

/** A field as it is sent, or why it can't be. Amounts go in whole minor units. */
export function engineSent(
  field: KinEngineFormField,
  draft: EngineDraft,
  currency: string | undefined,
): { readonly value: Sent } | { readonly problem: EngineFieldProblem } {
  const { type } = field;
  const text = draft.text.trim();
  if (type._tag === "yesno") return { value: text === "yes" };
  if (type._tag === "link" || type._tag === "person" || type._tag === "file") {
    if (draft.held.length === 0)
      return field.need ? { problem: "missing" } : { value: isMany(type) ? [] : null };
    const ids = draft.held.map((one) => one.id);
    return { value: isMany(type) ? ids : ids[0]! };
  }
  if (text === "") return field.need ? { problem: "missing" } : { value: null };
  if (type._tag === "number") {
    const number = Number(text.replaceAll(",", ""));
    return Number.isFinite(number) ? { value: number } : { problem: "number" };
  }
  if (type._tag === "money") {
    const read = parseKinMoney(text, currency ?? "");
    if (!("money" in read) || !isKinCurrency(read.money.currency)) return { problem: "amount" };
    if (read.money.currency !== currency) return { problem: "amount" };
    return field.signed !== true && read.money.minor < 0
      ? { problem: "amount" }
      : { value: read.money.minor };
  }
  return { value: text };
}

/** An edit asks for the fields its record shows, each holding what is there now. */
export const askOf = (column: KinEngineColumn, cell: KinEngineCell | undefined) =>
  ({
    name: column.name,
    label: column.label,
    type: column.type,
    need: false,
    start: cell ?? null,
  }) satisfies KinEngineFormField;
