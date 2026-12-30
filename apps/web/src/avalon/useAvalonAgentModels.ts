import { useAtomValue } from "@effect/atom-react";
import { avalonWithMediumEffort } from "@t3tools/client-runtime/avalon/avalonAgentPage";
import { avalonLeadAccounts } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";

import { useEnvironmentSettings } from "../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../modelSelection";
import { providerInstanceEntriesFor } from "../providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../state/server";

/** The models this server really offers that agents may run on: signed-in Claude, and signed-in Codex when allowed. */
export function useAvalonAgentModels(environmentId: EnvironmentId) {
  const settings = useEnvironmentSettings(environmentId);
  const snapshot = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const accounts = avalonLeadAccounts(snapshot, settings.avalonNonClaudeAgents);
  const providers = snapshot ?? EMPTY_SERVER_PROVIDERS;
  const instanceEntries = providerInstanceEntriesFor(providers, settings, null).filter(
    (entry) => entry.enabled && entry.isAvailable && accounts.signedIn.has(entry.instanceId),
  );
  const modelOptionsByInstance = getCustomModelOptionsByInstance(settings, providers);
  const offered = instanceEntries.flatMap((entry) =>
    (modelOptionsByInstance.get(entry.instanceId) ?? []).map((model): ModelSelection => ({
      instanceId: entry.instanceId,
      model: model.slug,
    })),
  );
  const withMediumEffort = (selection: ModelSelection) =>
    avalonWithMediumEffort(
      selection,
      instanceEntries.find((one) => one.instanceId === selection.instanceId)?.models ?? [],
    );
  return {
    checking: accounts.checking,
    providers,
    instanceEntries,
    modelOptionsByInstance,
    offered,
    withMediumEffort,
  };
}
