import type {
  AvalonEngineActResult,
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEngineListBlock,
  AvalonEngineRow,
} from "@t3tools/contracts";
import { mSource, type M } from "gt-i18n";

import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";
import type { AvalonCellPart } from "./lookTypes.ts";

/** Adding a record of the kind a field points at, from the list it is chosen in. */
export interface AvalonPickAdd {
  readonly can: AvalonEngineDoable;
  /** The field that names it, for what was typed; null when nobody types this kind's name. */
  readonly title: string | null;
}

export interface AvalonPickOption {
  readonly id: string;
  readonly name: string;
  /** What it belongs to, which tells two of one name apart. */
  readonly beside?: string;
}

export interface AvalonPicked {
  readonly options: ReadonlyArray<AvalonPickOption>;
  readonly more: boolean;
  /** Null when this person may not add one here. */
  readonly add: AvalonPickAdd | null;
  /** What the host says when there is nothing to choose, with who can add one. */
  readonly none: string;
}

const besideOf = (row: AvalonEngineRow, columns: AvalonEngineListBlock["columns"]) =>
  columns
    .flatMap(({ name, type }) => {
      const cell = row.cells[name];
      return type._tag === "link" && cell !== null && typeof cell === "object" && "to" in cell
        ? cell.to.map((one) => one.title)
        : [];
    })
    .filter((title) => title !== row.title)
    .join(", ");

/** The host's answer to `pick.<kind>`. A kind's title is the first column it sends. */
export function avalonPicked(block: AvalonEngineListBlock): AvalonPicked {
  const can = block.can.find((one) => one.id === "add");
  const beside = (row: AvalonEngineRow) => {
    const text = besideOf(row, block.columns);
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

/** The last row of a picker. One that is already there by that very name is chosen, not added. */
export function avalonPickAddLabel(
  picked: Pick<AvalonPicked, "options" | "add">,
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
export const avalonPickAddForm = (
  { can, title }: AvalonPickAdd,
  typed: string,
): AvalonEngineDoable => {
  const name = typed.trim();
  if (name === "" || title === null) return can;
  return {
    ...can,
    asks: can.asks.map((field) => (field.name === title ? { ...field, start: name } : field)),
  };
};

/** The record that form just made, as the field it was opened from holds it. */
export function avalonPickAdded(
  { can, title }: AvalonPickAdd,
  answer: Extract<AvalonEngineActResult, { readonly _tag: "done" }>,
  commands: ReadonlyArray<AvalonEngineCommand>,
  m: M = mSource,
): AvalonCellPart | null {
  const made = answer.wrote.find((one) => one.kind === can.kind);
  if (made === undefined) return null;
  const [command] = commands;
  const name = command?.do === "add" && title !== null ? command.with[title] : undefined;
  return { id: made.id, text: typeof name === "string" ? name : m(COPY.untitled) };
}
