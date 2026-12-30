import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type * as Atom from "effect/reactivity/Atom";

import type { AvalonModelName } from "../avalonCardPresentation.ts";
import { avalonListedModelName, type AvalonModelProviders } from "../avalonLeadPresentation.ts";

export function makeAvalonModelNameHooks(deps: {
  readonly providersValueAtom: (environmentId: EnvironmentId) => Atom.Atom<AvalonModelProviders>;
}) {
  /** A model id as Settings names it on this environment, or null where it has no name. */
  function useAvalonModelName(environmentId: EnvironmentId): AvalonModelName {
    const providers = useAtomValue(deps.providersValueAtom(environmentId));
    return (model) => avalonListedModelName(model, providers);
  }

  return { useAvalonModelName };
}
