import { kinJoinReadProblem } from "@t3tools/client-runtime/kin/kinJoin";
import { inspectKinJoinLink } from "@t3tools/shared/kinJoinLink";
import { StackActions } from "@react-navigation/native";
import type { GT } from "gt-react-native";

import { m } from "../../i18n/messages";
import { KIN_ONLY } from "../../lib/kinOnly";

/** What a Kin-only app changes on T3's add-environment screen; null in every other app. */
export const kinOnlyConnectCopy = (gt: GT) =>
  KIN_ONLY
    ? {
        title: gt`Connect my computer`,
        action: gt`Connect`,
        caption: gt`Computer pairing QR code`,
        footer: gt`On your computer, open Settings → Sharing & access → Authorized clients to get the address and pairing code.`,
      }
    : null;

/**
 * Hands a teammate's join link to the join screen instead of spending it in the pairing form. That
 * screen joins a new team at once and asks first only where this phone already stands with it.
 * False when the text is not a join link; one it can't use goes to `refuse`, or is thrown.
 */
export function openJoinLink(
  navigation: { readonly dispatch: (action: ReturnType<typeof StackActions.replace>) => void },
  text: string,
  refuse: (problem: string) => void = (problem) => {
    throw new Error(problem);
  },
): boolean {
  const read = inspectKinJoinLink(text);
  if (read._tag === "NotALink") return false;
  if (read._tag !== "Link") refuse(m(kinJoinReadProblem(read._tag)));
  else navigation.dispatch(StackActions.replace("KinJoin", { link: read.url }));
  return true;
}
