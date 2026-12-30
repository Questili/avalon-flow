import type { AvalonEngineTriggerWhen } from "@t3tools/contracts/avalonEngineTriggers";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { lastWith } from "../history/earlier.ts";
import type { C } from "../lang.ts";
import { figureLabel, labelOf } from "../service/words.ts";
import type { SpaceStore } from "../types.ts";
import { figureKeyOf, kindHasLateWait, kindManyWord, stageWord } from "./evaluate.ts";
import { decodeWhen } from "./schema.ts";

type When = AvalonEngineTriggerWhen;
export const isPersonField = (c: C, kind: string, field: string) => {
  const type = c.kinds[kind]?.fields[field]?.ty.t;
  return type === "person" || type === "people";
};
/** Whether there is what a trigger of this Space watches. */
const isThere = (c: C, space: string, when: When): boolean => {
  if (when._tag === "figure") {
    const key = figureKeyOf(space, when.figure);
    const type = c.figures[key]?.node.ty.t;
    return key.startsWith(`${space}__`) && (type === "num" || type === "money");
  }
  const kind = c.kinds[when.kind];
  if (kind?.space !== space) return false;
  if (when._tag === "stage") return kind.stages.includes(when.stage);
  if (when._tag === "given") return isPersonField(c, when.kind, when.field);
  return when._tag !== "late" || kindHasLateWait(c, when.kind, when.wait);
};
const nameOf = (when: When) => {
  switch (when._tag) {
    case "figure":
      return when.figure.split(".").at(-1)!;
    case "stage":
      return when.stage;
    case "given":
      return when.field;
    default:
      return when.kind;
  }
};
/** What was taken out of the Space, as people read it while it was there. */
const thing = (then: C, now: C, space: string, when: When): string => {
  if (when._tag === "figure")
    return `the total “${figureLabel(then, figureKeyOf(space, when.figure))}”`;
  if (now.kinds[when.kind]?.space !== space) return `“${kindManyWord(then, when.kind)}”`;
  if (when._tag === "stage") return `the stage “${stageWord(then, when.kind, when.stage)}”`;
  if (when._tag === "given")
    return `“${labelOf(when.field, then.kinds[when.kind]?.fields[when.field]?.d)}”`;
  return `a due day for “${kindManyWord(then, when.kind)}”`;
};

/** Why a trigger can't go on, to whoever switched it on. Undefined while what it watches is there. */
export const lostSays = Effect.fn("SpaceTriggers.lostSays")(function* (
  store: SpaceStore,
  orgId: string,
  { space, name }: { readonly space: string; readonly name: string },
  when: When,
) {
  const { c } = yield* store.company(orgId);
  if (isThere(c, space, when)) return undefined;
  const then = yield* lastWith({
    orgId,
    store,
    spaces: [space],
    word: nameOf(when),
    what: [
      when._tag,
      "kind" in when ? when.kind : "",
      when._tag === "late" ? (when.wait ?? "") : "",
      nameOf(when),
    ].join("."),
    has: (one) => isThere(one, space, when),
  });
  return `${name} no longer has ${thing(then ?? c, c, space, when)}, which this watches.`;
});

export type Watch = { readonly space: string; readonly name: string; readonly when: When };
/** What owners have switched on themselves. What a definition brings comes and goes with it. */
export const watchesOf = Effect.fn("SpaceTriggers.watchesOf")(function* (orgId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ space: string; name: string; json: string }>`SELECT space, name,
      when_json AS json FROM avalon_engine_triggers
    WHERE org_id = ${orgId} AND part IS NULL AND state = 'active' ORDER BY created_at, trigger_id`;
  return (yield* Effect.forEach(rows, ({ space, name, json }) =>
    decodeWhen(json).pipe(
      Effect.map((when): ReadonlyArray<Watch> => [{ space, name, when }]),
      Effect.orElseSucceed((): ReadonlyArray<Watch> => []),
    ),
  )).flat();
});
/** The names of those that watch something now and won't once this is live. */
export const stoppedBy = (before: C, after: C, watches: ReadonlyArray<Watch>) =>
  watches.flatMap(({ space, name, when }) =>
    isThere(before, space, when) && !isThere(after, space, when) ? [name] : [],
  );
