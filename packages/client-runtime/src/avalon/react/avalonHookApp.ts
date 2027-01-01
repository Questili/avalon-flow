import { RegistryContext, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { AvalonChatId, AvalonMessageRef, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from "react";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import type { AtomCommand, AtomCommandOptions, AtomCommandResult } from "../../state/runtime.ts";
import type { AvalonClient } from "../avalonClient.ts";
import type { AvalonScreenReads, AvalonScreenTarget } from "../avalonScreenReads.ts";

/** What Avalon's shared data hooks take from the app that renders them. */
export interface AvalonHookApp<R, ER> {
  readonly avalonClient: AvalonClient;
  readonly avalonReads: AvalonScreenReads;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>;
  readonly useAtomCommand: <A, E, W>(
    command: AtomCommand<W, A, E>,
    options?: string | AtomCommandOptions,
  ) => (value: W) => Promise<AtomCommandResult<A, E>>;
  readonly avalonHostConnected: (environmentId: EnvironmentId) => boolean;
  /** The app's notice for a press that didn't happen, where the screen has no place to say so. */
  readonly sayProblem: (problem: string) => void;
  /** A fresh id for a request the host must see once. */
  readonly newId: () => string;
  readonly useLiveActive: () => boolean;
}

const liveContext = createContext(true);

export function AvalonLiveActive(props: {
  readonly active: boolean;
  readonly children: ReactNode;
}) {
  const parent = useContext(liveContext);
  return createElement(liveContext.Provider, { value: parent && props.active }, props.children);
}

export function useAvalonLiveViewer<R, ER>(app: AvalonHookApp<R, ER>, target: AvalonScreenTarget) {
  return useAtomValue(app.avalonClient.liveViewer(target));
}

export function makeAvalonLiveHooks<R, ER>(app: AvalonHookApp<R, ER>) {
  const { useLiveActive } = app;
  function useAvalonLiveScope(target: AvalonScreenTarget) {
    const access = useAvalonLiveViewer(app, target);
    const visible = useContext(liveContext);
    const active = useLiveActive();
    return { ...access, active: visible && active };
  }

  return { useAvalonLiveScope };
}

/** The app's `useAvalonOpenChat`: opens an Avalon chat, with `draft` ready in its box when given. */
export type AvalonUseOpenChat = () => (
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  draft?: string | AvalonMessageRef,
) => void;

/** Nobody watches a list wait longer than this for a host that doesn't answer. */
const REREAD_MOST_MS = 10_000;

/** Reads again, and resolves once that has been answered: a live one never stops waiting for more. */
export function avalonReread<A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
): Promise<void> {
  const held = Option.getOrNull(AsyncResult.value(registry.get(atom)));
  registry.refresh(atom);
  return new Promise((resolve) => {
    let stop = () => {};
    const cancel = scheduleAvalonBounded({ delayMs: REREAD_MOST_MS, maxRuns: 1 }, () => end());
    const end = () => {
      cancel();
      stop();
      resolve();
    };
    const look = (result: AsyncResult.AsyncResult<A, E>) => {
      if (!result.waiting || Option.getOrNull(AsyncResult.value(result)) !== held) end();
    };
    stop = registry.subscribe(atom, look);
    look(registry.get(atom));
  });
}

/** `useAtomRefresh` that says when the newest is there. */
export function useAvalonReread<A, E>(atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) {
  const registry = useContext(RegistryContext);
  useAtomRefresh(atom);
  return useCallback(() => avalonReread(registry, atom), [registry, atom]);
}

/** Reads again when `change` moves; null while that isn't known. */
export function useRereadOnChange(change: number | null, reread: () => void) {
  const seen = useRef(change);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the host's figures again when the host announces a change
  useEffect(() => {
    if (change === null || change === seen.current) return;
    const first = seen.current === null;
    seen.current = change;
    if (!first) reread();
  }, [change, reread]);
}
