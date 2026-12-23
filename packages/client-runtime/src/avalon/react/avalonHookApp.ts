import { useAtomValue } from "@effect/atom-react";
import type { Atom, AtomRegistry } from "effect/reactivity";
import {
  type EnvironmentId,
  type AvalonChatId,
  type AvalonMessageRef,
  type AvalonOrgId,
} from "@t3tools/contracts";
import { createContext, createElement, useContext, useEffect, useRef, type ReactNode } from "react";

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
