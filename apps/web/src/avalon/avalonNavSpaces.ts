import { useAtomValue } from "@effect/atom-react";
import { avalonNewSpaceAsk } from "@t3tools/client-runtime/avalon/engine/drafts";
import { avalonSetUpChief } from "@t3tools/client-runtime/avalon/avalonSetUp";
import { AsyncResult } from "effect/reactivity";
import { Option } from "effect";
import { useMessages } from "gt-react";

import { avalonClient } from "./avalonClient";
import { useAvalonOpenAgentChat } from "./useAvalonOpenChat";
import type { AvalonWorkTarget } from "./useAvalonWork";

/**
 * Opens the person's own chat with their Chief of staff with these words in its box, resolving to
 * the problem when the chat can't open. Null without a Chief of staff.
 */
export function useAvalonAskChief(target: AvalonWorkTarget) {
  const read = useAtomValue(
    avalonClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  const chief = avalonSetUpChief(Option.getOrNull(AsyncResult.value(read))?.leads ?? []);
  const openAgentChat = useAvalonOpenAgentChat();
  if (chief === null) return null;
  return (words: string) => openAgentChat(target.environmentId, target.orgId, chief.agentId, words);
}

/** Spaces' +: asks for a new Space, which the person finishes in their own words. */
export function useAvalonNewSpaceAsk(target: AvalonWorkTarget) {
  const m = useMessages();
  const ask = useAvalonAskChief(target);
  if (ask === null) return null;
  return () => ask(avalonNewSpaceAsk(m, ""));
}
