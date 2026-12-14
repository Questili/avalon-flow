import type { EnvironmentId, KinAccessMeResult } from "@t3tools/contracts";
import * as Option from "effect/Option";
import type * as Stream from "effect/Stream";
import { AsyncResult, Atom } from "effect/reactivity";

import type * as EnvironmentRegistry from "../connection/registry.ts";
import type * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { createEnvironmentSubscriptionAtomFamily } from "../state/runtime.ts";
import { kinViewerReachKey } from "./kinJoin.ts";
import type { KinScreenTarget } from "./kinScreenReads.ts";
import { kinSessionEnds } from "./kinSessionEnd.ts";

export interface KinLiveScope {
  readonly viewer: string;
  readonly active: boolean;
}

export function kinLiveViewer(
  target: KinScreenTarget,
  me: KinAccessMeResult,
  sessionId = kinSessionEnds.namespaceOf(target.environmentId).sessionId,
) {
  return JSON.stringify([
    target.environmentId,
    target.orgId,
    sessionId,
    me.personId,
    kinViewerReachKey(me),
    me.places?.docs,
    me.refused,
    me.shell?.rev,
  ]);
}

/** The viewer belongs to the subscription key, not the wire request or a label applied after reading. */
export function makeKinScreenLive<R, ER, Input, A, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
  label: string,
  subscribe: (input: Input) => Stream.Stream<A, E, EnvironmentSupervisor.EnvironmentSupervisor>,
) {
  const stream = createEnvironmentSubscriptionAtomFamily(runtime, {
    label,
    sensitiveInput: true,
    idleTtlMs: 0,
    subscribe: ({ request }: { viewer: string; request: Input }) => subscribe(request),
  });
  type Result = Atom.Type<ReturnType<typeof stream>>;
  // Only data survives a last unmount, never an RPC or its registration observer.
  const cache = Atom.family((_source: ReturnType<typeof stream>) =>
    Atom.make<Result>(AsyncResult.initial()).pipe(Atom.setIdleTTL(5 * 60_000)),
  );
  const live = Atom.family((source: ReturnType<typeof stream>) => {
    const saved = cache(source);
    return Atom.transform(
      source,
      (get) => {
        get.mount(saved);
        const result = get(source);
        // A mounted stream going back to Initial lost its registration, not just its last reader.
        if (AsyncResult.isInitial(result) && Option.isNone(get.self())) return get.once(saved);
        get.set(saved, AsyncResult.isSuccess(result) ? result : AsyncResult.initial());
        return result;
      },
      { initialValueTarget: source },
    ).pipe(Atom.setIdleTTL(0));
  });
  return (
    target: { readonly environmentId: EnvironmentId; readonly input: Input },
    { viewer, active }: KinLiveScope,
  ) => {
    const source = stream({
      environmentId: target.environmentId,
      input: { viewer, request: target.input },
    });
    return active ? live(source) : cache(source);
  };
}
