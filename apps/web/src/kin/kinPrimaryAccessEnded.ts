import { AsyncResult, Atom } from "effect/reactivity";

import { kinAccessEnded } from "@t3tools/client-runtime/kin/kinJoin";
import { environmentCatalog } from "../connection/catalog";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { kinClient } from "./kinClient";

/** This browser's host, once its inbox says the host ended the session; null otherwise. */
export const kinPrimaryAccessEndedAtom = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const inbox = get(kinClient.inbox({ environmentId, input: {} }));
  return AsyncResult.getOrElse(inbox, () => null)?.access === "ended" ? environmentId : null;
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
