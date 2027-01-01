import * as Effect from "effect/Effect";

import type { C, CKind } from "../lang.ts";
import { isStopped } from "../settled.ts";
import type { RawRow } from "../types.ts";
import type { Room } from "./lists.ts";
import { finishes, stageOnly } from "./shapes.ts";

/**
 * The move that opens a finished record of this kind again, however it ended. It goes back: one that
 * goes on, such as refunding a paid order, does something new. One from a single way of ending among
 * several, such as undoing a void, puts a mistake right instead; and where being finished comes of an
 * amount or a day, no move alone takes it back.
 */
export const reopenerOf = (c: C, kind: CKind): string | undefined => {
  if (kind.done === undefined || !stageOnly(c, kind, kind.done)) return undefined;
  const ended = kind.stages.filter((stage) => finishes(c, kind, stage));
  const before = (to: string) =>
    to === "previous" ||
    ended.every((stage) => kind.stages.indexOf(to) < kind.stages.indexOf(stage));
  return Object.entries(kind.d.moves ?? {}).find(
    ([, { from, to }]) =>
      ended.length > 0 && before(to) && ended.every((stage) => from.includes(stage)),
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
