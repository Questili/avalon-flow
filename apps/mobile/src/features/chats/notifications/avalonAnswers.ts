import { avalonSessionEnds } from "@t3tools/client-runtime/avalon/avalonSessionEnd";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { getMessages } from "gt-react-native";
import { AppState } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { avalonClient } from "../state/avalonClient";
import { avalonDeviceFile } from "../state/avalonDeviceFile";
import { avalonHostAtom } from "../state/useAvalonHost";
import { createAvalonAnswerDelivery, type AvalonAnswerOutcome } from "./avalonAnswerDelivery";
import { avalonRefusedActionAlert } from "./avalonPushPayload";
import { avalonPushHost } from "./avalonPushRegistration";

const isAvalonChatError = Schema.is(AvalonChatError);
// Anything else (a dropped socket) got no answer.
const isRefusal = Schema.is(Schema.Union([AvalonChatError, EnvironmentAuthorizationError]));

// The usual host while another stands in, so a tap on its push waits for it instead of dropping.
const avalonHostEnvironment = () => {
  const host = appAtomRegistry.get(avalonHostAtom);
  return host._tag === "host" ? (host.standInFor ?? host.environmentId) : null;
};

export const isConnected = (environmentId: EnvironmentId) =>
  appAtomRegistry.get(environmentPresentations.presentationsAtom).get(environmentId)?.connection
    .phase === "connected";

const answerOutcome = (failure: unknown): AvalonAnswerOutcome => {
  if (!isRefusal(failure)) return { _tag: "offline" };
  // Avalon restarting, or a phone the host wants updated first, takes it later. The host uses the same
  // reason for what the person must fix first, such as a mail sign-in, and those words are told.
  const waits = isAvalonChatError(failure)
    ? failure.reason === "unavailable" && /\bunavailable\b/.test(failure.message)
    : failure.appTooOld === true;
  return waits ? { _tag: "offline" } : { _tag: "refused", failure };
};

/** Answers tapped on a notification that the host doesn't have yet. */
export const avalonAnswers = createAvalonAnswerDelivery({
  registry: appAtomRegistry,
  storage: avalonDeviceFile("kin-answers.json"),
  host: avalonHostEnvironment,
  // A connected socket alone doesn't tell us who rejoined. The live directory does, after the
  // identity sweep has discarded the former person's answers.
  ready: (environmentId) =>
    avalonPushHost(appAtomRegistry.get(avalonHostAtom))?.environmentId === environmentId &&
    isConnected(environmentId),
  act: async ({ environmentId, input }) => {
    const result = await runAtomCommand(
      appAtomRegistry,
      avalonClient.widgetAction,
      { environmentId, input },
      { reportFailure: false },
    );
    return result._tag === "Success"
      ? { _tag: "posted" }
      : answerOutcome(squashAtomCommandFailure(result));
  },
  tell: (answer, failure) =>
    void getMessages().then((m) => {
      const alert = avalonRefusedActionAlert(answer.input.actionId, failure, m);
      Dialog.alert(alert.title, alert.message);
    }),
  isForeground: () => AppState.currentState === "active",
});

// Whoever joins next never sends what the last person answered.
avalonSessionEnds.register({
  name: "answers",
  evict: ({ orgId, reason }) =>
    reason === "session_lapsed" ? undefined : avalonAnswers.clearEnvironment(orgId),
});

/** Sends what waits, from this run or an earlier one, whenever the host is ready. */
export function followAvalonAnswers(): () => void {
  const changed = () => void avalonAnswers.hostChanged();
  const disposers = [
    appAtomRegistry.subscribe(environmentPresentations.presentationsAtom, changed),
    appAtomRegistry.subscribe(avalonHostAtom, changed),
  ];
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") void avalonAnswers.resume();
    else avalonAnswers.pause();
  });
  changed();
  return () => {
    for (const dispose of disposers) dispose();
    appState.remove();
    avalonAnswers.pause();
  };
}
