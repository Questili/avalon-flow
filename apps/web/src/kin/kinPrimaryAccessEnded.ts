import { AsyncResult, Atom } from "effect/reactivity";

import { kinAccessEnded } from "@t3tools/client-runtime/kin/kinJoin";
import { environmentCatalog } from "../connection/catalog";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { kinClient } from "./kinClient";

/**
 * This browser's host, once its inbox says the host ended the session or the host refuses this
 * browser's own credential (signed out in another tab, or removed from another device); null
 * otherwise.
 */
export const kinPrimaryAccessEndedAtom = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const connection = AsyncResult.getOrElse(
    get(environmentCatalog.stateAtom(environmentId)),
    () => null,
  );
  if (kinAccessEnded(connection)) return environmentId;
  const inbox = get(kinClient.inbox({ environmentId, input: {} }));
  return AsyncResult.getOrElse(inbox, () => null)?.access === "ended" ? environmentId : null;
});

/**
 * This browser's host while its connection is down after having been up, else null. A dropped
 * socket can mean the host ended this browser's session, which only asking it can tell.
 */
export const kinPrimaryDroppedAtom = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const phase = AsyncResult.getOrElse(
    get(environmentCatalog.stateAtom(environmentId)),
    () => null,
  )?.phase;
  return phase === "backoff" || phase === "offline" || phase === "blocked" ? environmentId : null;
});

/** Secondary hosts can reject a credential without this window ever opening their inbox. */
export const kinEndedEnvironmentsAtom = Atom.make((get) => {
  const primary = get(kinPrimaryAccessEndedAtom);
  const ended = new Set(primary === null ? [] : [primary]);
  for (const id of get(environmentCatalog.catalogValueAtom).entries.keys()) {
    const state = AsyncResult.getOrElse(get(environmentCatalog.stateAtom(id)), () => null);
    if (kinAccessEnded(state)) ended.add(id);
  }
  return ended;
});
