import type { EnvironmentId, AvalonAccessMeResult, AvalonOrgId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import { avalonTeamAccessAtom } from "./avalonAccess.ts";
import { environmentConnectionAtom } from "../state/runtime.ts";
import { avalonViewerReachKey } from "./avalonJoin.ts";
import type { AvalonScreenTarget } from "./avalonScreenReads.ts";
import { avalonSessionEnds } from "./avalonSessionEnd.ts";

export function avalonLiveViewer(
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
      if (!AsyncResult.isSuccess(result)) return { viewer: null, atom: unanswered };
      const viewer = avalonLiveViewer(
        { environmentId, orgId },
        result.value,
        get(session(environmentId)),
        get(registration(environmentId)),
      );
      return { viewer, me: result.value };
    });
  });
  return (target: AvalonScreenTarget) =>
    viewers(JSON.stringify([target.environmentId, target.orgId]));
}
