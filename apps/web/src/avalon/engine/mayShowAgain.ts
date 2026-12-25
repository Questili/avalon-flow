import { AVALON_ENGINE_CHANGE_COPY } from "@t3tools/client-runtime/avalon/engine/changeCopy";
import type { AvalonShownAsk } from "@t3tools/client-runtime/avalon/engine/goBack";
import { getMessages } from "gt-react";

import { requestConfirmDialog } from "../../confirmDialog";

export const mayShowAgain: AvalonShownAsk = async (says) => {
  const m = await getMessages();
  const ask = [m(AVALON_ENGINE_CHANGE_COPY.goBackAnyway), ...says].join("\n");
  return (await requestConfirmDialog(ask)) ?? false;
};
