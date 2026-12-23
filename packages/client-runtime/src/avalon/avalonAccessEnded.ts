import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { SupervisorConnectionState } from "../connection/index.ts";
import { avalonAccessEnded } from "./avalonJoin.ts";

export const avalonEndedView = <A>(emptyRows: A) => ({
  access: "ended" as const,
  value: emptyRows,
  live: false,
  savedAt: null,
});

const ended = { _tag: "ended" } as const;

export function avalonAccessEndSignals(
  state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>,
) {
  return SubscriptionRef.changes(state).pipe(
    Stream.filter(avalonAccessEnded),
    Stream.as(ended),
    Stream.take(1),
  );
}
