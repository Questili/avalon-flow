import type { AvalonEngineCommand } from "@t3tools/contracts/avalonEngine";

import type { AvalonEngineAnswer } from "./act.ts";
import type { AvalonUndoUnanswered } from "../avalonUndo.ts";
import { avalonUndoLeft } from "./copy.ts";
import { avalonAddUndo } from "./forms.ts";

/** A record just added, and what takes it back. */
export interface AvalonAdded {
  readonly made: { readonly id: string; readonly kind: string };
  readonly back: ReadonlyArray<AvalonEngineCommand>;
  /** The save it takes back. */
  readonly seq: number;
}

/** What this save added and can take back; none when it added nothing, or it is there to stay. */
export const avalonAdded = (
  command: AvalonEngineCommand | undefined,
  answer: AvalonEngineAnswer,
): AvalonAdded | undefined => {
  if (command?.do !== "add" || answer._tag !== "done") return undefined;
  const made = answer.wrote.find((one) => one.kind === command.kind);
  const back = avalonAddUndo(command, answer);
  return made && back.length > 0 ? { made, back, seq: answer.seq } : undefined;
};

/** What an Undo has to say: what it left behind, or why it wasn't done. Null when all of it is back. */
export const avalonUndoSays = (
  said: AvalonEngineAnswer,
  m: Parameters<typeof avalonUndoLeft>[1],
): string | null =>
  said._tag === "done" ? avalonUndoLeft(said, m) : said._tag === "same" ? null : said.say;

/** Set where an Undo got no answer, so the same one may be run again. */
export const avalonUndoUnanswered = (said: AvalonEngineAnswer): AvalonUndoUnanswered | null =>
  said._tag === "unsent" && said.retry ? { again: said.say } : null;

/** What went along with a save, in the host's words. Null when only what was asked was done. */
export const avalonAlso = (
  said: AvalonEngineAnswer,
  m: Parameters<typeof avalonUndoLeft>[1],
): string | null => (said._tag === "done" && said.also !== undefined ? m(said.also) : null);

/** One record after another from a form that stays open. */
export interface AvalonAddRounds {
  /** Part of each field's key: what a field keeps beside the draft, such as a search, starts over. */
  readonly round: number;
  /** All that was added, the last one at the end. One that can't be taken back is undefined. */
  readonly added: ReadonlyArray<AvalonAdded | undefined>;
}
export const AVALON_ADD_ROUNDS: AvalonAddRounds = { round: 0, added: [] };

/** The form is blank again for the next one. Undo is for `one` alone, never for what came before it. */
export const avalonAddNext = (
  { round, added }: AvalonAddRounds,
  one: AvalonAdded | undefined,
): AvalonAddRounds => ({ round: round + 1, added: [...added, one] });

/** One was taken back. What is being typed for the next one stays. */
export const avalonAddTakenBack = (
  { round, added }: AvalonAddRounds,
  one: AvalonAdded,
): AvalonAddRounds => ({ round, added: added.filter((other) => other !== one) });
