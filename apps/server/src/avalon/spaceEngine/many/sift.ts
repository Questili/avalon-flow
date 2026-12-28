// sift(): which of many changes the engine takes together, and why each of the others stays out.
// Beside decide(), pure and in memory, and like it knows no business.
import { decide, decideInTurns, find, kindOfId, type Taken } from "../engine.ts";
import type { C } from "../lang.ts";
import type { Rec, State } from "../reader.ts";
import { eyes, fieldFor } from "../sight.ts";
import { unseenOf } from "../service/told.ts";
import type { Turns } from "../turns.ts";
import type { Cmd, Refusal, SiftedOutcome, Who } from "../types.ts";

/** What is asked of one record. Its commands go in together or not at all. */
export type Unit = ReadonlyArray<Cmd>;
export type Sifted = {
  /** Units the engine takes all at once, in an order it takes them. */
  readonly goes: ReadonlyArray<number>;
  /** Units that would change nothing. */
  readonly same: ReadonlyArray<number>;
  readonly stays: ReadonlyArray<{ readonly at: number; readonly no: Refusal }>;
  readonly state: State;
  readonly wrote: ReadonlyArray<Rec>;
};

/** Units left out by another one are asked again, this many times. */
const ROUNDS = 20;
/** Units decided one by one before other work gets a turn. */
const TURN = 50;
const APART = 8;

const holds = (rec: Rec | undefined) =>
  JSON.stringify([
    rec?.stage,
    rec?.undone,
    Object.entries(rec?.f ?? {})
      .filter(([, value]) => value != null)
      .toSorted(),
  ]);
const idIn = (unit: Unit) => (unit[0] === undefined || unit[0].do === "add" ? "" : unit[0].id);
const withoutRev = (unit: Unit): Unit =>
  unit.map((cmd) => {
    if (cmd.do !== "edit" && cmd.do !== "move") return cmd;
    const { rev: _, ...rest } = cmd;
    return rest;
  });
/** Whether this step added something, though its own record may look as it did. */
const added = (c: C, before: State, [cmd]: Unit, wrote: ReadonlyArray<Rec>) => {
  const makes =
    cmd?.do === "move" ? c.kinds[find(before, cmd.id)?.kind ?? ""]?.makes[cmd.by] : undefined;
  return (
    makes !== undefined &&
    wrote.some(
      (rec) =>
        rec.kind === makes.kind &&
        find(before, rec.id) === undefined &&
        (makes.link === undefined || rec.f[makes.link] === idIn([cmd!])),
    )
  );
};

/**
 * All of them first, since some are only right together. Then each on top of those before it, so one
 * record's rule never holds up the rest, and at the end those that fit once more as one request.
 */
