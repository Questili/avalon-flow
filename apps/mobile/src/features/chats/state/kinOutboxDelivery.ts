import type { EnvironmentId } from "@t3tools/contracts";
import { AppState } from "react-native";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { kinClient } from "./kinClient";
import { kinDeviceFile } from "./kinDeviceFile";
import { kinWaiting } from "./kinWaiting";
import { createKinOutboxDelivery } from "@t3tools/client-runtime/kin/kinOutboxDelivery";

const delivery = createKinOutboxDelivery({
  runtime: connectionAtomRuntime,
  registry: appAtomRegistry,
  kinClient,
  presentationsAtom: environmentPresentations.presentationsAtom,
  storage: kinDeviceFile("kin-outbox.json"),
  makeId: uuidv4,
  isForeground: () => AppState.currentState === "active",
});
export const { kinOutbox } = delivery;
const { retry } = delivery;

/** Delivers waiting sends for every connected environment, retrying with backoff. */
export const deliverKinOutbox = (): Promise<void> => retry.run();

/** The environment was removed; drop its unsent messages from memory and disk. */
export const clearKinOutboxEnvironment = (environmentId: EnvironmentId): Promise<void> =>
  kinOutbox.clearEnvironment(environmentId);

/** The host said who this session is; `changed` when the device cache saw another person. */
export const syncKinOutboxIdentity = (
  environmentId: EnvironmentId,
  identity: string | null,
  changed: boolean,
): Promise<void> =>
  Promise.all([
    kinOutbox.syncIdentity(environmentId, identity, changed),
    kinWaiting.keepPerson(environmentId, identity),
  ]).then(() => undefined);

/** Loads the persisted outbox and sends it whenever a host comes back or the app wakes. */
export function startKinOutbox(): () => void {
  const unsubscribe = delivery.followSessions();
  const appState = AppState.addEventListener("change", (state) => {
    if (state === "active") void retry.resume();
    else retry.pause();
  });
  return () => {
    unsubscribe();
    appState.remove();
    retry.pause();
  };
}
