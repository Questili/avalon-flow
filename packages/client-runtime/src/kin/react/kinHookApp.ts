import { useAtomValue } from "@effect/atom-react";
import type { Atom, AtomRegistry } from "effect/reactivity";
import {
  kinOwnerLevel,
  type EnvironmentId,
  type KinChatId,
  type KinMessageRef,
  type KinMoneyPart,
  type KinOrgId,
} from "@t3tools/contracts";
import { createContext, createElement, useContext, useEffect, useRef, type ReactNode } from "react";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import type { AtomCommand, AtomCommandOptions, AtomCommandResult } from "../../state/runtime.ts";
import type { KinClient } from "../kinClient.ts";
import type { KinMoneyLiveRead, KinScreenReads, KinScreenTarget } from "../kinScreenReads.ts";
import type { KinWorkChange } from "../kinWorkStream.ts";

/** What Kin's shared data hooks take from the app that renders them. */
export interface KinHookApp<R, ER> {
  readonly kinClient: KinClient;
  readonly kinReads: KinScreenReads;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>;
  readonly useAtomCommand: <A, E, W>(
    command: AtomCommand<W, A, E>,
    options?: string | AtomCommandOptions,
  ) => (value: W) => Promise<AtomCommandResult<A, E>>;
  readonly kinHostConnected: (environmentId: EnvironmentId) => boolean;
  /** A fresh id for a request the host must see once. */
  readonly newId: () => string;
  readonly useLiveActive: () => boolean;
}

const liveContext = createContext(true);

export function KinLiveActive(props: { readonly active: boolean; readonly children: ReactNode }) {
  const parent = useContext(liveContext);
  return createElement(liveContext.Provider, { value: parent && props.active }, props.children);
}

export function useKinLiveViewer<R, ER>(app: KinHookApp<R, ER>, target: KinScreenTarget) {
  return useAtomValue(app.kinClient.liveViewer(target));
}

export function makeKinLiveHooks<R, ER>(app: KinHookApp<R, ER>) {
  const { useLiveActive, kinClient, kinReads, registry } = app;
  function useKinLiveScope(target: KinScreenTarget) {
    const access = useKinLiveViewer(app, target);
    const visible = useContext(liveContext);
    const active = useLiveActive();
    return { ...access, active: visible && active };
  }

  function useKinMoneyLive<P extends KinMoneyPart>(
    target: KinScreenTarget,
    part: P,
    summaryOnly = false,
  ) {
    const { environmentId, orgId } = target;
    const streamed = useAtomValue(kinClient.moneyStreamed({ environmentId, input: { orgId } }));
    const access = useKinLiveScope(target);
    if (streamed === false) return null;
    if (access.viewer === null)
      return { atom: access.atom, refresh: () => registry.refresh(access.atom) };
    return kinReads.moneyLive(
      target,
      part,
      kinOwnerLevel(access.me.access),
      streamed,
      {
        viewer: access.viewer,
        active: access.active,
      },
      summaryOnly,
    );
  }

  return { useKinLiveScope, useKinMoneyLive };
}

/** The app's `useKinOpenChat`: opens a Kin chat, with `draft` ready in its box when given. */
export type KinUseOpenChat = () => (
  environmentId: EnvironmentId,
  orgId: KinOrgId,
  chatId: KinChatId,
  draft?: string | KinMessageRef,
) => void;

/** The app's `useKinMoneyLive`: `part` from Money's stream where this viewer reads it. */
export type KinUseMoneyLive = <P extends KinMoneyPart>(
  target: KinScreenTarget,
  part: P,
  summaryOnly?: boolean,
) => KinMoneyLiveRead<P> | null | undefined;

/** Reads again when Work says something changed; `change` is null while that isn't known. */
export function useRereadOnChange(change: KinWorkChange | null, reread: () => void) {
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
