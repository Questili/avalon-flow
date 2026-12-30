import {
  avalonAskPendingRef,
  avalonAskRecordRef,
} from "@t3tools/client-runtime/avalon/avalonAskRecord";
import { type AvalonTaskChatContext } from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import { avalonAskDraft, avalonReadiedDraftAtom } from "@t3tools/client-runtime/avalon/avalonDraft";
import {
  avalonPendingRefAtom,
  avalonPendingRefKey,
  type AvalonPendingRef,
} from "@t3tools/client-runtime/avalon/avalonPendingRef";
import { avalonAgentChatProblem } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageRef,
  AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { avalonDraftAtom, avalonDraftKey } from "./avalonDraft";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";

type AvalonOpenChatDraft = string | AvalonTaskChatContext | AvalonPendingRef | AvalonMessageRef;

/** Opens an Avalon chat, attaching a structured context ref or readying a draft when given. */
export function useAvalonOpenChat() {
  const navigate = useNavigate();
  return (
    environmentId: EnvironmentId,
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    draft?: AvalonOpenChatDraft,
  ) => {
    if (typeof draft === "object") {
      if ("ref" in draft && "intent" in draft) {
        appAtomRegistry.set(
          avalonPendingRefAtom(avalonPendingRefKey(environmentId, chatId)),
          draft,
        );
      } else if ("_tag" in draft) {
        appAtomRegistry.set(
          avalonPendingRefAtom(avalonPendingRefKey(environmentId, chatId)),
          avalonAskPendingRef(draft),
        );
      } else {
        appAtomRegistry.set(
          avalonPendingRefAtom(avalonPendingRefKey(environmentId, chatId)),
          avalonAskPendingRef(avalonAskRecordRef({ ...draft, kind: "task" })),
        );
      }
    } else if (draft !== undefined && draft !== "") {
      const key = avalonDraftKey(environmentId, orgId, chatId);
      const atom = avalonDraftAtom(key);
      const readied = avalonReadiedDraftAtom(key);
      const ask = avalonAskDraft(appAtomRegistry.get(atom), {
        question: draft,
        ref: null,
        readied: appAtomRegistry.get(readied),
      });
      appAtomRegistry.set(atom, ask.text);
      appAtomRegistry.set(readied, draft);
      appAtomRegistry.set(
        avalonPendingRefAtom(avalonPendingRefKey(environmentId, chatId)),
        ask.ref,
      );
    }
    void navigate({
      to: "/avalon/$environmentId/$orgId/$chatId",
      params: { environmentId, orgId, chatId },
    });
  };
}

/** Opens Home, where whatever waits on the viewer is answered. */
export function useAvalonOpenHome() {
  const navigate = useNavigate();
  return (environmentId: EnvironmentId, orgId: AvalonOrgId) =>
    void navigate({ to: "/avalon/$environmentId/$orgId", params: { environmentId, orgId } });
}

/** Opens the viewer's chat with an agent, made the first time; the problem when it can't. */
export function useAvalonOpenAgentChat() {
  const openChat = useAvalonOpenChat();
  return async (
    environmentId: EnvironmentId,
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    draft?: AvalonOpenChatDraft,
    /** Readies the chat's box further before it opens. */
    ready?: (chatId: AvalonChatId) => void,
  ) => {
    const result = await runAvalonCommand(appAtomRegistry, avalonClient.chatWithAgent, {
      environmentId,
      input: { orgId, agentId },
    });
    if (result._tag !== "Success") return avalonAgentChatProblem(squashAtomCommandFailure(result));
    ready?.(result.value.chatId);
    openChat(environmentId, orgId, result.value.chatId, draft);
    return null;
  };
}

/** The outbox loads on use: whatever opens a chat need not carry it. */
async function queueWords(environmentId: EnvironmentId, chatId: AvalonChatId, body: string) {
  const { avalonOutbox, deliverAvalonOutbox } = await import("./avalonOutbox");
  const queued = await avalonOutbox.enqueue({ environmentId, chatId, body });
  void deliverAvalonOutbox();
  return queued._tag === "queued";
}

/** Sends these words to an agent and opens the chat they are in; the problem when it can't. */
export function useAvalonTellAgent() {
  const openChat = useAvalonOpenChat();
  return async (
    environmentId: EnvironmentId,
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    words: string,
  ) => {
    const result = await runAvalonCommand(appAtomRegistry, avalonClient.chatWithAgent, {
      environmentId,
      input: { orgId, agentId },
    });
    if (result._tag !== "Success") return avalonAgentChatProblem(squashAtomCommandFailure(result));
    const { chatId } = result.value;
    const isQueued = await queueWords(environmentId, chatId, words);
    // Not kept to send: the words go in the box, so they are still there to send by hand.
    openChat(environmentId, orgId, chatId, isQueued ? undefined : words);
    return null;
  };
}
