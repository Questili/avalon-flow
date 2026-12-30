// reversible.ts: whether a finishing move leaves nothing behind once it is taken back.
import type { AvalonEngineDoable } from "@t3tools/contracts/avalonEngine";

import { cx, empty, run, type Rec } from "../reader.ts";
import {
  inside,
  takenAgain,
  walk,
  whoSet,
  type C,
  type CKind,
  type Node,
  type Read,
} from "../lang.ts";
import type { Rights } from "../service/rights.ts";
import { allReads, grantsOf } from "../sight.ts";
import type { RawRow, Who } from "../types.ts";
import { restsOn } from "../world.ts";

interface Asked {
  readonly c: C;
  readonly who: Who;
  readonly rights: Rights;
  readonly now: string;
}
/** A record on its way: its stage, and what its fields hold. One left out could hold anything. */
interface Then {
  readonly stage: string;
  readonly f: Readonly<Record<string, Rec["f"][string]>>;
}

/** Everything a formula is made of, also in the values it names. */
const parts = (c: C, node: Node): ReadonlyArray<Node> => {
  const all: Node[] = [];
  walk(node, (one) => {
    all.push(one);
    if (one.op === "value") all.push(...parts(c, c.kinds[one.kind]!.values[one.name]!.node));
  });
  return all;
};
/** Turns on when the record was last changed, or on the time of day. */
const isTimed = (c: C, node: Node) =>
  parts(c, node).some(
    (one) =>
      one.op === "today" ||
      one.op === "now" ||
      (one.op === "fact" && (one.name === "changed_at" || one.name === "stage_since")),
  );
/** Rests on what no record says: the minute, the company's own details, or what a currency is. */
const isOutside = (c: C, node: Node) =>
  parts(c, node).some(
    (one) =>
      one.op === "now" ||
      one.op === "company" ||
      one.op === "currency" ||
      one.op === "fact" ||
      restsOn(one),
  );

/** What a test comes to on this record as it is then: undefined when it alone doesn't settle that. */
const settled = ({ c, who, now }: Asked, kind: CKind, node: Node, then: Then) => {
  const isTold = ({ steps, kind: of, name }: Read) =>
    steps.length === 0 &&
    (name === "today" ||
      (of === kind.name && (name === "stage" || (name in kind.fields && name in then.f))));
  if (isOutside(c, node) || !allReads(c, node, kind.name).every(isTold)) return undefined;
  const rec: Rec = {
    id: `${kind.name}:0`,
    kind: kind.name,
    rev: 1,
    cur: "",
    by: "",
    at: now,
    changed: now,
    since: now,
    ...then,
    f: { ...then.f },
  };
  return run(cx(c, { ...empty(c, now.slice(0, 10)), now }, who.id), node, rec) === true;
};

const writtenBy = (kind: CKind, move: string) => ({
  sets: (kind.sets[move] ?? []).map(({ name }) => name),
  clears: kind.d.moves?.[move]?.clears ?? [],
});

/** Something this kind does once finished that going back never takes away again. */
const leavesMore = (c: C, kind: CKind, to: string) =>
  kind.d.stages?.[to]?.closes !== undefined ||
  // It can take a unique place from another record, which doesn't get it back.
  (kind.unique?.takesOver?.length ?? 0) > 0 ||
  Object.values(c.kinds).some(
    ({ name, repeat }) =>
      name !== kind.name &&
      repeat?.every !== undefined &&
      repeat.reads.some((read) => read.kind === kind.name),
  );

/** The fields a record has to be read with before `isReversible` can say yes of it. */
export const reversibleReads = (
  { c, who }: Pick<Asked, "c" | "who">,
  kind: CKind,
  tick: AvalonEngineDoable,
): ReadonlyArray<string> => {
  const moves = [
    tick.id,
    ...Object.values(tick.back ?? {}),
    ...Object.values(tick.backSteps ?? {}).flat(),
  ];
  const tests = [
    ...moves.flatMap((move) => kind.only[move] ?? []).map(({ node }) => node),
    ...kind.rules.map(({ node }) => node),
    ...grantsOf(c, who, kind.name).flatMap(({ see }) => see ?? []),
  ];
  return [
    ...moves.flatMap((move) => {
      const { sets, clears } = writtenBy(kind, move);
      return [...sets, ...clears];
    }),
    ...Object.values(kind.fields).flatMap(({ name, d }) =>
      d.need || d.need_at !== undefined || d.type === "serial" ? [name] : [],
    ),
    ...[kind.repeat?.on, kind.repeat?.every].flatMap((name) => name ?? []),
    ...tests.flatMap((node) =>
      allReads(c, node, kind.name).flatMap((read) => (read.kind === kind.name ? [read.name] : [])),
    ),
  ];
};

