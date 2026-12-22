import {
  avalonTaskDirectDraft,
  type AvalonTaskChatContext,
} from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import { useMessages } from "gt-react-native";
import * as Dialog from "../../../components/ui/Dialog";
import type { EnvironmentId, AvalonAgentId, AvalonChatId, AvalonOrgId } from "@t3tools/contracts";
import { StackActions, useNavigation } from "@react-navigation/native";

import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import {
  avalonAskDraft,
  avalonPickPhotosAtom,
  avalonReadiedDraftAtom,
} from "@t3tools/client-runtime/avalon/avalonDraft";
import {
  avalonPendingRefAtom,
  avalonPendingRefKey,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import { avalonAgentChatProblem } from "@t3tools/client-runtime/avalon/avalonPeopleChat";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";

import type { DraftComposerAttachment } from "../../../lib/composerImages";
import { appAtomRegistry } from "../../../state/atom-registry";
import {
  appendComposerDraftAttachments,
  getComposerDraftSnapshot,
  setComposerDraftText,
} from "../../../state/use-composer-drafts";
import { avalonDraftKey } from "./avalonDraftKey";
import { avalonClient } from "./avalonClient";
import { runAvalonCommand } from "@t3tools/client-runtime/avalon/avalonRunCommand";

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

/** Opens an Avalon chat, with `draft` ready in its box when given: an Ask of its own (`avalonAskDraft`). */
export function useAvalonOpenChat() {
  const m = useMessages();
  const navigation = useNavigation();
  return (
    environmentId: EnvironmentId,
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    draft?: string | AvalonTaskChatContext,
  ) => {
    if (typeof draft === "object") {
      const key = avalonDraftKey(environmentId, orgId, chatId);
      const held = getComposerDraftSnapshot(key);
      const ready = avalonTaskDirectDraft(
        draft,
        {
          text: held.text,
          attachments: held.attachments.length,
          hasReference:
            appAtomRegistry.get(
              avalonPendingRefAtom(avalonPendingRefKey(environmentId, chatId)),
            ) !== null,
        },
        m,
      );
      if (ready.draft === null) Dialog.alert(ready.notice);
      else readyDraft(environmentId, orgId, chatId, ready.draft);
    } else if (draft !== undefined) readyDraft(environmentId, orgId, chatId, draft);
    navigation.navigate("AvalonChat", { environmentId, orgId, chatId });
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
  ) => {
    const result = await runAvalonCommand(appAtomRegistry, avalonClient.chatWithAgent, {
      environmentId,
      input: { orgId, agentId },
    });
    if (result._tag !== "Success") return avalonAgentChatProblem(squashAtomCommandFailure(result));
    openChat(environmentId, orgId, result.value.chatId, draft);
    return null;
  };
}

/**
 * Adding bills: the viewer's chat with the agent that reads them, made the first time, with
 * "Bills to add" in its box. Files shared into Avalon go in the box; else the photo picker opens
 * there. Nothing is sent until the person sends it.
 */
export function useAvalonOpenBillsChat() {
  const navigation = useNavigation();
  return async (
    environmentId: EnvironmentId,
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    options: {
      readonly attachments?: ReadonlyArray<DraftComposerAttachment>;
      /** In place of the screen that opened it, as a shared file's landing. */
      readonly replace?: boolean;
    } = {},
  ) => {
    const result = await runAvalonCommand(appAtomRegistry, avalonClient.chatWithAgent, {
      environmentId,
      input: { orgId, agentId },
    });
    if (result._tag !== "Success") return avalonAgentChatProblem(squashAtomCommandFailure(result));
    const { chatId } = result.value;
    const key = readyDraft(environmentId, orgId, chatId, AVALON_BILLS.composer);
    const attachments = options.attachments ?? [];
    if (attachments.length > 0) appendComposerDraftAttachments(key, attachments);
    else appAtomRegistry.set(avalonPickPhotosAtom(key), true);
    const params = { environmentId, orgId, chatId };
    if (options.replace === true) navigation.dispatch(StackActions.replace("AvalonChat", params));
    else navigation.navigate("AvalonChat", params);
    return null;
  };
}
