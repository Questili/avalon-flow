import type { EnvironmentId } from "@t3tools/contracts";
import { AppState } from "react-native";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { writeFileAtomically } from "../../../lib/atomic-file";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentPresentations } from "../../../state/presentation";
import { avalonClient } from "./avalonClient";
import { avalonWaiting } from "./avalonWaiting";
import type { AvalonOutboxStorage } from "@t3tools/client-runtime/avalon/avalonOutbox";
import { createAvalonOutboxDelivery } from "@t3tools/client-runtime/avalon/avalonOutboxDelivery";

const OUTBOX_FILE = "avalon-outbox.json";

async function outboxFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, OUTBOX_FILE);
}

const fileStorage: AvalonOutboxStorage = {
  load: async () => {
    const file = await outboxFile();
    return file.exists ? await file.text() : null;
  },
  save: async (payload) => writeFileAtomically(await outboxFile(), payload),
};

const delivery = createAvalonOutboxDelivery({
  runtime: connectionAtomRuntime,
  registry: appAtomRegistry,
  avalonClient,
  presentationsAtom: environmentPresentations.presentationsAtom,
  storage: fileStorage,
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
