import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineSyncWhy } from "@t3tools/contracts/avalonEngineSync";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { timeIn } from "../../work/money.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { type Stand, standing, standOf, type Sync, syncsOf } from "./rows.ts";

/** The reasons somebody can do something about, as an agent is told them. */
const WHY: Partial<Record<AvalonEngineSyncWhy, string>> = {
  disconnected: "it is no longer connected",
  connection_paused: "its connection is paused",
  signed_out: "it needs a new sign-in",
  key_refused: "it refused its key",
  tool_changed: "an owner has to allow its list again",
  not_allowed: "an owner has to allow its list",
  unreachable: "it can't be reached",
  partial: "it gave only part of its list, so what is gone there may still be here",
  space_changed: "the Space changed, so an owner has to set it up again",
};

/** One line. Said as it is in the answer, so old records are never passed off as today's. */
const lineFrom = (
  name: string,
  sync: Pick<Sync, "label" | "why">,
  {
    state,
    at,
    left,
  }: { readonly state: Stand; readonly at?: string | undefined; readonly left: number },
) => {
  const from = `${name}: from ${sync.label}`;
  const more = left === 0 ? "" : ` ${left} of them couldn't be kept as they are there.`;
  if (state === "current") return `${from}, as of ${at}.${more}`;
  // Disconnected, they are people's own records, as new as whoever keeps them makes them.
  if (state === "ended")
    return `${from}${at === undefined ? "" : ` until ${at}`}; people keep them here now.`;
  const why = state === "paused" ? "reading it is paused" : WHY[sync.why as AvalonEngineSyncWhy];
  return `${from}, NOT current${why === undefined ? "" : ` (${why})`}. ${
    at === undefined
      ? "It was never read whole: say some may be missing."
      : `Last read ${at}: say how old this is.`
  }${more}`;
};

/** Where these kinds come from and as of when, for an agent. Nothing for kinds people keep themselves. */
export const saysFrom = Effect.fn("SpaceSync.saysFrom")(function* (
  orgId: AvalonOrgId,
  kinds: ReadonlySet<string>,
  about: {
    /** Said instead of each kind, for a figure worked out from ones they may not open. */
    readonly name?: string | undefined;
    /** How many couldn't be kept is for who may open them all. */
    readonly owner: boolean;
  },
) {
  const syncs = yield* syncsOf(orgId, kinds);
  if (syncs.length === 0) return [];
  const now = yield* Clock.currentTimeMillis;
  const zone = yield* ownerZone(orgId);
  return yield* Effect.forEach(syncs, (sync) =>
    Effect.map(standing(sync), ({ leftCount }) => {
      const { state, readAt } = standOf(sync, now);
      const at =
        readAt === undefined ? undefined : timeIn(readAt, zone).slice(0, 16).replace("T", " ");
      return lineFrom(about.name ?? sync.kind, sync, {
        state,
        at,
        left: about.owner ? leftCount : 0,
      });
    }),
  );
});
