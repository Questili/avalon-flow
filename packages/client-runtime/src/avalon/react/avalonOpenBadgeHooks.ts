import { useAtomValue } from "@effect/atom-react";
import type { AvalonOpenRead } from "@t3tools/contracts/avalonOpen";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { avalonOpenSpaceWaitsSummary, type AvalonOpenSpaceWaitsSummary } from "../engine/waits.ts";
import { avalonInboxScreenWithOpen } from "../avalonOpenCounts.ts";
import type { AvalonScreenTarget } from "../avalonScreenReads.ts";
import type { AvalonInboxScreenState } from "../avalonScreenState.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

const noStreamedAtom: Atom.Atom<boolean | null> = Atom.make(false);
const noOpenAtom: Atom.Atom<AsyncResult.AsyncResult<AvalonOpenRead, unknown>> = Atom.make(
  AsyncResult.initial(),
);
/** Supported open-list state for Home: keeps the atom result and pending status until a value arrives. */
export function avalonOpenState(
  supported: boolean,
  result: AsyncResult.AsyncResult<AvalonOpenRead, unknown>,
) {
  if (!supported)
    return {
      value: undefined,
      result: undefined,
      pending: null as "loading" | "failed" | null,
      failed: false,
    };
  const value = Option.getOrNull(AsyncResult.value(result));
  const pending =
    value !== null ? null : result._tag === "Failure" && !result.waiting ? "failed" : "loading";
  // Stays while it is tried again, so no screen looks whole for a moment.
  const failed = value === null && result._tag === "Failure";
  return { value, result, pending, failed } as const;
}

/** What waits on the viewer, for the badges and Home. */
export function makeAvalonOpenBadgeHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { avalonClient } = app;

  /**
   * What is open for the viewer, the one list every badge and Home reads: one
   * subscription per person and org, shared. Undefined when unsupported; `pending` until read.
   */
  function useAvalonOpenState(target: AvalonScreenTarget | null) {
    const environmentId = target?.environmentId ?? null;
    const input = { orgId: target?.orgId ?? ("" as AvalonScreenTarget["orgId"]) };
    const servesAtom =
      environmentId === null ? noStreamedAtom : avalonClient.openStreamed({ environmentId, input });
    const streamed = useAtomValue(servesAtom);
    const liveAtom =
      environmentId !== null && streamed === true
        ? avalonClient.openLive({ environmentId, input })
        : noOpenAtom;
    return avalonOpenState(target !== null && streamed !== false, useAtomValue(liveAtom));
  }

  function useAvalonOpen(target: AvalonScreenTarget | null): AvalonOpenRead | null | undefined {
    return useAvalonOpenState(target).value;
  }

  function useAvalonInboxShown(
    state: AvalonInboxScreenState,
    target: AvalonScreenTarget | null,
  ): AvalonInboxScreenState {
    return avalonInboxScreenWithOpen(state, target?.orgId ?? null, useAvalonOpen(target));
  }

  /** With `failed`, none of these were read, so a count with them left out is too low. */
  function useAvalonOpenSpaceWaits(
    target: AvalonScreenTarget | null,
  ): AvalonOpenSpaceWaitsSummary & { readonly failed: boolean } {
    const { value, failed } = useAvalonOpenState(target);
    return { ...avalonOpenSpaceWaitsSummary(value), failed };
  }

  return { useAvalonOpen, useAvalonOpenState, useAvalonInboxShown, useAvalonOpenSpaceWaits };
}
