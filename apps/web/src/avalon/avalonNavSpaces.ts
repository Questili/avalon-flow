import { useAtomValue } from "@effect/atom-react";
import { avalonSetUpChief } from "@t3tools/client-runtime/avalon/avalonSetUp";
import { makeAvalonSpaceAskHooks } from "@t3tools/client-runtime/avalon/react/avalonSpaceAskHooks";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Option from "effect/Option";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { useAvalonOpenAgentChat, useAvalonTellAgent } from "./useAvalonOpenChat";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "./useAvalonWork";

export const { useAvalonSpaceAsk, useAvalonSpaceAskSends, useAvalonSpaceAskWaits } =
  makeAvalonSpaceAskHooks(appAtomRegistry);

/** The New Space dialog, and the ready-made one it opens on. */
export const avalonNewSpaceAtom = Atom.make<(AvalonWorkTarget & { readonly look?: string }) | null>(
  null,
).pipe(Atom.keepAlive, Atom.withLabel("avalon:new-space"));

/** The sheet that signs in an AI account. */
export const avalonAiAccountsAtom = Atom.make<AvalonWorkTarget | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("avalon:ai-accounts"),
);

function useAvalonChief(target: AvalonWorkTarget) {
  const read = useAtomValue(
    avalonClient.leads({ environmentId: target.environmentId, input: { orgId: target.orgId } }),
  );
  return avalonSetUpChief(Option.getOrNull(AsyncResult.value(read))?.leads ?? []);
}

/**
 * Opens the person's own chat with their Chief of staff with these words in its box, resolving to
 * the problem when the chat can't open. Null without a Chief of staff.
 */
export function useAvalonAskChief(target: AvalonWorkTarget) {
  const chief = useAvalonChief(target);
  const openAgentChat = useAvalonOpenAgentChat();
  if (chief === null) return null;
  return (words: string) => openAgentChat(target.environmentId, target.orgId, chief.agentId, words);
}

/** The same with the words sent, for ones the person has finished. */
export function useAvalonTellChief(target: AvalonWorkTarget) {
  const chief = useAvalonChief(target);
  const tellAgent = useAvalonTellAgent();
  if (chief === null) return null;
  return (words: string) => tellAgent(target.environmentId, target.orgId, chief.agentId, words);
}

/** Opens New Space; null for someone who can neither add one nor ask for one. */
export function useAvalonNewSpace(target: AvalonWorkTarget): (() => void) | null {
  const owner = useAvalonOwnerLevel(target.environmentId);
  const chief = useAvalonChief(target);
  if (!owner && chief === null) return null;
  const { environmentId, orgId } = target;
  return () => appAtomRegistry.set(avalonNewSpaceAtom, { environmentId, orgId });
}
