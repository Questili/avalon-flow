import { AVALON_ENGINE_CHANGE_COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import type { AvalonShownAsk } from "@t3tools/client-runtime/avalon/engine/goBack";
import { getMessages } from "gt-react-native";

import * as Dialog from "../../../../components/ui/Dialog";

export const mayShowAgain: AvalonShownAsk = async (says) => {
  const m = await getMessages();
  return new Promise((resolve) => {
    void Dialog.confirm({
      title: m(AVALON_ENGINE_CHANGE_COPY.goBackAnyway),
      message: says.join("\n"),
      confirmText: m(AVALON_ENGINE_CHANGE_COPY.goOn),
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
};
