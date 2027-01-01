import { avalonActEmpty, avalonActSays } from "@t3tools/client-runtime/avalon/engine/act";
import {
  avalonDraftValue,
  avalonFieldSent,
  avalonMadeBy,
  avalonUndo,
  type AvalonEditConflictBaseline,
} from "@t3tools/client-runtime/avalon/engine/forms";
import type {
  AvalonEngineActResult,
  AvalonEngineCell,
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEnginePageView,
  AvalonEngineRow,
  AvalonEngineValueType,
} from "@t3tools/contracts/avalonEngine";
import type { useMessages } from "gt-react-native";

/** What a record was before a change, so the change can be taken back. */
export interface EngineBefore {
  readonly title: string;
  readonly label: string;
  readonly row: AvalonEngineRow;
  readonly stage: string | undefined;
  /** The moves this person has on its page, the one made among them, for the way back. */
  readonly can: ReadonlyArray<AvalonEngineDoable>;
  readonly typeOf: (name: string) => AvalonEngineValueType | undefined;
  /** Set after a stale-edit conflict: only these fields have verified pre-save values at `row.rev`. */
  readonly known?: ReadonlySet<string> | undefined;
}
/** What a form's record held before saving: only an edit form's fields carry stored values. */
export function engineFormBefore(input: {
  readonly doable: AvalonEngineDoable;
  readonly row: AvalonEngineRow | undefined;
  readonly over?: AvalonEditConflictBaseline | null | undefined;
  readonly label: string;
  readonly stage: string | undefined;
}): EngineBefore | undefined {
  const { doable, row, over, label, stage } = input;
  if (row === undefined) return undefined;
  // A record's own page may send what a change starts from with the fields, not the record;
  // a move's fields carry suggested defaults, never stored values.
  const baseCells =
    doable.id === "edit"
      ? {
          ...Object.fromEntries(doable.asks.map((field) => [field.name, field.start ?? null])),
          ...row.cells,
        }
      : row.cells;
  return {
    title: row.title,
    label,
    row:
      over != null
        ? { ...row, rev: over.rev, cells: { ...baseCells, ...over.cells } }
        : doable.id === "edit"
          ? { ...row, cells: baseCells }
          : row,
    ...(over != null ? { known: over.known } : {}),
    stage,
    can: [doable],
    typeOf: (name) => doable.asks.find((field) => field.name === name)?.type,
  };
}
/**
 * How a step is taken: in a form, which says what `engineStepSays` has to and is the only question,
 * else after an alert that says it, or at once.
 */
export const engineStepWay = ({
  id,
  asks,
  confirm,
}: Pick<AvalonEngineDoable, "id" | "asks" | "confirm">): "form" | "alert" | "now" =>
  asks.length > 0 || id === "edit" ? "form" : confirm ? "alert" : "now";
/** What to know before a step: what it adds, what it leaves empty, and `final` when nothing takes it back. */
export const engineStepSays = (
  step: Pick<AvalonEngineDoable, "label" | "adds" | "blanks" | "removes" | "final">,
  m: ReturnType<typeof useMessages>,
  final: string,
): string | null =>
  [avalonActSays(step, m), avalonActEmpty(step, m), step.final === true ? final : null]
    .filter((one) => one !== null)
    .join(" ") || null;
/** What a step leaves its record called and at, or undefined when it stays where it was. */
export const avalonStepBecame = (
  step: { readonly to?: string | undefined },
  before: EngineBefore | undefined,
) =>
  before === undefined || step.to === undefined || step.to === before.stage
    ? undefined
    : `${before.title}: ${before.label}`;
type Done = Extract<AvalonEngineActResult, { readonly _tag: "done" }>;
type Edit = Extract<AvalonEngineCommand, { readonly do: "edit" }>;

/** Something in it this person can't open, or an amount in two currencies, can't be sent back. */
const sendable = (cell: AvalonEngineCell) => {
  if (cell === null || typeof cell !== "object") return true;
  if (cell._tag === "links") return cell.to.every((one) => one.id !== null);
  return cell._tag !== "money" || cell.amounts.length < 2;
};

/** The change that puts a record's fields back, or null when some of them can't be. */
function engineEditBack(command: Edit, before: EngineBefore, done: Done): Edit | null {
  const rev = done.wrote.find((one) => one.id === command.id)?.rev;
  if (rev === undefined) return null;
  const fields: Record<string, Edit["with"][string]> = {};
  for (const name of Object.keys(command.with)) {
    if (before.known !== undefined && !before.known.has(name)) return null;
    const held = before.row.cells[name];
    const type = before.typeOf(name);
    if (held === undefined || type === undefined || !sendable(held)) return null;
    const read = avalonFieldSent(
      { name, type, signed: true, start: held },
      avalonDraftValue(held),
      { decimalMark: "." },
    );
    if (!read.ok) return null;
    fields[name] = read.value;
  }
  return { do: "edit", id: command.id, rev, with: fields };
}

/** What puts a record back as it was before a change, or null when this person has no way to. */
export function engineBack(
  command: AvalonEngineCommand,
  before: EngineBefore,
  done: Done,
): ReadonlyArray<AvalonEngineCommand> | null {
  if (command.do === "edit") {
    const edit = engineEditBack(command, before, done);
    return edit === null ? null : [edit];
  }
  if (command.do !== "move") return null;
  const { can, row, stage } = before;
  const move = can.find((one) => one.kind === row.kind && one.id === command.by);
  const back = avalonUndo({
    command,
    row: stage === undefined ? row : { ...row, stage },
    rev: done.wrote.find((one) => one.id === row.id)?.rev,
    move,
    can,
    fields: Object.keys(command.with ?? {}).flatMap((name) => {
      const type = before.typeOf(name);
      return type === undefined ? [] : [{ name, type }];
    }),
  });
  const added = avalonMadeBy(move, done, stage);
  return back === null || added === undefined ? back : [...back, { do: "reverse", id: added.id }];
}

/** The stage a record is in: a record's own page keeps it beside the record, a list in its row. */
export function engineStageOf(row: AvalonEngineRow, about: AvalonEnginePageView["about"]) {
  if (row.id === about?.row.id) return about.stage;
  const { stage } = row.cells;
  return typeof stage === "string" ? stage : undefined;
}
