import type { KinAccessEnded, KinOrgId } from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { SupervisorConnectionState } from "../connection/index.ts";
import { kinAccessEnded } from "./kinJoin.ts";

export const kinEndedView = <A>(emptyRows: A) => ({
  access: "ended" as const,
  value: emptyRows,
  live: false,
  savedAt: null,
});

const ended = { _tag: "ended" } as const;

/** A host may end access by frame or by rejecting the connection's credentials. */
export function kinAccessEndSignals(
  state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>,
  orgId: KinOrgId | undefined,
  frames: Stream.Stream<KinAccessEnded>,
) {
  return Stream.merge(
    SubscriptionRef.changes(state).pipe(Stream.filter(kinAccessEnded), Stream.as(ended)),
    frames.pipe(
      Stream.filter((frame) => orgId === undefined || frame.orgId === orgId),
      Stream.as(ended),
    ),
  ).pipe(Stream.take(1));
}
