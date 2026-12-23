import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { SpaceAsker } from "../service/SpaceEngine.ts";
import type { Cmd, Numbers, Refusal } from "../types.ts";

/** A record of another kind that a row holds beside its own. */
export type PlannedSide = {
  readonly row: number;
  readonly kind: string;
  /** The field that ties it to the record it stands beside. */
  readonly link: string;
  readonly values: Readonly<Record<string, unknown>>;
  readonly keep: boolean;
  readonly notSameAs: ReadonlyArray<string>;
};
export type Planned = {
  readonly row: number;
  readonly line: number;
  readonly values: Readonly<Record<string, unknown>>;
  /** Those it already had. */
  readonly numbers: Readonly<Record<string, string>>;
  readonly moves: ReadonlyArray<string>;
  /** Added with it, before it moves on: what is locked takes no more. */
  readonly sides: ReadonlyArray<PlannedSide>;
  /** Add it whatever it looks like. */
  readonly keep: boolean;
  readonly notSameAs: ReadonlyArray<string>;
};
export type Turned =
  | { readonly row: Planned; readonly side?: PlannedSide; readonly no: Refusal }
  | { readonly row: Planned; readonly side?: PlannedSide; readonly ask: ReadonlyArray<string> };

/** One look at a time finds the true first fault; past this many, rows are tried apart in halves. */
const ONE_BY_ONE = 8;
/** Every look holds the database, so a file full of faults is told in parts, and says so. */
const LONGEST_MS = 8_000;

export const commandsFor = (kind: string, rows: ReadonlyArray<Planned>) => {
  const commands: Array<Cmd> = [];
  const numbers: Record<string, Readonly<Record<string, string>>> = {};
  const rowAt: Array<{ readonly row: Planned; readonly side?: PlannedSide }> = [];
  for (const row of rows) {
    commands.push({
      do: "add",
      kind,
      as: `r${row.row}`,
      with: row.values,
      ...(row.notSameAs.length === 0 ? {} : { notSameAs: row.notSameAs }),
    });
    rowAt.push({ row });
    if (Object.keys(row.numbers).length > 0) numbers[`r${row.row}`] = row.numbers;
    for (const side of row.sides) {
      commands.push({
        do: "add",
        kind: side.kind,
        with: { ...side.values, [side.link]: `$r${row.row}` },
        ...(side.notSameAs.length === 0 ? {} : { notSameAs: side.notSameAs }),
      });
      rowAt.push({ row, side });
    }
    for (const by of row.moves) {
      commands.push({ do: "move", id: `$r${row.row}`, by });
      rowAt.push({ row });
    }
  }
  return { commands, numbers: numbers satisfies Numbers, rowAt };
};

/**
 * Tries rows on the engine without saving, until those left are ones it would add together. `done` is
 * false when time ran out first, so there may be more it would turn away.
 */
export const judgeRows = Effect.fn("SpaceTransfer.judge")(function* (
  asker: SpaceAsker,
  kind: string,
  planned: ReadonlyArray<Planned>,
) {
  const until = (yield* Clock.currentTimeMillis) + LONGEST_MS;
  const inTime = Effect.map(Clock.currentTimeMillis, (now) => now < until);
  const widened = new Map<number, Planned>();
  const turned = new Map<number, Turned>();
  const left = () =>
    planned.flatMap((one) => (turned.has(one.row) ? [] : [widened.get(one.row) ?? one]));

  /** The first of these the engine turns away, or undefined when it would take them all. */
  const look = Effect.fnUntraced(function* (rows: ReadonlyArray<Planned>) {
    let trying = rows;
    while (trying.length > 0) {
      const { commands, numbers, rowAt } = commandsFor(kind, trying);
      const answer = yield* asker.store.act(asker.org, asker.who, {
        requestId: "transfer-check",
        via: "import-check",
        commands,
        numbers,
        dry: true,
      });
      if ("ok" in answer) return;
      const hit = rowAt[answer.step] ?? { row: trying[0]! };
      const { row, side } = hit;
      if ("no" in answer) return { ...hit, no: answer } satisfies Turned;
      const about = side ?? row;
      const more = answer.ask.filter((id) => !about.notSameAs.includes(id));
      if (!about.keep || more.length === 0) return { ...hit, ask: answer.ask } satisfies Turned;
      const notSameAs = [...about.notSameAs, ...more];
      const wider = side
        ? { ...row, sides: row.sides.map((one) => (one === side ? { ...side, notSameAs } : one)) }
        : { ...row, notSameAs };
      widened.set(row.row, wider);
      trying = trying.map((one) => (one.row === row.row ? wider : one));
      yield* Effect.yieldNow;
    }
    return;
  });

  let looks = 0;
  let apart = false;
  while (true) {
    const hit = yield* look(left());
    if (hit === undefined) return { rows: left(), turned: [...turned.values()], done: true };
    turned.set(hit.row.row, hit);
    looks += 1;
    if (looks >= ONE_BY_ONE && !apart) {
      apart = true;
      const waiting = [left()];
      while (waiting.length > 0 && (yield* inTime)) {
        const some = waiting.pop()!;
        const found = yield* look(some);
        if (found === undefined) continue;
        if (some.length === 1) turned.set(found.row.row, found);
        else {
          const half = Math.ceil(some.length / 2);
          waiting.push(some.slice(half), some.slice(0, half));
        }
      }
    }
    if (!(yield* inTime)) return { rows: left(), turned: [...turned.values()], done: false };
  }
});