function* sift(
  c: C,
  state: State,
  who: Who,
  units: ReadonlyArray<Unit>,
  turned: (unit: Unit) => Refusal | undefined,
): Turns<Sifted> {
  const refused = units.map(turned);
  const e = eyes(c, state, who);
  /** The record a unit is about, once they may know of it: one they can't open is left to `decide`. */
  const about = (unit: Unit) => {
    const rec = find(state, idIn(unit));
    return rec && !rec.undone && (!e.see || e.see(rec)) ? rec : undefined;
  };
  /** The step it is at, when they are shown it. */
  const stepOf = (unit: Unit) => {
    const rec = about(unit);
    return rec && fieldFor(e, rec, "stage");
  };
  /** Already at the step this move leads to. */
  const isThere = (unit: Unit) => {
    const [cmd] = unit;
    const at = cmd?.do === "move" ? stepOf(unit) : undefined;
    return (
      cmd?.do === "move" &&
      at !== undefined &&
      c.kinds[kindOfId(cmd.id)]!.d.moves?.[cmd.by]?.to === at &&
      !c.kinds[kindOfId(cmd.id)]!.d.moves![cmd.by]!.from.includes(at)
    );
  };
  /** Whether a unit the engine took changes nothing. Of a move, only whoever is shown the step is told. */
  const isIdle = (unit: Unit, before: State, { state: after, wrote }: Taken) =>
    holds(find(before, idIn(unit))) === holds(find(after, idIn(unit))) &&
    !added(c, before, unit, wrote) &&
    (unit[0]?.do !== "move" || stepOf(unit) !== undefined);
  const settled = function* (
    goes: ReadonlyArray<number>,
    same: ReadonlyArray<number>,
    stays: Sifted["stays"],
  ): Turns<Sifted | { readonly at: number; readonly no: Refusal }> {
    if (goes.length === 0) return { goes, same, stays, state, wrote: [] };
    const steps = goes.flatMap((at) => units[at]!.map(() => at));
    const answer = yield* decideInTurns(
      c,
      state,
      who,
      goes.flatMap((at) => units[at]!),
    );
    yield;
    if ("ok" in answer) {
      const still = new Set(goes.filter((at) => isIdle(units[at]!, state, answer)));
      const idle = new Set([...still].map((at) => idIn(units[at]!)));
      return {
        goes: goes.filter((at) => !still.has(at)),
        same: [...same, ...still],
        stays,
        state: answer.state,
        wrote: answer.wrote.filter((rec) => !idle.has(rec.id)),
      };
    }
    const no: Refusal = "no" in answer ? answer : ALIKE;
    return { at: steps[no.step] ?? goes[0]!, no };
  };

  if (refused.every((no) => no === undefined)) {
    const together = yield* settled(
      units.map((_, at) => at),
      [],
      [],
    );
    if ("goes" in together) return together;
  }

  const same: Array<number> = [];
  const stays: Array<{ readonly at: number; readonly no: Refusal }> = [];
  let goes: Array<number> = [];
  let waiting: Array<number> = [];
  for (const [at, unit] of units.entries()) {
    const rec = about(unit);
    const moved = unit.find((cmd) => (cmd.do === "edit" || cmd.do === "move") && cmd.rev);
    const no = refused[at];
    if (no) stays.push({ at, no });
    else if (isThere(unit)) same.push(at);
    else if (rec !== undefined && moved && "rev" in moved && moved.rev !== rec.rev)
      stays.push({ at, no: { no: "Someone changed it just now.", rule: "rev", step: 0 } });
    else waiting.push(at);
  }
  let after = state;
  for (let round = 0; waiting.length > 0; round += 1) {
    const left: Array<{ readonly at: number; readonly no: Refusal }> = [];
    for (const [turn, at] of waiting.entries()) {
      if (turn % TURN === TURN - 1) yield;
      const unit = withoutRev(units[at]!);
      const answer = decide(c, after, who, unit);
      if (!("ok" in answer)) {
        left.push({ at, no: "no" in answer ? answer : ALIKE });
        continue;
      }
      if (isIdle(unit, after, answer)) {
        same.push(at);
        continue;
      }
      goes.push(at);
      after = answer.state;
    }
    if (left.length === waiting.length || round === ROUNDS) {
      stays.push(...left);
      break;
    }
    waiting = left.map((one) => one.at);
  }
  let answer = yield* settled(goes, same, stays);
  for (let tries = 0; !("goes" in answer); tries += 1) {
    const refusal = answer;
    if (tries < APART) {
      stays.push(refusal);
      goes = goes.filter((at) => at !== refusal.at);
    } else {
      stays.push(...goes.map((at) => ({ at, no: refusal.no })));
      goes = [];
    }
    answer = yield* settled(goes, same, stays);
  }
  return answer;
}
const ALIKE: Refusal = { no: "A similar record already exists.", rule: "same", step: 0 };

/** `sift` as a store answers it, and how many of those that go a reader couldn't open then. */
export function* siftFor(
  c: C,
  state: State,
  who: Who,
  units: ReadonlyArray<Unit>,
  turned: (unit: Unit) => Refusal | undefined = () => undefined,
): Turns<{
  readonly outcome: Omit<SiftedOutcome, "unseen">;
  readonly unseenBy: (theirs: State, reader: Who) => Turns<number>;
}> {
  const { goes, same, stays, state: after, wrote } = yield* sift(c, state, who, units, turned);
  const asked = goes.flatMap((at) => units[at]!);
  const unseen = unseenOf(c, who, asked, state, after, wrote);
  const outcome: Omit<SiftedOutcome, "unseen"> = {
    goes,
    same,
    stays,
    wrote: wrote.map(({ id, kind }) => ({
      id,
      kind,
      made: find(state, id) === undefined,
      ...(unseen.has(id) ? { unseen: true } : {}),
    })),
  };
  /** `theirs` holds what deciding what `reader` opens takes, which `state` may not. */
  const unseenBy = function* (theirs: State, reader: Who): Turns<number> {
    if (reader.owner || goes.length === 0) return 0;
    const answer = yield* decideInTurns(c, theirs, who, asked);
    const then = "ok" in answer ? answer.state : after;
    const { see } = eyes(c, then, reader);
    return goes.filter((at) => {
      const rec = find(then, idIn(units[at]!));
      return rec !== undefined && see !== undefined && !see(rec);
    }).length;
  };
  return { outcome, unseenBy };
}
