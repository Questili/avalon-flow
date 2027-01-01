import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type * as Atom from "effect/reactivity/Atom";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useLayoutEffect, useRef, useState } from "react";

import * as EnvironmentRegistry from "../../connection/registry.ts";
import type { SupervisorConnectionState } from "../../connection/model.ts";
import { createRuntimeCommand } from "../../state/runtime.ts";
import { avalonReconnectStep, type AvalonReconnectStatus } from "../avalonScreenState.ts";
import type { AvalonHookApp } from "./avalonHookApp.ts";

// Past this the supervisor is still backing off, so the button stops claiming an attempt.
const RECONNECT_WAIT = Duration.seconds(20);

/**
 * Retries the host's connection now through the registry, then follows its state until the
 * attempt connects or fails. The retry runs on the first state, so the subscription sees it.
 */
export const createAvalonReconnect = <R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) =>
  createRuntimeCommand(runtime, {
    label: "avalon:reconnect",
    concurrency: { mode: "singleFlight", key: (environmentId: EnvironmentId) => environmentId },
    execute: (environmentId: EnvironmentId) =>
      EnvironmentRegistry.EnvironmentRegistry.pipe(
        Effect.flatMap((registry) =>
          registry.stateChanges(environmentId).pipe(
            Stream.zipWithIndex,
            Stream.tap(([, index]) =>
              index === 0 ? registry.retryNow(environmentId) : Effect.void,
            ),
            Stream.mapAccum(
              (): { attempted: boolean; before: SupervisorConnectionState | null } => ({
                attempted: false,
                before: null,
              }),
              (acc, [state]) => {
                const before = acc.before ?? state;
                const step = avalonReconnectStep(acc.attempted, state, before);
                return [{ attempted: step.attempted, before }, [step.outcome]] as const;
              },
            ),
            Stream.filter((outcome) => outcome !== "pending"),
            Stream.runHead,
          ),
        ),
        Effect.timeoutOption(RECONNECT_WAIT),
        Effect.map((outcome) => Option.flatten(outcome).pipe(Option.getOrElse(() => "failed"))),
        Effect.orElseSucceed(() => "failed" as const),
      ),
  });

export function makeAvalonReconnectHooks(
  app: Pick<AvalonHookApp<never, unknown>, "useAtomCommand"> & {
    readonly reconnect: ReturnType<typeof createAvalonReconnect>;
    /** A success removes the notice, so only the app can still say it. */
    readonly onReconnected?: () => void;
  },
) {
  /** The Offline notice's Reconnect action: pending while it tries, then gone or failed. */
  function useAvalonReconnect(environmentId: EnvironmentId | null): {
    readonly status: AvalonReconnectStatus;
    readonly reconnect: (() => void) | null;
  } {
    const run = app.useAtomCommand(app.reconnect, { reportFailure: false });
    const [state, setState] = useState<{
      readonly environmentId: EnvironmentId | null;
      readonly status: AvalonReconnectStatus;
    }>({ environmentId, status: "idle" });
    if (state.environmentId !== environmentId) {
      setState({ environmentId, status: "idle" });
    }
    const active = useRef<{ environmentId: EnvironmentId | null; generation: number }>({
      environmentId,
      generation: 0,
    });
    const pendingGeneration = useRef<number | null>(null);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks the active host and ignores late completions after host change or unmount
    useLayoutEffect(() => {
      const nextGeneration = active.current.generation + 1;
      active.current = { environmentId, generation: nextGeneration };
      pendingGeneration.current = null;
      return () => {
        active.current = { environmentId: null, generation: nextGeneration + 1 };
        pendingGeneration.current = null;
      };
    }, [environmentId]);

    if (environmentId === null) return { status: "idle", reconnect: null };
    const status: AvalonReconnectStatus =
      state.environmentId === environmentId ? state.status : "idle";
    const reconnect = () => {
      const { environmentId: activeEnv, generation } = active.current;
      if (
        status === "pending" ||
        activeEnv !== environmentId ||
        pendingGeneration.current === generation
      )
        return;
      pendingGeneration.current = generation;
      setState({ environmentId, status: "pending" });
      void run(environmentId).then((result) => {
        if (
          active.current.environmentId !== environmentId ||
          active.current.generation !== generation
        )
          return;
        if (pendingGeneration.current === generation) pendingGeneration.current = null;
        const connected = result._tag === "Success" && result.value === "connected";
        if (connected) app.onReconnected?.();
        setState({ environmentId, status: connected ? "idle" : "failed" });
      });
    };
    return { status, reconnect };
  }

  return { useAvalonReconnect };
}
