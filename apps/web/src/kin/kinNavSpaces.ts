import { useAtomValue } from "@effect/atom-react";
import { kinNewSpaceAsk } from "@t3tools/client-runtime/kin/engine/drafts";
import { kinSetUpChief } from "@t3tools/client-runtime/kin/kinSetUp";
import { AsyncResult } from "effect/reactivity";
import { Option } from "effect";
import { useMessages } from "gt-react";

import { kinClient } from "./kinClient";
import { useKinOpenAgentChat } from "./useKinOpenChat";
import type { KinWorkTarget } from "./useKinWork";

/**
 * Opens the person's own chat with their Chief of staff with these words in its box, resolving to
 * the problem when the chat can't open. Null without a Chief of staff.
 */
export function useKinAskChief(target: KinWorkTarget) {
  const read = useAtomValue(
    kinClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const chief = kinSetUpChief(Option.getOrNull(AsyncResult.value(read))?.leads ?? []);
  const openAgentChat = useKinOpenAgentChat();
  if (chief === null) return null;
  return (words: string) => openAgentChat(target.environmentId, target.orgId, chief.agentId, words);
}

/** Spaces' +: asks for a new Space, which the person finishes in their own words. */
export function useKinNewSpaceAsk(target: KinWorkTarget) {
  const m = useMessages();
  const ask = useKinAskChief(target);
  if (ask === null) return null;
  return () => ask(kinNewSpaceAsk(m, ""));
}
