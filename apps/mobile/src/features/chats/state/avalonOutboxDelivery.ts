import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AppState } from "react-native";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { avalonClient } from "./avalonClient";
import { avalonDeviceFile } from "./avalonDeviceFile";
import { avalonWaiting } from "./avalonWaiting";
import { createAvalonOutboxDelivery } from "@t3tools/client-runtime/avalon/avalonOutboxDelivery";

const delivery = createAvalonOutboxDelivery({
  runtime: connectionAtomRuntime,
  registry: appAtomRegistry,
  avalonClient,
  presentationsAtom: environmentPresentations.presentationsAtom,
  storage: avalonDeviceFile("kin-outbox.json"),
  makeId: uuidv4,
  isForeground: () => AppState.currentState === "active",
});
export const { avalonOutbox } = delivery;
const { retry } = delivery;

/** Delivers waiting sends for every connected environment, retrying with backoff. */
export const deliverAvalonOutbox = (): Promise<void> => retry.run();

/** The environment was removed; drop its unsent messages from memory and disk. */
export const clearAvalonOutboxEnvironment = (environmentId: EnvironmentId): Promise<void> =>
  avalonOutbox.clearEnvironment(environmentId);

/** The host said who this session is; `changed` when the device cache saw another person. */
export const syncAvalonOutboxIdentity = (
  environmentId: EnvironmentId,
  identity: string | null,
  changed: boolean,
): Promise<void> =>
  Promise.all([
    avalonOutbox.syncIdentity(environmentId, identity, changed),
    avalonWaiting.keepPerson(environmentId, identity),
  ]).then(() => undefined);

/** Loads the persisted outbox and sends it whenever a host comes back or the app wakes. */
export function startAvalonOutbox(): () => void {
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
