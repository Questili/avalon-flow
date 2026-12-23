import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { kindOfId, PLAIN } from "../engine.ts";
import type { CKind } from "../lang.ts";
import { anyOf } from "../service/pickNone.ts";
import { rightsOf } from "../service/rights.ts";
import type { SpaceAsker } from "../service/SpaceEngine.ts";
import { stageLabels } from "../service/shapes.ts";
import { kindWords, partLabel, readable } from "../service/words.ts";
import type { Viewer } from "../store/viewer.ts";
import type { Outcome, RawRow } from "../types.ts";

const NAMED = 3;
const listed = (names: ReadonlyArray<string>) =>
  names.length === 1 ? names[0]! : `${names.slice(0, -1).join(", ")} and ${names.at(-1)!}`;
const wordOf = (kind: CKind) => kindWords(kind.name, kind.d as never).one;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Whoever may do one of these to this very record. Ask it only about a record the asker can open. */
export const whoMay = Effect.fn("SpaceHistory.whoMay")(function* (
  one: SpaceAsker,
  c: Viewer["c"],
  id: string,
  acts: ReadonlyArray<string>,
) {
  const kind = kindOfId(id);
  const held = yield* one.store.holding(one.org);
  const able: Array<{ readonly name: string; readonly owner: boolean }> = [];
  for (const person of yield* one.staff ?? Effect.succeed([])) {
    if (person.id === one.who.id) continue;
    const who = { id: person.id, owner: person.owner, roles: held.get(person.id) ?? [] };
    const rights = rightsOf(c, who);
    const theirs = acts.filter(
      (act) =>
        rights.may(kind, act) &&
        (c.kinds[kind]!.d.moves?.[act]?.asks ?? []).every((asked) =>
          rights.fills(kind, act, asked),
        ),
    );
    if (theirs.length === 0) continue;
    const row = person.owner ? undefined : yield* one.store.record(one.org, who, id);
    if (person.owner || (row !== undefined && theirs.some((act) => rights.mayWith(row, act))))
      able.push(person);
  }
  return anyOf(
    able.toSorted((a, b) => Number(a.owner) - Number(b.owner)).map((person) => person.name),
  );
});

/**
 * Why the engine wouldn't take a change back: what stands in the way by its name, and who can clear
 * it. What rests on something this person can't open is said without a word about it.
 */
export const whyNot = Effect.fn("SpaceHistory.whyNot")(function* (
  one: SpaceAsker,
  viewer: Pick<Viewer, "c" | "titles">,
  about: RawRow,
  /** What the Undo tried to do to the record, as rights name it. */
  acts: ReadonlyArray<string>,
  outcome: Exclude<Outcome, { readonly ok: true }>,
): Effect.fn.Return<string, SqlError> {
  const { c } = viewer;
  if ("ask" in outcome) return "A similar record already exists.";
  const fix = (outcome.fix ?? []).filter((id) => id !== about.id);
  const titles = yield* viewer.titles(fix);
  const nameOf = (id: string) => {
    const word = wordOf(c.kinds[kindOfId(id)]!).toLowerCase();
    const title = titles.get(id);
    return title === undefined || title.toLowerCase() === word ? word : `${word} “${title}”`;
  };
  switch (outcome.rule) {
    case "locked": {
      const id = fix[0] ?? about.id;
      const row = fix[0] === undefined ? about : yield* one.store.record(one.org, one.who, id);
      const kind = c.kinds[kindOfId(id)]!;
      const stages = kind.d.stages ?? {};
      const stage = row?.stage ?? null;
      if (row === undefined || stage === null || stages[stage]?.locks !== true)
        return "What this belongs to is closed to changes. Ask an owner.";
      const label = (name: string) =>
        stageLabels(kind).find((each) => each.id === name)?.label ?? readable(name);
      const said = `${fix[0] === undefined ? "This" : capital(nameOf(id))} is ${label(stage)}, so nothing in it can change.`;
      const ways = Object.entries(kind.d.moves ?? {}).filter(
        ([, move]) =>
          move.from.includes(stage) && stages[move.to] !== undefined && !stages[move.to]!.locks,
      );
      const rights = rightsOf(c, one.who);
      const mine = ways.find(([move]) => rights.mayWith(row, move));
      if (mine !== undefined) return `${said} Move it to ${label(mine[1].to)} first.`;
      const [way] = ways;
      if (way === undefined) return `${said} There is no way back from there.`;
      const able = yield* whoMay(one, c, id, [way[0]]);
      return `${said} ${able} can move it to ${label(way[1].to)}.`;
    }
    case "linked": {
      if (fix.length === 0) return outcome.no;
      const names = fix.slice(0, NAMED).map(nameOf);
      const all = fix.length > NAMED ? [...names, "others"] : names;
      return `${capital(listed(all))} ${all.length === 1 ? "links" : "link"} to this. Change ${all.length === 1 ? "that" : "those"} first.`;
    }
    case "hidden":
      return outcome.no === PLAIN ? `${PLAIN} An owner can see why.` : outcome.no;
    case "role":
      return `You don't have permission to undo this. ${yield* whoMay(one, c, about.id, acts)} can.`;
    case "needs":
      return outcome.field === undefined
        ? outcome.no
        : `Fill in ${partLabel(c.kinds[about.kind]!, outcome.field)} first.`;
    default:
      return fix.length === 0
        ? outcome.no
        : `${outcome.no} Look at ${listed(fix.length > NAMED ? [...fix.slice(0, NAMED).map(nameOf), "others"] : fix.map(nameOf))}.`;
  }
});
