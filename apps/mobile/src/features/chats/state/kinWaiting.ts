import { createKinWaiting } from "@t3tools/client-runtime/kin/kinWaitingStore";

import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { kinDeviceFile } from "./kinDeviceFile";

/** Messages waiting for an agent's reply, in this phone's app files only. */
export const kinWaiting = createKinWaiting({
  registry: appAtomRegistry,
  storage: kinDeviceFile("kin-waiting.json"),
  // A relaunch is a new session: what waited reads as held.
  session: uuidv4(),
  makeId: uuidv4,
});
