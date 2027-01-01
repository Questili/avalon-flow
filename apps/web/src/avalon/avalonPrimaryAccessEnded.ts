import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { avalonAccessEnded } from "@t3tools/client-runtime/avalon/avalonJoin";
import { environmentCatalog } from "../connection/catalog";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { avalonClient } from "./avalonClient";

/**
 * This browser's host, once its inbox says the host ended the session or the host refuses this
 * browser's own credential (signed out in another tab, or removed from another device); null
 * otherwise.
 */
export const avalonPrimaryAccessEndedAtom = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const connection = AsyncResult.getOrElse(
    get(environmentCatalog.stateAtom(environmentId)),
    () => null,
  );
  if (avalonAccessEnded(connection)) return environmentId;
  const inbox = get(avalonClient.inbox({ environmentId, input: {} }));
  return AsyncResult.getOrElse(inbox, () => null)?.access === "ended" ? environmentId : null;
});

/**
 * Set once the host names someone else than this page opened as: another tab switched who uses this
 * browser, so nothing on the page is the signed-in person's.
 */
export const avalonPrimaryPersonChangedAtom = Atom.make(false).pipe(Atom.keepAlive);

/**
 * This browser's host while its connection is down after having been up, else null. A dropped
 * socket can mean the host ended this browser's session, which only asking it can tell.
 */
export const avalonPrimaryDroppedAtom = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const phase = AsyncResult.getOrElse(
    get(environmentCatalog.stateAtom(environmentId)),
    () => null,
  )?.phase;
  return phase === "backoff" || phase === "offline" || phase === "blocked" ? environmentId : null;
});

/** Secondary hosts can reject a credential without this window ever opening their inbox. */
export const avalonEndedEnvironmentsAtom = Atom.make((get) => {
  const primary = get(avalonPrimaryAccessEndedAtom);
  const ended = new Set(primary === null ? [] : [primary]);
  for (const id of get(environmentCatalog.catalogValueAtom).entries.keys()) {
    const state = AsyncResult.getOrElse(get(environmentCatalog.stateAtom(id)), () => null);
    if (avalonAccessEnded(state)) ended.add(id);
  }
  return ended;
});
