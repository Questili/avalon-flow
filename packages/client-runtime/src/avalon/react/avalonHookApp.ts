import { useAtomValue } from "@effect/atom-react";
import type { Atom, AtomRegistry } from "effect/reactivity";
import {
  avalonOwnerLevel,
  type EnvironmentId,
  type AvalonChatId,
  type AvalonMessageRef,
  type AvalonMoneyPart,
  type AvalonOrgId,
} from "@t3tools/contracts";
import { createContext, createElement, useContext, useEffect, useRef, type ReactNode } from "react";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import type { AtomCommand, AtomCommandOptions, AtomCommandResult } from "../../state/runtime.ts";
import type { AvalonClient } from "../avalonClient.ts";
import type {
  AvalonMoneyLiveRead,
  AvalonScreenReads,
  AvalonScreenTarget,
} from "../avalonScreenReads.ts";
import type { AvalonWorkChange } from "../avalonWorkStream.ts";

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
  const { useLiveActive, avalonClient, avalonReads, registry } = app;
  function useAvalonLiveScope(target: AvalonScreenTarget) {
    const access = useAvalonLiveViewer(app, target);
    const visible = useContext(liveContext);
    const active = useLiveActive();
    return { ...access, active: visible && active };
  }

  function useAvalonMoneyLive<P extends AvalonMoneyPart>(
    target: AvalonScreenTarget,
    part: P,
    summaryOnly = false,
  ) {
    const { environmentId, orgId } = target;
    const streamed = useAtomValue(avalonClient.moneyStreamed({ environmentId, input: { orgId } }));
    const access = useAvalonLiveScope(target);
    if (streamed === false) return null;
    if (access.viewer === null)
      return { atom: access.atom, refresh: () => registry.refresh(access.atom) };
    return avalonReads.moneyLive(
      target,
      part,
      avalonOwnerLevel(access.me.access),
      streamed,
      {
        viewer: access.viewer,
        active: access.active,
      },
      summaryOnly,
    );
  }

  return { useAvalonLiveScope, useAvalonMoneyLive };
}

/** The app's `useAvalonOpenChat`: opens an Avalon chat, with `draft` ready in its box when given. */
export type AvalonUseOpenChat = () => (
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  draft?: string | AvalonMessageRef,
) => void;

/** The app's `useAvalonMoneyLive`: `part` from Money's stream where this viewer reads it. */
export type AvalonUseMoneyLive = <P extends AvalonMoneyPart>(
  target: AvalonScreenTarget,
  part: P,
  summaryOnly?: boolean,
) => AvalonMoneyLiveRead<P> | null | undefined;

/** Reads again when Work says something changed; `change` is null while that isn't known. */
export function useRereadOnChange(change: AvalonWorkChange | null, reread: () => void) {
  const token =
    change === null
      ? null
      : typeof change === "number"
        ? String(change)
        : `${change.epoch}:${change.seq}`;
  const seen = useRef(token);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the host's figures again when the host announces a change to Work
  useEffect(() => {
    if (token === null || token === seen.current) return;
    const first = seen.current === null;
    seen.current = token;
    if (!first) reread();
  }, [token, reread]);
}
