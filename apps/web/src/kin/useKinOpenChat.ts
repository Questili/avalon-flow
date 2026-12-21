import { kinAskPendingRef, kinAskRecordRef } from "@t3tools/client-runtime/kin/kinAskRecord";
import { type KinTaskChatContext } from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import { kinAskDraft, kinReadiedDraftAtom } from "@t3tools/client-runtime/kin/kinDraft";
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

/** Opens a Kin chat, attaching a structured context ref or readying a draft when given. */
export function useKinOpenChat() {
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
        appAtomRegistry.set(
          kinPendingRefAtom(kinPendingRefKey(environmentId, chatId)),
          kinAskPendingRef(kinAskRecordRef({ ...draft, kind: "task" })),
        );
      }
    } else if (draft !== undefined && draft !== "") {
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
