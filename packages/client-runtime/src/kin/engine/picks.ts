import type {
  KinEngineActResult,
  KinEngineCommand,
  KinEngineDoable,
  KinEngineFormField,
  KinEngineListBlock,
  KinEngineListInput,
  KinEngineRow,
} from "@t3tools/contracts";
import { mSource, type M } from "gt-i18n";

import { KIN_ENGINE_COPY as COPY } from "./copy.ts";
import { kinFormCommand, kinFormStart, type KinEngineDraft } from "./forms.ts";
import type { KinCellPart } from "./lookTypes.ts";

/** Adding a record of the kind a field points at, from the list it is chosen in. */
export interface KinPickAdd {
  readonly can: KinEngineDoable;
  /** The field that names it, for what was typed; null when nobody types this kind's name. */
  readonly title: string | null;
}

export interface KinPickOption {
  readonly id: string;
  readonly name: string;
  /** What it belongs to, which tells two of one name apart. */
  readonly beside?: string;
}

export interface KinPicked {
  readonly options: ReadonlyArray<KinPickOption>;
  readonly more: boolean;
  /** Null when this person may not add one here. */
  readonly add: KinPickAdd | null;
  /** What the host says when there is nothing to choose, with who can add one. */
  readonly none: string;
}

/** What a record named on its own belongs to: two may have one name, and differ in whose they are. */
export const kinRowBeside = (row: KinEngineRow, names = Object.keys(row.cells)) =>
  names
    .flatMap((name) => {
      const cell = row.cells[name];
      return cell !== null && typeof cell === "object" && "to" in cell
        ? cell.to.map((one) => one.title)
        : [];
    })
    .filter((title) => title !== row.title)
    .join(", ");

/** The host's answer to `pick.<kind>`. A kind's title is the first column it sends. */
export function kinPicked(block: KinEngineListBlock): KinPicked {
  const can = block.can.find((one) => one.id === "add");
  const beside = (row: KinEngineRow) => {
    const text = kinRowBeside(
      row,
      block.columns.map((one) => one.name),
    );
    return text === "" ? {} : { beside: text };
  };
  const title = can?.asks.find(
    ({ name, type }) =>
      name === block.columns[0]?.name && type._tag === "text" && type.many !== true,
  );
  return {
    options: block.rows.map((row) => ({ id: row.id, name: row.title, ...beside(row) })),
    more: block.next !== undefined,
    add: can === undefined ? null : { can, title: title?.name ?? null },
    none: block.empty,
  };
}

/** Records other fields of the form already point at, such as the customer a problem is for. */
export type KinPickNear = ReadonlyArray<{ readonly kind: string; readonly id: string }>;
export const kinPickNear = (
  asks: ReadonlyArray<KinEngineFormField>,
  draft: KinEngineDraft,
  field: string,
): KinPickNear =>
  asks.flatMap(({ name, type }) => {
    const held = draft[name];
    if (name === field || type._tag !== "link" || typeof held !== "object") return [];
    return held.flatMap(({ id }) => (id === null ? [] : [{ kind: type.kind, id }]));
  });

type Read = { readonly ok: true; readonly value: KinEngineListBlock } | { readonly ok: false };
/** What there is to choose, those that go with what the form already holds first. */
export async function kinPickRead(
  ask: (more: Pick<KinEngineListInput, "filters">) => Promise<Read>,
  near: KinPickNear,
): Promise<Read> {
  const all = await ask({});
  if (!all.ok) return all;
  const filters = all.value.columns.flatMap(({ name, type }) => {
    const is = near.flatMap((one) =>
      type._tag === "link" && type.kind === one.kind ? [one.id] : [],
    );
    return is.length === 0 ? [] : [{ name, is }];
  });
  if (filters.length === 0) return all;
  const theirs = await ask({ filters });
  if (!theirs.ok) return all;
  const { rows } = theirs.value;
  const first = new Set(rows.map((one) => one.id));
  return {
    ok: true,
    value: { ...all.value, rows: [...rows, ...all.value.rows.filter((one) => !first.has(one.id))] },
  };
}

/** The last row of a picker. One that is already there by that very name is chosen, not added. */
export function kinPickAddLabel(
  picked: Pick<KinPicked, "options" | "add">,
  typed: string,
  m: M = mSource,
): string | null {
  const { add } = picked;
  const name = typed.trim();
  if (add === null) return null;
  if (name === "" || add.title === null) return add.can.label;
  const same = name.toLocaleLowerCase();
  return picked.options.some((one) => one.name.trim().toLocaleLowerCase() === same)
    ? null
    : m(COPY.addNamed(name));
}

/** The kind's own form, with what was typed as its name. */
export const kinPickAddForm = ({ can, title }: KinPickAdd, typed: string): KinEngineDoable => {
  const name = typed.trim();
  if (name === "" || title === null) return can;
  return {
    ...can,
    asks: can.asks.map((field) => (field.name === title ? { ...field, start: name } : field)),
  };
};

/** Adds it from its name alone, when that is all it has to have. Null when its form must be asked. */
export function kinPickAddNow(add: KinPickAdd, typed: string): KinEngineCommand | null {
  const { can, title } = add;
  if (typed.trim() === "" || title === null || can.confirm || can.adds !== undefined) return null;
  if (can.asks.some((field) => field.need && field.name !== title)) return null;
  const form = kinPickAddForm(add, typed);
  const made = kinFormCommand(form, kinFormStart(form, undefined), undefined);
  return made.ok ? made.command : null;
}

/** The record that form just made, as the field it was opened from holds it. */
export function kinPickAdded(
  { can, title }: KinPickAdd,
  answer: Extract<KinEngineActResult, { readonly _tag: "done" }>,
  commands: ReadonlyArray<KinEngineCommand>,
  m: M = mSource,
): KinCellPart | null {
  const made = answer.wrote.find((one) => one.kind === can.kind);
  if (made === undefined) return null;
  const [command] = commands;
  const name = command?.do === "add" && title !== null ? command.with[title] : undefined;
  return { id: made.id, text: typeof name === "string" ? name : m(COPY.untitled) };
}
