import { type AvalonTaskChatContext } from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import {
  avalonAskPendingRef,
  avalonAskRecordRef,
} from "@t3tools/client-runtime/avalon/avalonAskRecord";
import type {
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageRef,
  AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { StackActions, useNavigation } from "@react-navigation/native";
import { getMessages } from "gt-react-native";

import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { AVALON_FILE_SEND } from "@t3tools/client-runtime/avalon/avalonFileSend";
import {
  avalonAskDraft,
  avalonPickPhotosAtom,
  avalonReadiedDraftAtom,
} from "@t3tools/client-runtime/avalon/avalonDraft";
import {
  avalonPendingRefAtom,
  avalonPendingRefKey,
  type AvalonPendingRef,
} from "@t3tools/client-runtime/avalon/avalonPendingRef";
import { avalonAgentChatProblem } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";

import { appAtomRegistry } from "../../../state/atom-registry";
import { getComposerDraftSnapshot, setComposerDraftText } from "../../../state/use-composer-drafts";
import { avalonDraftKey } from "./avalonDraftKey";
import { avalonBillsBoxProblem } from "./avalonStageInBox";
import { avalonClient } from "./avalonClient";
import { avalonOutbox, deliverAvalonOutbox } from "./avalonOutboxDelivery";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";

export type AvalonOpenChatDraft =
  | string
  | AvalonTaskChatContext
  | AvalonPendingRef
  | AvalonMessageRef;

/** Readies `draft` in a chat's box as an Ask of its own (`avalonAskDraft`). */
function readyDraft(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
  draft: string,
) {
  const key = avalonDraftKey(environmentId, orgId, chatId);
  const readied = avalonReadiedDraftAtom(key);
  const ask = avalonAskDraft(getComposerDraftSnapshot(key).text, {
    question: draft,
    ref: null,
    readied: appAtomRegistry.get(readied),
  });
  setComposerDraftText(key, ask.text);
  appAtomRegistry.set(readied, draft);
  appAtomRegistry.set(avalonPendingRefAtom(avalonPendingRefKey(environmentId, chatId)), ask.ref);
  return key;
}

function attachPendingRef(
  environmentId: EnvironmentId,
  chatId: AvalonChatId,
  pending: AvalonPendingRef,
) {
  appAtomRegistry.set(avalonPendingRefAtom(avalonPendingRefKey(environmentId, chatId)), pending);
}

/** Opens an Avalon chat, attaching a structured context ref or readying a draft when given. */
export function useAvalonOpenChat() {
  const navigation = useNavigation();
  return (
    environmentId: EnvironmentId,
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    draft?: AvalonOpenChatDraft,
  ) => {
    if (typeof draft === "object") {
      if ("ref" in draft && "intent" in draft) {
        attachPendingRef(environmentId, chatId, draft);
      } else if ("_tag" in draft) {
        attachPendingRef(environmentId, chatId, avalonAskPendingRef(draft));
      } else {
        attachPendingRef(
          environmentId,
          chatId,
          avalonAskPendingRef(avalonAskRecordRef({ ...draft, kind: "task" })),
        );
      }
    } else if (draft !== undefined && draft !== "") {
      readyDraft(environmentId, orgId, chatId, draft);
    }
    navigation.navigate("AvalonChat", { environmentId, orgId, chatId });
  };
}

/** Opens what waits on the viewer, to answer there. */
export function useAvalonOpenHome() {
  const navigation = useNavigation();
  return (environmentId: EnvironmentId, orgId: AvalonOrgId) =>
    navigation.navigate("AvalonWaiting", { environmentId, orgId });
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
    const queued = await avalonOutbox.enqueue({ environmentId, chatId, body: words });
    // Not kept to send: the words go in the box, so they are still there to send by hand.
    openChat(environmentId, orgId, chatId, queued._tag === "queued" ? undefined : words);
    void deliverAvalonOutbox();
    return null;
  };
}

/**
 * Adding bills: the viewer's chat with the agent that reads them, made the first time, with
 * "Bills to add" in its box. Files shared into Avalon go in the box; else the photo picker opens
 * there. Nothing is sent until the person sends it, and a box with no room for a bill stays closed.
 */
export function useAvalonOpenBillsChat() {
  const navigation = useNavigation();
  return async (
    environmentId: EnvironmentId,
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    shared?: {
      readonly stage: (key: string) => Promise<string | null>;
      readonly onSaved: () => void;
    },
  ) => {
    const result = await runAvalonCommand(appAtomRegistry, avalonClient.chatWithAgent, {
      environmentId,
      input: { orgId, agentId },
    });
    if (result._tag !== "Success") return avalonAgentChatProblem(squashAtomCommandFailure(result));
    const { chatId } = result.value;
    const box = avalonDraftKey(environmentId, orgId, chatId);
    const full = (await getMessages())(AVALON_FILE_SEND.full);
    const problem = await avalonBillsBoxProblem(box, shared, full);
    if (problem !== null) return problem;
    shared?.onSaved();
    const key = readyDraft(environmentId, orgId, chatId, AVALON_BILLS.composer);
    if (shared === undefined) appAtomRegistry.set(avalonPickPhotosAtom(key), true);
    const params = { environmentId, orgId, chatId };
    if (shared !== undefined) navigation.dispatch(StackActions.replace("AvalonChat", params));
    else navigation.navigate("AvalonChat", params);
    return null;
  };
}