/**
 * Whether `back`, made right after `tick`, puts this record back just as it is now, and this person is
 * sure to be allowed it. What can't be told from the record alone counts as no.
 */
export const isReversible = (
  asked: Asked,
  kind: CKind,
  row: RawRow,
  tick: AvalonEngineDoable,
  back: ReadonlyArray<string>,
): boolean => {
  const { c, who, rights } = asked;
  const { stage } = row;
  if (stage === null || tick.to === undefined || leavesMore(c, kind, tick.to)) return false;
  const isBlank = (name: string) => {
    const held = row.cells[name];
    return held === null || (Array.isArray(held) && held.length === 0);
  };
  const path = [tick.id, ...back];
  const { repeat } = kind;
  const mayHold = (name: string) =>
    !isBlank(name) || path.some((move) => writtenBy(kind, move).sets.includes(name));
  // One that repeats, or does once a move fills that in, adds the next, which stays after Undo.
  if (repeat?.every !== undefined && mayHold(repeat.every) && mayHold(repeat.on)) return false;

  const isFilledAt = (move: string) =>
    Object.values(kind.fields).some(
      ({ name, d }) => d.type === "serial" && d.at === move && (row.cells[name] ?? null) === null,
    );
  if (path.some(isFilledAt)) return false;
  // Whatever is written on the way has to end as blank as it began.
  const last = new Map<string, "set" | "cleared">();
  for (const move of path) {
    const { sets, clears } = writtenBy(kind, move);
    for (const name of sets) last.set(name, "set");
    for (const name of clears) last.set(name, "cleared");
  }
  const written = [...last.keys()];
  const follows = Object.values(kind.fields).some(
    ({ start }) =>
      start !== undefined &&
      start.op === "days_in" &&
      inside(start).some((one) => one.op === "field" && last.has(one.name)),
  );
  if (
    follows ||
    written.some((name) => !isBlank(name) || last.get(name) !== "cleared") ||
    whoSet(kind, written).length > 0 ||
    takenAgain(kind, written).length > 0
  )
    return false;

  // Money is kept beside its currency, and nothing here weighs it.
  const f: Record<string, Rec["f"][string]> = Object.fromEntries(
    Object.entries(row.cells).filter(
      ([, held]) => typeof held !== "object" || held === null || Array.isArray(held),
    ),
  );
  const write = (move: string) => {
    const { sets, clears } = writtenBy(kind, move);
    for (const name of sets) delete f[name];
    for (const name of clears) f[name] = null;
  };
  write(tick.id);
  let at = tick.to;
  let through = row.through ?? [];
  for (const [step, by] of back.entries()) {
    const move = kind.d.moves?.[by];
    if (move === undefined) return false;
    const to = move.to === "previous" ? stage : move.to;
    // A role may open it only until it is finished, so then it couldn't be put back.
    const now = { stage: at, f };
    const stays = grantsOf(c, who, kind.name).flatMap(({ at: place, see }) => {
      const isTouched =
        see !== undefined &&
        (isTimed(c, see) ||
          allReads(c, see, kind.name).some(
            (read) =>
              read.kind === kind.name && (read.name === "stage" || written.includes(read.name)),
          ));
      return !isTouched || settled(asked, kind, see, now) === true ? [place] : [];
    });
    through = through.filter((place) => stays.includes(place));
    if (!rights.mayWith({ ...row, stage: at, through }, by)) return false;
    if (row.closed?.some((closing) => !kind.closings[closing]?.still.has(by))) return false;
    // `only_if` is asked at the stage it goes to, before the move itself fills in or empties a thing.
    const then = { stage: to, f };
    if ((kind.only[by] ?? []).some(({ node }) => settled(asked, kind, node, then) !== true))
      return false;
    const lacks = Object.values(kind.fields).some(
      ({ name, d }) => (d.need || d.need_at?.includes(to)) && isBlank(name),
    );
    if (lacks) return false;
    write(by);
    at = to;
    if (step === back.length - 1 && at !== stage) return false;
  }
  // Its rules held of it as it is, or it was let be. Only a sure answer, or one no clock moves, will do.
  return kind.rules.every(({ node }) => {
    const holds = settled(asked, kind, node, { stage, f });
    return holds ?? !isTimed(c, node);
  });
};
