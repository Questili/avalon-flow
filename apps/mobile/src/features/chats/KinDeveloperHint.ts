import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  KIN_DEVELOPER_PANEL_COPY as PANEL,
  kinDeveloperChatHints,
  kinDeveloperHint,
} from "@t3tools/client-runtime/kin/kinDeveloper";
import type { EnvironmentId, KinChatId, KinMessage, KinPresence } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { kinClient } from "./state/kinClient";
import { useKinDeveloperOn } from "./state/kinDeveloper";

/** The chat a long-pressed message sits in, as the developer row needs it. */
export interface KinDeveloperSheetChat {
  readonly chatId: KinChatId;
  readonly messages: ReadonlyArray<KinMessage>;
  readonly presence: ReadonlyArray<KinPresence>;
  readonly connected: boolean;
}

const noPermission = Atom.make(false);

/**
 * The long-press sheet's developer row: a finished reply's turn, or a message that got no reply.
 * Mounted only with the sheet open; with developer mode off it reads nothing from the host.
 */
export function useKinDeveloperSheetRow(
  environmentId: EnvironmentId,
  message: KinMessage,
  chat: KinDeveloperSheetChat,
): { readonly label: string; readonly onPress: () => void } | null {
  const navigation = useNavigation();
  const on = useKinDeveloperOn();
  const permitted = useAtomValue(
    on ? kinClient.blocksTopRead.permissionAtom(environmentId) : noPermission,
  );
  if (!permitted) return null;
  const hint = kinDeveloperHint(message, kinDeveloperChatHints(chat.messages, chat));
  if (hint === null) return null;
  return {
    label: hint.wakeupId === null ? PANEL.messageHint : PANEL.turnHint,
    onPress: () =>
      navigation.navigate("KinDeveloper", {
        environmentId,
        orgId: message.orgId,
        chatId: chat.chatId,
        ...(hint.wakeupId === null ? { messageId: hint.messageId } : { wakeupId: hint.wakeupId }),
      }),
  };
}
