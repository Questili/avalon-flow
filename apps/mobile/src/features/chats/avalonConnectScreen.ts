import { translatableError } from "@t3tools/client-runtime/errors";
import { avalonJoinReadProblem } from "@t3tools/client-runtime/avalon/avalonJoin";
import { inspectAvalonJoinLink } from "@t3tools/shared/avalonJoinLink";
import { StackActions } from "@react-navigation/native";
import type { GT } from "gt-react-native";

import { AVALON_ONLY } from "../../lib/avalonOnly";

/** What an Avalon-only app changes on T3's add-environment screen; null in every other app. */
export const avalonOnlyConnectCopy = (gt: GT) =>
  AVALON_ONLY
    ? {
        title: gt`Enter pairing code`,
        action: gt`Connect`,
        caption: gt`Workspace pairing QR code`,
        footer: gt`In Avalon Flow on your computer, open Settings → Devices & sign-in and choose Link a device. Then scan the QR code, or paste the link under Address.`,
      }
    : null;

/**
 * Hands a teammate's join link to the join screen instead of spending it in the pairing form. That
 * screen shows the host the link names and spends it only when the person presses Join.
 * False when the text is not a join link; one it can't use goes to `refuse`, or is thrown, as an
 * error whose words `errorDisplayMessage` shows in the reader's language.
 */
export function openJoinLink(
  navigation: { readonly dispatch: (action: ReturnType<typeof StackActions.replace>) => void },
  text: string,
  refuse: (problem: Error) => void = (problem) => {
    throw problem;
  },
): boolean {
  const read = inspectAvalonJoinLink(text);
  if (read._tag === "NotALink") return false;
  if (read._tag !== "Link") refuse(translatableError(avalonJoinReadProblem(read._tag)));
  else navigation.dispatch(StackActions.replace("AvalonJoin", { link: read.url }));
  return true;
}
