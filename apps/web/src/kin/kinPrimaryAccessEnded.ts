import { AsyncResult, Atom } from "effect/reactivity";

import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { kinClient } from "./kinClient";

/** This browser's host, once its inbox says the host ended the session; null otherwise. */
export const kinPrimaryAccessEndedAtom = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const inbox = get(kinClient.inbox({ environmentId, input: {} }));
  return AsyncResult.getOrElse(inbox, () => null)?.access === "ended" ? environmentId : null;
});
