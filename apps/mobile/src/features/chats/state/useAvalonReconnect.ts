import {
  EnvironmentRegistry,
  connectionRoutes,
  routeHttpBaseUrl,
  type SupervisorConnectionState,
} from "@t3tools/client-runtime/connection";
import {
  avalonJoinSignedInAs,
  avalonReplacedComputers,
  type AvalonHeldComputer,
} from "@t3tools/client-runtime/avalon/avalonDevice";
import { classifyAvalonProbe } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  avalonReconnectStep,
  type AvalonReconnectStatus,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import { createRuntimeCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useConnectionController } from "../../connection/useConnectionController";
import type { AvalonPushLeave } from "../notifications/avalonPushRegistration";
import { avalonEndSessions } from "./avalonCompanyDrop";
import { avalonLeavingAtom, avalonLetGo, avalonSignOutThenEnd } from "./avalonLeaving";
import { avalonCachedOrgsAtom, avalonClient } from "./avalonClient";
import { useAvalonHostAt } from "./useAvalonHost";

// Past this the supervisor is still backing off, so the button stops claiming an attempt.
const RECONNECT_WAIT = Duration.seconds(20);

/**
 * Retries the host's connection now through the registry, then follows its state until the
 * attempt connects or fails. The retry runs on the first state, so the subscription sees it.
 */
