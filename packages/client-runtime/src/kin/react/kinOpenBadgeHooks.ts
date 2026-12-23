import { useAtomValue } from "@effect/atom-react";
import type { KinOpenRead } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { kinOpenSpaceWaitsSummary, type KinOpenSpaceWaitsSummary } from "../engine/waits.ts";
import { kinInboxScreenWithOpen } from "../kinOpenCounts.ts";
import type { KinScreenTarget } from "../kinScreenReads.ts";
import type { KinInboxScreenState } from "../kinScreenState.ts";
import type { KinHookApp } from "./kinHookApp.ts";

const noStreamedAtom: Atom.Atom<boolean | null> = Atom.make(false);
const noOpenAtom: Atom.Atom<AsyncResult.AsyncResult<KinOpenRead, unknown>> = Atom.make(
  AsyncResult.initial(),
);
/** What waits on the viewer, for the badges and Waiting on you. */
export function makeKinOpenBadgeHooks<R, ER>(app: KinHookApp<R, ER>) {
  const { kinClient } = app;

  /**
   * What is open for the viewer, the one list every badge and Waiting on you reads: one
   * subscription per person and org, shared. Null until read.
   */
  function useKinOpen(target: KinScreenTarget | null): KinOpenRead | null | undefined {
    const environmentId = target?.environmentId ?? null;
    const input = { orgId: target?.orgId ?? ("" as KinScreenTarget["orgId"]) };
    const servesAtom =
      environmentId === null ? noStreamedAtom : kinClient.openStreamed({ environmentId, input });
    const streamed = useAtomValue(servesAtom);
    const liveAtom =
      environmentId !== null && streamed === true
        ? kinClient.openLive({ environmentId, input })
        : noOpenAtom;
    const live = useAtomValue(liveAtom);
    if (target === null || streamed === false) return undefined;
    return Option.getOrNull(AsyncResult.value(live));
  }

  function useKinInboxShown(
    state: KinInboxScreenState,
    target: KinScreenTarget | null,
  ): KinInboxScreenState {
    return kinInboxScreenWithOpen(state, target?.orgId ?? null, useKinOpen(target));
  }

  function useKinOpenSpaceWaits(target: KinScreenTarget | null): KinOpenSpaceWaitsSummary {
    return kinOpenSpaceWaitsSummary(useKinOpen(target));
  }

  return { useKinOpen, useKinInboxShown, useKinOpenSpaceWaits };
}
