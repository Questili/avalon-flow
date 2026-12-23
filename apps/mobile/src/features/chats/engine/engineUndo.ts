import { kinDraftValue, kinFieldSent } from "@t3tools/client-runtime/kin/engine/forms";
import type {
  KinEngineActResult,
  KinEngineCell,
  KinEngineCommand,
  KinEngineDoable,
  KinEnginePageView,
  KinEngineRow,
  KinEngineValueType,
} from "@t3tools/contracts";

/** What a record was before a change, so the change can be taken back. */
export interface EngineBefore {
  readonly title: string;
  readonly label: string;
  readonly row: KinEngineRow;
  readonly stage: string | undefined;
  readonly typeOf: (name: string) => KinEngineValueType | undefined;
}
/** What a step leaves its record called and at, or undefined when it stays where it was. */
export const kinStepBecame = (
  step: { readonly to?: string | undefined },
  before: EngineBefore | undefined,
) =>
  before === undefined || step.to === undefined || step.to === before.stage
    ? undefined
    : `${before.title}: ${before.label}`;
type Done = Extract<KinEngineActResult, { readonly _tag: "done" }>;
type Edit = Extract<KinEngineCommand, { readonly do: "edit" }>;

/** Something in it this person can't open, or an amount in two currencies, can't be sent back. */
const sendable = (cell: KinEngineCell) => {
  if (cell === null || typeof cell !== "object") return true;
  if (cell._tag === "links") return cell.to.every((one) => one.id !== null);
  return cell._tag !== "money" || cell.amounts.length < 2;
};

/** The change that puts a record's fields back, or null when some of them can't be. */
export function engineEditBack(command: Edit, before: EngineBefore, done: Done): Edit | null {
  const rev = done.wrote.find((one) => one.id === command.id)?.rev;
  if (rev === undefined) return null;
  const fields: Record<string, Edit["with"][string]> = {};
  for (const name of Object.keys(command.with)) {
    const held = before.row.cells[name];
    const type = before.typeOf(name);
    if (held === undefined || type === undefined || !sendable(held)) return null;
    const read = kinFieldSent({ name, type, signed: true, start: held }, kinDraftValue(held));
    if (!read.ok) return null;
    fields[name] = read.value;
  }
  return { do: "edit", id: command.id, rev, with: fields };
}

/** The move that returns a record to the stage it was in, if this person has one that asks nothing. */
export function engineMoveBack(
  stage: string | undefined,
  page: KinEnginePageView,
): KinEngineCommand | null {
  const { about } = page;
  if (about === undefined || stage === undefined) return null;
  const back = about.can.find(
    (one: KinEngineDoable) =>
      one.to === stage && one.makes === undefined && one.asks.length === 0 && !one.confirm,
  );
  return back === undefined
    ? null
    : { do: "move", id: about.row.id, rev: about.row.rev, by: back.id };
}

/** The stage a record is in: a record's own page keeps it beside the record, a list in its row. */
export function engineStageOf(row: KinEngineRow, about: KinEnginePageView["about"]) {
  if (row.id === about?.row.id) return about.stage;
  const { stage } = row.cells;
  return typeof stage === "string" ? stage : undefined;
}
