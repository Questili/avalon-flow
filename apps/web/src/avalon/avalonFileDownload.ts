import { createAvalonFileLinkReader } from "@t3tools/client-runtime/avalon/avalonFileLink";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSession } from "../state/session";

/** The address a Files download opens on this connection, or null when it can't be had. */
export const avalonFileDownloadUrl = createAvalonFileLinkReader({
  runtime: connectionAtomRuntime,
  registry: appAtomRegistry,
  preparedConnectionAtom: environmentSession.preparedConnectionValueAtom,
});
