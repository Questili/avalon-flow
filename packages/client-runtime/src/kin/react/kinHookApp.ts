import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import {
  kinOwnerLevel,
  type EnvironmentId,
  type KinChatId,
  type KinMoneyPart,
  type KinOrgId,
} from "@t3tools/contracts";
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import type * as EnvironmentRegistry from "../../connection/registry.ts";
import type { AtomCommand, AtomCommandOptions, AtomCommandResult } from "../../state/runtime.ts";
import { kinTeamAccessAtom } from "../kinAccess.ts";
import { kinSessionEnds } from "../kinSessionEnd.ts";
import { kinLiveViewer } from "../kinScreenLive.ts";
import type { KinClient } from "../kinClient.ts";
import type { KinMoneyLiveRead, KinScreenReads, KinScreenTarget } from "../kinScreenReads.ts";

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

const subscribeEnd = (notify: () => void) => kinSessionEnds.onEnd(notify);

const unanswered = Atom.family((access: ReturnType<typeof kinTeamAccessAtom>) =>
  Atom.map(access, (result): AsyncResult.AsyncResult<never, unknown> =>
    AsyncResult.isFailure(result) ? AsyncResult.failure(result.cause) : AsyncResult.initial(),
  ),
);

export function useKinLiveViewer<R, ER>(app: KinHookApp<R, ER>, target: KinScreenTarget) {
  const session = useSyncExternalStore(
    subscribeEnd,
    () => kinSessionEnds.namespaceOf(target.environmentId).sessionId,
    () => "0",
  );
  const atom = kinTeamAccessAtom(app.runtime, target.environmentId, target.orgId);
  const access = useAtomValue(atom);
  return AsyncResult.isSuccess(access)
    ? { viewer: kinLiveViewer(target, access.value, session), me: access.value }
    : { viewer: null, atom: unanswered(atom) };
}

export function makeKinLiveHooks<R, ER>(app: KinHookApp<R, ER>) {
  const { useLiveActive, kinClient, kinReads, registry } = app;
  function useKinLiveScope(target: KinScreenTarget) {
    const access = useKinLiveViewer(app, target);
    const visible = useContext(liveContext);
    const active = useLiveActive();
    return { ...access, active: visible && active };
  }

  function useKinMoneyLive<P extends KinMoneyPart>(target: KinScreenTarget, part: P) {
    const { environmentId, orgId } = target;
    const streamed = useAtomValue(kinClient.moneyStreamed({ environmentId, input: { orgId } }));
    const access = useKinLiveScope(target);
    if (access.viewer === null)
      return { atom: access.atom, refresh: () => registry.refresh(access.atom) };
    return kinReads.moneyLive(target, part, kinOwnerLevel(access.me.access), streamed, {
      viewer: access.viewer,
      active: access.active,
    });
  }

  return { useKinLiveScope, useKinMoneyLive };
}

/** The app's `useKinOpenChat`: opens a Kin chat, with `draft` ready in its box when given. */
export type KinUseOpenChat = () => (
  environmentId: EnvironmentId,
  orgId: KinOrgId,
  chatId: KinChatId,
  draft?: string,
) => void;

/** The app's `useKinMoneyLive`: `part` from Money's stream where this viewer reads it. */
export type KinUseMoneyLive = <P extends KinMoneyPart>(
  target: KinScreenTarget,
  part: P,
) => KinMoneyLiveRead<P> | null | undefined;

/** Reads again when Work says something changed; `seq` is null while that isn't known. */
export function useRereadOnChange(seq: number | null, reread: () => void) {
  const seen = useRef(seq);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the host's figures again when the host announces a change to Work
  useEffect(() => {
    if (seq === null || seq === seen.current) return;
    const first = seen.current === null;
    seen.current = seq;
    if (!first) reread();
  }, [seq, reread]);
}
