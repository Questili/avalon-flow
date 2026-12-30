import { useAtomValue } from "@effect/atom-react";
import type { AvalonScreenTarget } from "@t3tools/client-runtime/avalon/avalonScreenReads";
import { makeAvalonStopHooks } from "@t3tools/client-runtime/avalon/react/avalonStopHooks";
import type { AvalonOrgState } from "@t3tools/contracts/avalonLead";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { avalonClient } from "./avalonClient";
import { avalonHookApp } from "./avalonHookApp";
import type { AvalonPauseNow } from "./avalonPausedPresence";

export const { useAvalonStop, useAvalonStopLine, useAvalonPausedAgents } =
  makeAvalonStopHooks(avalonHookApp);

const noState = Atom.make(AsyncResult.initial<AvalonOrgState, unknown>());

/** What is stopped in this company now, for the working lines; null until read or with no target. */
export function useAvalonPauseNow(target: AvalonScreenTarget | null): AvalonPauseNow | null {
  const atom: Atom.Atom<AsyncResult.AsyncResult<AvalonOrgState, unknown>> =
    target === null
      ? noState
      : avalonClient.orgState({
          environmentId: target.environmentId,
          input: { orgId: target.orgId },
        });
  const state = Option.getOrNull(AsyncResult.value(useAtomValue(atom)));
  const paused = useAvalonPausedAgents(target);
  if (state === null && paused === null) return null;
  return {
    orgPaused: state?.paused === true,
    stillRunning: state?.paused === true ? (state.stillRunning?.agents ?? []) : [],
    pausedAgents: paused?.agents ?? new Set(),
  };
}
