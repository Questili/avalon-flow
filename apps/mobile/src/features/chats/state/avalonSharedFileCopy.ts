import { StackActions, useNavigation } from "@react-navigation/native";
import { msg, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Platform } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { useAvalonPreventRemove } from "../avalonFormNavigation";
import {
  avalonSharedBatchMatches,
  avalonSharedFileHold,
  avalonSharedPayloadLanding,
  avalonSharedFileSystemCopy,
  type AvalonSharedBatch,
} from "./avalonSharedFile";

/** iOS copies a file opened in Avalon into an Inbox (tmp/<bundle>-Inbox, once Documents/Inbox). */
export async function systemInboxes(): Promise<ReadonlyArray<string>> {
  if (Platform.OS !== "ios") return [];
  const [{ Paths }, { applicationId }] = await Promise.all([
    import("expo-file-system"),
    import("expo-application"),
  ]);
  const documents = Paths.document.uri.replace(/\/$/, "");
  const tmp = documents.replace(/Documents$/, "tmp");
  return [`${documents}/Inbox`, ...(applicationId ? [`${tmp}/${applicationId}-Inbox`] : [])];
}

async function releaseBatch(batch: AvalonSharedBatch) {
  try {
    if (Platform.OS === "android") {
      const { getSharedPayloads, clearSharedPayloads } = await import("expo-sharing");
      if (avalonSharedBatchMatches(batch, avalonSharedPayloadLanding(getSharedPayloads())))
        clearSharedPayloads();
      return;
    }
    const inboxes = await systemInboxes();
    const { File } = await import("expo-file-system");
    for (const { uri } of batch.files) {
      if (!avalonSharedFileSystemCopy(uri, inboxes)) continue;
      const file = new File(uri);
      if (file.exists) file.delete();
    }
  } catch (cause) {
    console.warn("Removing a file shared into Avalon failed", cause);
  }
}

/** Back from a destination returns to the choices; Back from the choices asks before discarding. */
export function useAvalonSharedFileExit(
  batch: AvalonSharedBatch,
  returnTo?: { readonly environmentId: string; readonly orgId: string } | undefined,
) {
  const navigation = useNavigation();
  const m = useMessages();
  const forwarded = useRef(false);
  const [hold] = useState(() => avalonSharedFileHold(batch, releaseBatch));
  const forward = () => {
    forwarded.current = true;
  };
  useAvalonPreventRemove(true, ({ data }) => {
    if (forwarded.current) return navigation.dispatch(data.action);
    if (hold.busy()) return;
    if (returnTo !== undefined) {
      forward();
      navigation.dispatch(
        StackActions.replace("AvalonSharedFile", {
          environmentId: returnTo.environmentId,
          orgId: returnTo.orgId,
          batch,
        }),
      );
      return;
    }
    Dialog.alert(m(msg("Discard draft?")), batch.files.map((file) => file.name).join("\n"), [
      { text: m(msg("Cancel")), style: "cancel" },
      {
        text: m(msg({ context: "verb, discards a draft" })`Discard`),
        style: "destructive",
        onPress: () => {
          hold.discard();
          navigation.dispatch(data.action);
        },
      },
    ]);
  });
  return {
    forward,
    active: () => !forwarded.current && navigation.isFocused(),
    save: hold.save,
    saved: () => {
      forward();
      hold.saved();
    },
  };
}
