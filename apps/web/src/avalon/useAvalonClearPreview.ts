import type { AvalonChatId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  AVALON_CLEAR_CHAT_DONE,
  avalonClearChatKept,
} from "@t3tools/client-runtime/avalon/avalonClearChat";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import { toastManager } from "../components/ui/toast";
import { useAtomCommand } from "../state/use-atom-command";
import { avalonClient } from "./avalonClient";

/** What clearing this chat would leave, asked as its confirm opens. */
export function useAvalonClearPreview(environmentId: EnvironmentId, chatId: AvalonChatId) {
  const preview = useAtomCommand(avalonClient.clearPreview, { reportFailure: false });
  const [kept, setKept] = useState<number | undefined>(undefined);
  const ask = () => {
    setKept(undefined);
    void preview({ environmentId, input: { chatId, preview: true } }).then((result) => {
      if (AsyncResult.isSuccess(result)) setKept(result.value.keptFiles);
    });
  };
  return { kept, ask };
}

/** After a clear: the files a doc kept, if any. The emptied chat says the rest. */
export function announceAvalonClearKept(keptFiles: number | undefined) {
  const kept = avalonClearChatKept(keptFiles);
  if (kept !== null)
    toastManager.add({ type: "success", title: AVALON_CLEAR_CHAT_DONE, description: kept });
}
