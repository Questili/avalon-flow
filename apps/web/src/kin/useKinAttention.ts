import { useAtomValue } from "@effect/atom-react";
import type { KinReadState } from "@t3tools/client-runtime/kin/kinAnswers";
import { makeKinAttentionHooks } from "@t3tools/client-runtime/kin/react/kinAttentionHooks";
import { kinWorkReadState } from "@t3tools/client-runtime/kin/kinWorkForms";
import { AsyncResult, Atom } from "effect/reactivity";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinClient, kinReads } from "./kinClient";
import { kinHookApp } from "./kinHookApp";
import { useKinMoneyLive } from "./useKinMoneyLive";
import { useKinOpenChat } from "./useKinOpenChat";
import { kinWorkLiveAtom, type KinWorkTarget } from "./useKinWork";

export const {
  useKinAttention,
  useKinOpen,
  useKinInboxShown,
  useKinTasksNeedsYou,
  useKinAttentionHandle,
  useKinAskAbout,
  useKinGoals,
} = makeKinAttentionHooks(kinHookApp, { useKinOpenChat, useKinMoneyLive, kinWorkLiveAtom });

const notAsked: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>> = Atom.make(
  AsyncResult.initial(),
);

/**
 * Whether Needs you has what its rows come from: the open list where the host streams one, else
 * the first page of Needs attention. A failed read is a failure, never an empty list; Try again
 * reads it again.
 */
export function useKinNeedsRead(
  target: KinWorkTarget,
  enabled: boolean,
): { readonly state: KinReadState; readonly retry: () => void } {
  const { environmentId, orgId } = target;
  const query = { environmentId, input: { orgId } };
  const openStreamed = useAtomValue(kinClient.openStreamed(query));
  const pulseStreamed = useAtomValue(kinReads.attentionStreamed(target));
  const read: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>> | null =
    !enabled || openStreamed === null
      ? null
      : openStreamed
        ? kinClient.openLive(query)
        : pulseStreamed === null
          ? null
          : kinReads.attention(target, pulseStreamed, true);
  const state = kinWorkReadState(useAtomValue(read ?? notAsked));
  return {
    state: read === null ? { _tag: "loading" } : state,
    retry: () => {
      if (read !== null) appAtomRegistry.refresh(read);
    },
  };
}
