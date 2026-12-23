import { KIN_FILES, kinFilesAgainTitle } from "@t3tools/client-runtime/kin/kinFiles";
import type { M } from "gt-react-native";
import { Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";

/** Whether an upload is the next version of their own file of that name; null when they cancel. */
export const kinFilesAskAgain = (names: ReadonlyArray<string>, m: M) =>
  new Promise<"version" | "beside" | null>((answer) => {
    const version = {
      text: m(KIN_FILES.newVersion),
      isPreferred: true,
      onPress: () => answer("version"),
    };
    const beside = { text: m(KIN_FILES.keepBoth), onPress: () => answer("beside") };
    const cancel = {
      text: m(KIN_FILES.cancel),
      style: "cancel" as const,
      onPress: () => answer(null),
    };
    // The main choice is first on iOS and the last action on Android, as on a move that asks.
    Dialog.alert(
      kinFilesAgainTitle(names, m),
      m(KIN_FILES.againDetail),
      [cancel, ...(Platform.OS === "ios" ? [version, beside] : [beside, version])],
      { cancelable: true, onDismiss: () => answer(null) },
    );
  });
