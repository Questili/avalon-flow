import * as Effect from "effect/Effect";

import type { C, CKind } from "../lang.ts";
import { isStopped } from "../settled.ts";
import type { RawRow } from "../types.ts";
import type { Room } from "./lists.ts";
import { finishes, stageOnly } from "./shapes.ts";

/**
 * The move that opens a finished record again, however it ended: back to the step before or to the
 * kind's first. To any other step, or filling in or making something, it may do something new, such
 * as refund a paid order; from one way of ending among several, it only puts a mistake right.
 */
export const reopenerOf = (c: C, kind: CKind): string | undefined => {
  if (kind.done === undefined || !stageOnly(c, kind, kind.done)) return undefined;
  const ended = kind.stages.filter((stage) => finishes(c, kind, stage));
  return Object.entries(kind.d.moves ?? {}).find(
    ([, { from, to, sets, makes }]) =>
      ended.length > 0 &&
      (to === "previous" || to === kind.stages[0]) &&
      sets === undefined &&
      makes === undefined &&
      ended.every((stage) => from.includes(stage)),
  )?.[0];
};

/** That move for this record, when it would go through now: a button in sight mustn't only refuse. */
export const reopens = Effect.fn("SpacePages.reopens")(function* (room: Room, about: RawRow) {
  const kind = room.c.kinds[about.kind]!;
  if (about.stage === null || !finishes(room.c, kind, about.stage)) return undefined;
  const move = reopenerOf(room.c, kind);
  if (move === undefined || !room.rights.may(about.kind, move)) return undefined;
  const tried = yield* room.store
    .act(room.org, room.who, {
      requestId: `reopens:${about.id}`,
      via: "page",
      commands: [{ do: "move", id: about.id, by: move }],
      dry: true,
    })
    .pipe(Effect.catchIf(isStopped, () => Effect.undefined));
  if (tried === undefined || !("ok" in tried)) return undefined;
  const then = tried.would?.find((row) => row.id === about.id)?.stage ?? null;
  return then !== null && !finishes(room.c, kind, then) ? move : undefined;
});
