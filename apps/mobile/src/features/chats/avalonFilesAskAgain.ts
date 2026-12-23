import { AVALON_FILES, avalonFilesAgainTitle } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { M } from "gt-react-native";
import { Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";

/** Whether an upload is the next version of their own file of that name; null when they cancel. */
export const avalonFilesAskAgain = (names: ReadonlyArray<string>, m: M) =>
  new Promise<"version" | "beside" | null>((answer) => {
    const version = {
      text: m(AVALON_FILES.newVersion),
      isPreferred: true,
      onPress: () => answer("version"),
    };
    const beside = { text: m(AVALON_FILES.keepBoth), onPress: () => answer("beside") };
    const cancel = {
      text: m(AVALON_FILES.cancel),
      style: "cancel" as const,
      onPress: () => answer(null),
    };
    // The main choice is first on iOS and the last action on Android, as on a move that asks.
    Dialog.alert(
      avalonFilesAgainTitle(names, m),
      m(AVALON_FILES.againDetail),
      [cancel, ...(Platform.OS === "ios" ? [version, beside] : [beside, version])],
      { cancelable: true, onDismiss: () => answer(null) },
    );
  });
