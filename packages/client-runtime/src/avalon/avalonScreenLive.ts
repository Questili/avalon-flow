import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonAccessMeResult } from "@t3tools/contracts/avalonPeople";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { ConnectionTransientError } from "../connection/model.ts";
import type * as EnvironmentRegistry from "../connection/registry.ts";
import { EnvironmentRpcUnavailableError, isLostTransportCause } from "../rpc/client.ts";
import { avalonTeamAccessAtom } from "./avalonAccess.ts";
import { environmentConnectionAtom } from "../state/runtime.ts";
import { avalonViewerReachKey } from "./avalonJoin.ts";
import type { AvalonScreenTarget } from "./avalonScreenReads.ts";
import { avalonSessionEnds } from "./avalonSessionEnd.ts";
import { isAvalonRetryable } from "./avalonStreams.ts";

const isUnreachable = Schema.is(
  Schema.Union([ConnectionTransientError, EnvironmentRpcUnavailableError]),
);

/** A drop, or Avalon still starting, says nothing of who the viewer is. Any refusal does. */
const saysNothing = (cause: Cause.Cause<unknown>) =>
  isLostTransportCause(cause) ||
  cause.reasons.every(
    (reason) =>
      Cause.isFailReason(reason) &&
      (isAvalonRetryable(reason.error) || isUnreachable(reason.error)),
  );

function avalonLiveViewer(
  target: AvalonScreenTarget,
  me: AvalonAccessMeResult,
  sessionId = avalonSessionEnds.namespaceOf(target.environmentId).sessionId,
  registration = 0,
) {
  return JSON.stringify([
    target.environmentId,
    target.orgId,
    sessionId,
    registration,
    me.personId,
    avalonViewerReachKey(me),
    me.places?.docs,
    me.refused,
    me.shell?.sections
      .map(({ id, on }) => [id, on] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

/** One viewer for the live page and all directory readers, including non-React consumers. */
export function makeAvalonLiveViewer<R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) {
  // The connection's supervisor survives reconnects but not re-pairing. Its identity must
  // outlive mounted atoms, or a remount can reuse an old registration's first generation.
  const ids = new WeakMap<object, number>();
  let next = 0;
  const registration = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const connection = AsyncResult.getOrElse(
        get(environmentConnectionAtom(runtime, environmentId)),
        () => null,
      );
      if (!connection) return Option.getOrElse(get.self<number>(), () => 0);
      const supervisor = connection[2];
      const id = ids.get(supervisor);
      if (id !== undefined) return id;
      ids.set(supervisor, ++next);
      return next;
    }),
  );
  const session = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const current = () => avalonSessionEnds.namespaceOf(environmentId).sessionId;
      get.addFinalizer(
        avalonSessionEnds.onEnd((end) => {
          if (end.orgId === environmentId) get.setSelf(current());
        }),
      );
      return current();
    }),
  );
  const viewers = Atom.family((key: string) => {
    const [environmentId, orgId] = JSON.parse(key) as [EnvironmentId, AvalonOrgId];
    const access = avalonTeamAccessAtom(runtime, environmentId, orgId);
    const unanswered = Atom.map(access, (result): AsyncResult.AsyncResult<never, unknown> =>
      AsyncResult.isFailure(result) ? AsyncResult.failure(result.cause) : AsyncResult.initial(),
    );
    return Atom.make((get) => {
      const result = get(access);
      const me =
        AsyncResult.isFailure(result) && !saysNothing(result.cause)
          ? null
          : Option.getOrNull(AsyncResult.value(result));
      if (me === null) return { viewer: null, atom: unanswered };
      const viewer = avalonLiveViewer(
        { environmentId, orgId },
        me,
        get(session(environmentId)),
        get(registration(environmentId)),
      );
      return { viewer, me };
    });
  });
  return (target: AvalonScreenTarget) =>
    viewers(JSON.stringify([target.environmentId, target.orgId]));
}
