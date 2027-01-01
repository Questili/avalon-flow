import { avalonRetryText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_TAP_FAILED } from "@t3tools/client-runtime/avalon/react/avalonTap";
import { useMessages } from "gt-react";

import { namedClipboardTarget, useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { toastAvalonProblem } from "./avalonUndoToast";

/** `useCopyToClipboard` for a Copy button with no place of its own to say it couldn't. */
export function useAvalonCopy(what?: string) {
  const m = useMessages();
  return useCopyToClipboard({
    ...(what === undefined ? {} : { target: namedClipboardTarget(what) }),
    onError: () => toastAvalonProblem(avalonRetryText(m(AVALON_TAP_FAILED.copy), m)),
  });
}
