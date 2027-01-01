import { avalonRetryText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_TAP_FAILED } from "@t3tools/client-runtime/avalon/react/avalonTap";
import { getMessages, type Msg } from "gt-react-native";
import { Linking, Platform, Share, type ShareContent } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { avalonHaptics } from "../avalonHaptics";
import { avalonShareConfirmsSave } from "../avalonLeaveGuards";

// iOS stacks alerts, so a quick second press would leave the same one to close again.
const SAME_PRESS_MS = 1_000;
let last = { problem: "", at: 0 };

/** Says a press didn't happen, where nothing else on screen does. */
export function sayAvalonProblem(problem: string): void {
  const at = Date.now();
  const again = problem === last.problem && at - last.at < SAME_PRESS_MS;
  last = { problem, at };
  if (again) return;
  avalonHaptics.error();
  Dialog.alert(problem);
}

const say = async (failed: string | Msg) => sayAvalonProblem((await getMessages())(failed));
const sayRetry = async (failed: string | Msg) => {
  const m = await getMessages();
  sayAvalonProblem(avalonRetryText(m(failed), m));
};

/** Copies, or says it couldn't; `what` names it in the log. */
export async function avalonCopy(text: string, what: string): Promise<boolean> {
  const copied = await tryCopyTextWithHaptic(text, { target: what });
  if (!copied) await sayRetry(AVALON_TAP_FAILED.copy);
  return copied;
}

// iOS reports an app in the sheet that was closed unsent as an error: NSUserCancelledError.
const closedUnsent = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === "ENSCOCOAERRORDOMAIN3072";

/**
 * Opens the share sheet, or says it couldn't. True once what was shared is surely kept somewhere;
 * closing the sheet without sending says nothing.
 */
export async function avalonShare(content: ShareContent, failed: string | Msg): Promise<boolean> {
  try {
    const outcome = await Share.share(content);
    return avalonShareConfirmsSave({
      platformOs: Platform.OS,
      action: outcome?.action,
      dismissedAction: Share.dismissedAction,
    });
  } catch (error) {
    if (!closedUnsent(error)) await say(failed);
    return false;
  }
}

/** Opens this app's page in the phone's Settings, or says it couldn't. */
export async function avalonOpenSettings(): Promise<void> {
  try {
    await Linking.openSettings();
  } catch {
    await say(AVALON_TAP_FAILED.settings);
  }
}

/** Opens a link outside the app, or says it couldn't: `failed`, where trying again won't help. */
export async function avalonOpenLink(url: string, failed?: string | Msg): Promise<void> {
  if (await tryOpenExternalUrl(url)) return;
  await (failed === undefined ? sayRetry(AVALON_TAP_FAILED.link) : say(failed));
}
