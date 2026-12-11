import { useAtomValue } from "@effect/atom-react";
import type { KinScreenTarget } from "@t3tools/client-runtime/kin/kinScreenReads";
import { makeKinStopHooks } from "@t3tools/client-runtime/kin/react/kinStopHooks";
import type { KinOrgState } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { kinClient } from "./kinClient";
import { kinHookApp } from "./kinHookApp";
import type { KinPauseNow } from "./kinPausedPresence";

export const { useKinStop, useKinStopLine, useKinPausedAgents } = makeKinStopHooks(kinHookApp);

const noState = Atom.make(AsyncResult.initial<KinOrgState, unknown>());

/** What is stopped in this company now, for the working lines; null until read or with no target. */
export function useKinPauseNow(target: KinScreenTarget | null): KinPauseNow | null {
  const atom: Atom.Atom<AsyncResult.AsyncResult<KinOrgState, unknown>> =
    target === null
      ? noState
      : kinClient.orgState({ environmentId: target.environmentId, input: { orgId: target.orgId } });
  const state = Option.getOrNull(AsyncResult.value(useAtomValue(atom)));
  const paused = useKinPausedAgents(target);
  if (state === null && paused === null) return null;
  return {
    orgPaused: state?.paused === true,
    stillRunning: state?.paused === true ? (state.stillRunning?.agents ?? []) : [],
    pausedAgents: paused?.agents ?? new Set(),
  };
}
