import { kinAskPendingRef } from "@t3tools/client-runtime/kin/kinAskRecord";
import {
  kinTaskDirectDraft,
  type KinTaskChatContext,
} from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import { useMessages } from "gt-react";
import { toastManager } from "../components/ui/toast";
import { useComposerDraftStore } from "../composerDraftStore";
import {
  kinAskDraft,
  kinComposerDraftKey,
  kinReadiedDraftAtom,
} from "@t3tools/client-runtime/kin/kinDraft";
import {
  kinPendingRefAtom,
  kinPendingRefKey,
  type KinPendingRef,
} from "@t3tools/client-runtime/kin/kinPendingRef";
import { kinAgentChatProblem } from "@t3tools/client-runtime/kin/kinPeopleChat";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  KinAgentId,
  KinChatId,
  KinMessageRef,
  KinOrgId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { kinClient } from "./kinClient";
import { kinDraftAtom, kinDraftKey } from "./kinDraft";
import { runKinCommand } from "@t3tools/client-runtime/kin/kinRunCommand";

type KinOpenChatDraft = string | KinTaskChatContext | KinPendingRef | KinMessageRef;

/** Opens a Kin chat, with `draft` ready in its box when given: an Ask of its own (`kinAskDraft`). */
export function useKinOpenChat() {
  const m = useMessages();
  const navigate = useNavigate();
  return (
    environmentId: EnvironmentId,
    orgId: KinOrgId,
    chatId: KinChatId,
    draft?: KinOpenChatDraft,
  ) => {
    if (typeof draft === "object") {
      if ("ref" in draft && "intent" in draft) {
        appAtomRegistry.set(kinPendingRefAtom(kinPendingRefKey(environmentId, chatId)), draft);
      } else if ("_tag" in draft) {
        appAtomRegistry.set(
          kinPendingRefAtom(kinPendingRefKey(environmentId, chatId)),
          kinAskPendingRef(draft),
        );
      } else {
        const key = kinDraftKey(environmentId, orgId, chatId);
        const held = useComposerDraftStore.getState().draftsByThreadKey[kinComposerDraftKey(key)];
        const ready = kinTaskDirectDraft(
          draft,
          {
            text: held?.prompt ?? "",
            attachments: held === undefined ? 0 : held.images.length + held.files.length,
            hasReference:
              appAtomRegistry.get(kinPendingRefAtom(kinPendingRefKey(environmentId, chatId))) !==
              null,
          },
          m,
        );
        if (ready.draft === null) toastManager.add({ type: "info", title: ready.notice });
        else {
          appAtomRegistry.set(kinDraftAtom(key), ready.draft);
          appAtomRegistry.set(kinReadiedDraftAtom(key), ready.draft);
        }
      }
    } else if (draft !== undefined) {
      const key = kinDraftKey(environmentId, orgId, chatId);
      const atom = kinDraftAtom(key);
      const readied = kinReadiedDraftAtom(key);
      const ask = kinAskDraft(appAtomRegistry.get(atom), {
        question: draft,
        ref: null,
        readied: appAtomRegistry.get(readied),
      });
      appAtomRegistry.set(atom, ask.text);
      appAtomRegistry.set(readied, draft);
      appAtomRegistry.set(kinPendingRefAtom(kinPendingRefKey(environmentId, chatId)), ask.ref);
    }
    void navigate({
      to: "/kin/$environmentId/$orgId/$chatId",
      params: { environmentId, orgId, chatId },
    });
  };
}

/** Opens the viewer's chat with an agent, made the first time; the problem when it can't. */
export function useKinOpenAgentChat() {
  const openChat = useKinOpenChat();
  return async (
    environmentId: EnvironmentId,
    orgId: KinOrgId,
    agentId: KinAgentId,
    draft?: KinOpenChatDraft,
    /** Readies the chat's box further before it opens. */
    ready?: (chatId: KinChatId) => void,
  ) => {
    const result = await runKinCommand(appAtomRegistry, kinClient.chatWithAgent, {
      environmentId,
      input: { orgId, agentId },
    });
    if (result._tag !== "Success") return kinAgentChatProblem(squashAtomCommandFailure(result));
    ready?.(result.value.chatId);
    openChat(environmentId, orgId, result.value.chatId, draft);
    return null;
  };
}