const avalonReconnect = createRuntimeCommand(connectionAtomRuntime, {
  label: "avalon:reconnect",
  concurrency: { mode: "singleFlight", key: (environmentId: EnvironmentId) => environmentId },
  execute: (environmentId: EnvironmentId) =>
    EnvironmentRegistry.EnvironmentRegistry.pipe(
      Effect.flatMap((registry) =>
        registry.stateChanges(environmentId).pipe(
          Stream.zipWithIndex,
          Stream.tap(([, index]) => (index === 0 ? registry.retryNow(environmentId) : Effect.void)),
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

/** The Offline notice's Reconnect action: pending while it tries, then gone or failed. */
export function useAvalonReconnect(environmentId: EnvironmentId | null): {
  readonly status: AvalonReconnectStatus;
  readonly reconnect: (() => void) | null;
} {
  const run = useAtomCommand(avalonReconnect, { reportFailure: false });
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
      // A success removes the notice, which announces failures itself, so VoiceOver hears it here.
      if (connected) AccessibilityInfo.announceForAccessibility("Reconnected");
      setState({ environmentId, status: connected ? "idle" : "failed" });
    });
  };
  return { status, reconnect };
}

/**
 * A page's Try again: off the host, it first reconnects as the Offline notice's Reconnect does,
 * then reads again, so a retry after the host is back doesn't wait out the supervisor's backoff.
 */
export function useAvalonRetry(environmentId: EnvironmentId): {
  readonly retry: (read: () => void) => void;
  /** Reconnecting for a Try again: show it busy; another tap meanwhile does nothing. */
  readonly reconnecting: boolean;
} {
  const run = useAtomCommand(avalonReconnect, { reportFailure: false });
  const host = useAvalonHostAt(environmentId);
  const connected = host._tag === "host" && host.connected;
  const [state, setState] = useState<{
    readonly environmentId: EnvironmentId;
    readonly reconnecting: boolean;
  }>({ environmentId, reconnecting: false });
  if (state.environmentId !== environmentId) {
    setState({ environmentId, reconnecting: false });
  }
  // A second tap in the same tick, before the busy state renders, a host switch, or an unmount.
  const active = useRef<{ environmentId: EnvironmentId | null; generation: number }>({
    environmentId,
    generation: 0,
  });
  const pendingGeneration = useRef<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks the active host and marks unmount so late reconnect completions read nothing
  useLayoutEffect(() => {
    const nextGeneration = active.current.generation + 1;
    active.current = { environmentId, generation: nextGeneration };
    pendingGeneration.current = null;
    return () => {
      active.current = { environmentId: null, generation: nextGeneration + 1 };
      pendingGeneration.current = null;
    };
  }, [environmentId]);
  const retry = (read: () => void) => {
    const { environmentId: activeEnv, generation } = active.current;
    if (activeEnv !== environmentId || pendingGeneration.current === generation) return;
    if (connected) return read();
    pendingGeneration.current = generation;
    setState({ environmentId, reconnecting: true });
    void run(environmentId).then(() => {
      if (
        active.current.environmentId !== environmentId ||
        active.current.generation !== generation
      )
        return;
      if (pendingGeneration.current === generation) pendingGeneration.current = null;
      setState({ environmentId, reconnecting: false });
      read();
    });
  };
  const reconnecting = state.environmentId === environmentId && state.reconnecting;
  return { retry, reconnecting };
}

/** A computer this phone holds, with the team and person Avalon last knew there. */
export interface AvalonHeldComputerState extends AvalonHeldComputer<EnvironmentId> {
  readonly team: string | null;
  readonly signedInAs: string | null;
}

/** Every computer this phone holds, from its live answer or, while it is down, the saved one. */
export const avalonHeldComputersAtom = Atom.make((get): ReadonlyArray<AvalonHeldComputerState> =>
  [...get(environmentPresentations.presentationsAtom)].map(([environmentId, presentation]) => {
    const probe = classifyAvalonProbe(get(avalonClient.orgs({ environmentId, input: {} })));
    const live = probe._tag === "ready" ? probe.orgs : null;
    const directory =
      live ?? AsyncResult.getOrElse(get(avalonCachedOrgsAtom(environmentId)), () => null);
    const me = directory?.me[0];
    const origins = [
      ...new Set(
        connectionRoutes(presentation.entry).flatMap((route) => {
          const httpBaseUrl = routeHttpBaseUrl(route);
          if (httpBaseUrl === null) return [];
          try {
            return [new URL(httpBaseUrl).origin.toLowerCase()];
          } catch {
            return [];
          }
        }),
      ),
    ];
    return {
      environmentId,
      label: presentation.entry.target.label,
      identity: me === undefined ? null : { orgId: me.orgId, personId: me.personId },
      answering: live !== null && presentation.connection.phase === "connected",
      origins,
      team: directory?.orgs.find((org) => org.orgId === me?.orgId)?.name ?? null,
      signedInAs: avalonJoinSignedInAs(directory?.me ?? null),
    };
  }),
).pipe(Atom.withLabel("avalon:held-computers"));

/** The held computers a newer pairing of the same Avalon has replaced, which the phone forgets. */
export const avalonReplacedComputersAtom = Atom.make((get) =>
  avalonReplacedComputers(get(avalonHeldComputersAtom)),
).pipe(Atom.withLabel("avalon:replaced-computers"));

/** Who this phone is signed in as on one computer, read at the moment a join link asks. */
export function readAvalonSignedInAs(environmentId: EnvironmentId): string | null {
  return (
    appAtomRegistry
      .get(avalonHeldComputersAtom)
      .find((held) => held.environmentId === environmentId)?.signedInAs ?? null
  );
}

/** Forgets, once each, the computers a newer pairing of the same Avalon replaced. */
export function useForgetReplacedComputers(enabled: boolean): void {
  const replaced = useAtomValue(avalonReplacedComputersAtom);
  const { removeEnvironment } = useConnectionController();
  const asked = useRef(new Set<EnvironmentId>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- removes a replaced computer from the phone's saved connections
  useEffect(() => {
    if (!enabled) return;
    for (const environmentId of replaced) {
      if (asked.current.has(environmentId)) continue;
      asked.current.add(environmentId);
      // A replaced computer never answers by definition, and the same Avalon that does keeps this
      // phone's alerts: "may still notify" would alarm about nothing on every such clean-up.
      void removeEnvironment(environmentId, () => {});
    }
  }, [enabled, replaced, removeEnvironment]);
}

/**
 * Ends this phone's own session on a computer. The command loads on use: it brings the
 * connection runtime's HTTP machinery, which nothing else here needs.
 */
async function signOutHere(environmentId: EnvironmentId): Promise<boolean> {
  const { avalonSignOutHere } = await import("./avalonSignOutHere");
  return AsyncResult.isSuccess(
    await runAtomCommand(
      appAtomRegistry,
      avalonSignOutHere,
      { environmentId, input: null },
      { reportFailure: false, reportDefect: false },
    ),
  );
}

/**
 * What this phone is letting go of, and the way to let computers go, which gives back what each
 * said to taking this phone's notices back, for the caller to tell once.
 */
export function useAvalonLeaving(): {
  readonly leaving: ReadonlyArray<EnvironmentId>;
  readonly letGo: (environmentIds: ReadonlyArray<EnvironmentId>) => Promise<{
    readonly outcomes: ReadonlyMap<EnvironmentId, AvalonPushLeave>;
    /** Computers that couldn't be reached to sign out: the phone stays listed there. */
    readonly unreached: ReadonlyArray<EnvironmentId>;
  }>;
} {
  const leaving = useAtomValue(avalonLeavingAtom);
  const { removeEnvironment } = useConnectionController();
  const letGo = async (environmentIds: ReadonlyArray<EnvironmentId>) => {
    const outcomes = new Map<EnvironmentId, AvalonPushLeave>();
    const unreached: Array<EnvironmentId> = [];
    // Signed out on the host, then what the phone held of each goes before the removal's own
    // clean-up, so the cache that notices the next person never goes ahead of the outbox.
    await avalonLetGo(environmentIds, (id) =>
      removeEnvironment(
        id,
        (outcome) => outcomes.set(id, outcome),
        async () => {
          const signedOut = await avalonSignOutThenEnd(
            () => signOutHere(id),
            () => avalonEndSessions([id], "sign_out").then(() => undefined),
          );
          if (!signedOut) unreached.push(id);
        },
      ),
    );
    return { outcomes, unreached };
  };
  return { leaving, letGo };
}
