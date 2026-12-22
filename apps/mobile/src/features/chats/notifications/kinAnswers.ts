import { kinSessionEnds } from "@t3tools/client-runtime/kin/kinSessionEnd";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentAuthorizationError,
  KinChatError,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { getMessages } from "gt-react-native";
import { AppState } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { kinClient } from "../state/kinClient";
import { kinDeviceFile } from "../state/kinDeviceFile";
import { kinHostAtom } from "../state/useKinHost";
import { createKinAnswerDelivery, type KinAnswerOutcome } from "./kinAnswerDelivery";
import { kinRefusedActionAlert } from "./kinPushPayload";
import { kinPushHost } from "./kinPushRegistration";

const isKinChatError = Schema.is(KinChatError);
// Anything else (a dropped socket) got no answer.
const isRefusal = Schema.is(Schema.Union([KinChatError, EnvironmentAuthorizationError]));

// The usual host while another stands in, so a tap on its push waits for it instead of dropping.
const kinHostEnvironment = () => {
  const host = appAtomRegistry.get(kinHostAtom);
  return host._tag === "host" ? (host.standInFor ?? host.environmentId) : null;
};

export const isConnected = (environmentId: EnvironmentId) =>
  appAtomRegistry.get(environmentPresentations.presentationsAtom).get(environmentId)?.connection
    .phase === "connected";

const answerOutcome = (failure: unknown): KinAnswerOutcome => {
  if (!isRefusal(failure)) return { _tag: "offline" };
  // Kin restarting, or a phone the host wants updated first, takes it later. The host uses the same
  // reason for what the person must fix first, such as a mail sign-in, and those words are told.
  const waits = isKinChatError(failure)
    ? failure.reason === "unavailable" && /\bunavailable\b/.test(failure.message)
    : failure.appTooOld === true;
  return waits ? { _tag: "offline" } : { _tag: "refused", failure };
};

/** Answers tapped on a notification that the host doesn't have yet. */
export const kinAnswers = createKinAnswerDelivery({
  registry: appAtomRegistry,
  storage: kinDeviceFile("kin-answers.json"),
  host: kinHostEnvironment,
  // A connected socket alone doesn't tell us who rejoined. The live directory does, after the
  // identity sweep has discarded the former person's answers.
  ready: (environmentId) =>
    kinPushHost(appAtomRegistry.get(kinHostAtom))?.environmentId === environmentId &&
    isConnected(environmentId),
  act: async ({ environmentId, input }) => {
    const result = await runAtomCommand(
      appAtomRegistry,
      kinClient.widgetAction,
      { environmentId, input },
      { reportFailure: false },
    );
    return result._tag === "Success"
      ? { _tag: "posted" }
      : answerOutcome(squashAtomCommandFailure(result));
  },
  tell: (answer, failure) =>
    void getMessages().then((m) => {
      const alert = kinRefusedActionAlert(answer.input.actionId, failure, m);
      Dialog.alert(alert.title, alert.message);
    }),
  isForeground: () => AppState.currentState === "active",
});

// Whoever joins next never sends what the last person answered.
kinSessionEnds.register({
  name: "answers",
  evict: ({ orgId, reason }) =>
    reason === "session_lapsed" ? undefined : kinAnswers.clearEnvironment(orgId),
});

/** Sends what waits, from this run or an earlier one, whenever the host is ready. */
export function followKinAnswers(): () => void {
  const changed = () => void kinAnswers.hostChanged();
  const disposers = [
    appAtomRegistry.subscribe(environmentPresentations.presentationsAtom, changed),
    appAtomRegistry.subscribe(kinHostAtom, changed),
  ];
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") void kinAnswers.resume();
    else kinAnswers.pause();
  });
  changed();
  return () => {
    for (const dispose of disposers) dispose();
    appState.remove();
    kinAnswers.pause();
  };
}
