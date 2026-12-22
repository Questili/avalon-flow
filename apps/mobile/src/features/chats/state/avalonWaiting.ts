import { createAvalonWaiting } from "@t3tools/client-runtime/avalon/avalonWaitingStore";

import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { avalonDeviceFile } from "./avalonDeviceFile";

/** Messages waiting for an agent's reply, in this phone's app files only. */
export const avalonWaiting = createAvalonWaiting({
  registry: appAtomRegistry,
  storage: avalonDeviceFile("avalon-waiting.json"),
  // A relaunch is a new session: what waited reads as held.
  session: uuidv4(),
  makeId: uuidv4,
});
