import {
  createAvalonConnectionActions,
  avalonSignInAnswer,
  avalonSignInScheme,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import {
  AVALON_SIGN_IN_APP_RETURN_URL,
  AVALON_SIGN_IN_RETURN_BY_SCHEME,
  type AvalonConnectionSignInReturn,
} from "@t3tools/contracts/avalonConnections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";
import { useMessages } from "gt-react-native";
import { Platform } from "react-native";

import { useAtomCommand } from "../../../state/use-atom-command";
import { avalonClient } from "../state/avalonClient";

const appScheme = () => {
  const value = Constants.expoConfig?.scheme;
  return avalonSignInScheme(Array.isArray(value) ? value[0] : value, {
    ios: Platform.OS === "ios",
    personalTeam: Constants.expoConfig?.extra?.iosPersonalTeamBuild === true,
  });
};

/**
 * Which app the return page hands the sign-in back to: this build's own scheme. A scheme the
 * page doesn't know gets the page's copy-and-paste fallback.
 */
export const avalonSignInReturn = (): AvalonConnectionSignInReturn => {
  const scheme = appScheme();
  return scheme === undefined ? "web" : AVALON_SIGN_IN_RETURN_BY_SCHEME[scheme];
};

/**
 * Opens the service's sign-in page in the in-app browser and waits for the return page to hand
 * the result back. On iOS the store app's sheet ends at its https return, which only this app can
 * claim; Android's return page names this app's package. `null` when the owner closed it first,
 * or when what came back answers another sign-in than `signInId`.
 */
export async function avalonSignInInApp(
  authorizationUrl: string,
  signInId: string,
): Promise<string | null> {
  const scheme = appScheme();
  const https = Platform.OS === "ios" && scheme === "kin";
  const result = await WebBrowser.openAuthSessionAsync(
    authorizationUrl,
    https ? AVALON_SIGN_IN_APP_RETURN_URL : scheme === undefined ? null : `${scheme}://kin-oauth`,
    https ? { preferUniversalLinks: true } : undefined,
  );
  return avalonSignInAnswer(signInId, result.type === "success" ? result.url : null);
}

/** The owner's connection changes, wired to this environment's commands. */
export function useAvalonConnectionActions(
  environmentId: EnvironmentId,
  orgId: AvalonOrgId,
  refresh: () => void,
) {
  const m = useMessages();
  const add = useAtomCommand(avalonClient.connectionAdd, { reportFailure: false });
  const remove = useAtomCommand(avalonClient.connectionRemove, { reportFailure: false });
  const signInStart = useAtomCommand(avalonClient.connectionSignInStart, { reportFailure: false });
  const signInFinish = useAtomCommand(avalonClient.connectionSignInFinish, {
    reportFailure: false,
  });
  const setSignInClient = useAtomCommand(avalonClient.connectionSetSignInClient, {
    reportFailure: false,
  });
  return createAvalonConnectionActions({
    orgId,
    add: (input) => add({ environmentId, input }),
    remove: (input) => remove({ environmentId, input }),
    signInStart: (input) => signInStart({ environmentId, input }),
    signInFinish: (input) => signInFinish({ environmentId, input }),
    setSignInClient: (input) => setSignInClient({ environmentId, input }),
    refresh,
    resolve: m,
  });
}
