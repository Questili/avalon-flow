import {
  avalonTaskDirectDraft,
  type AvalonTaskChatContext,
} from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import { useMessages } from "gt-react";
import { toastManager } from "../components/ui/toast";
import { useComposerDraftStore } from "../composerDraftStore";
import {
  avalonAskDraft,
  avalonComposerDraftKey,
  avalonReadiedDraftAtom,
} from "@t3tools/client-runtime/avalon/avalonDraft";
import {
  avalonPendingRefAtom,
  avalonPendingRefKey,
} from "@t3tools/client-runtime/avalon/avalonPendingRef";
import { avalonAgentChatProblem } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonAgentId, AvalonChatId, AvalonOrgId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { avalonDraftAtom, avalonDraftKey } from "./avalonDraft";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";

/** Opens an Avalon chat, with `draft` ready in its box when given: an Ask of its own (`avalonAskDraft`). */
export function useAvalonOpenChat() {
  const m = useMessages();
  const navigate = useNavigate();
  return (
    environmentId: EnvironmentId,
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    draft?: string | AvalonTaskChatContext,
  ) => {
    if (typeof draft === "object") {
      const key = avalonDraftKey(environmentId, orgId, chatId);
      const held = useComposerDraftStore.getState().draftsByThreadKey[avalonComposerDraftKey(key)];
      const ready = avalonTaskDirectDraft(
        draft,
        {
          text: held?.prompt ?? "",
          attachments: held === undefined ? 0 : held.images.length + held.files.length,
          hasReference:
            appAtomRegistry.get(
              avalonPendingRefAtom(avalonPendingRefKey(environmentId, chatId)),
            ) !== null,
        },
        m,
      );
      if (ready.draft === null) toastManager.add({ type: "info", title: ready.notice });
      else {
        appAtomRegistry.set(avalonDraftAtom(key), ready.draft);
        appAtomRegistry.set(avalonReadiedDraftAtom(key), ready.draft);
      }
    } else if (draft !== undefined) {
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

/** Opens the viewer's chat with an agent, made the first time; the problem when it can't. */
export function useAvalonOpenAgentChat() {
  const openChat = useAvalonOpenChat();
  return async (
    environmentId: EnvironmentId,
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    draft?: string | AvalonTaskChatContext,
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
