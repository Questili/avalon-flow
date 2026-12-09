import { useAtomValue } from "@effect/atom-react";
import {
  createUsageAtoms,
  deriveUsageViewState,
  refreshUsage,
  translateUsageStatusErrors,
  usageWindowKey,
  type EnvironmentUsageStatus,
} from "@t3tools/client-runtime/state/usage";
import {
  AuthDiagnosticsReadScope,
  type EnvironmentId,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { useMemo } from "react";

import { useMessages } from "../i18n/messages.ts";
import { environmentPresentations } from "./environments.ts";
import { appAtomRegistry } from "./registry.ts";
import { environmentSession, readEnvironmentScope, serverEnvironment } from "./server.ts";

export type { EnvironmentUsageStatus };

const { usageByWindowAtom } = createUsageAtoms({
  presentations: environmentPresentations,
  session: environmentSession,
  server: serverEnvironment,
  labelPrefix: "nitro:usage",
});

export interface UsageView {
  readonly merged: MergedUsage;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly isPending: boolean;
  readonly isPartial: boolean;
  readonly refresh: (input?: UsageSummaryInput) => Promise<void>;
}

/** Usage for `input` from every selected environment, merged like the other clients. */
export function useUsage(
  input: UsageSummaryInput,
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null,
): UsageView {
  const windowKey = usageWindowKey(input);
  const messages = useMessages();
  const markedEnvironments = useAtomValue(usageByWindowAtom(windowKey));
  const environments = useMemo(
    () => translateUsageStatusErrors(markedEnvironments, messages),
    [markedEnvironments, messages],
  );
  const { selectedEnvironments, merged, isPending, isPartial, refreshableEnvironmentIds } = useMemo(
    () => deriveUsageViewState({ environments, selectedEnvironmentIds }),
    [environments, selectedEnvironmentIds],
  );

  const refresh = (nextInput?: UsageSummaryInput) =>
    refreshUsage({
      registry: appAtomRegistry,
      server: serverEnvironment,
      presentations: environmentPresentations,
      environmentIds: refreshableEnvironmentIds.filter((environmentId) =>
        readEnvironmentScope(environmentId, AuthDiagnosticsReadScope),
      ),
      input: nextInput ?? (JSON.parse(windowKey) as UsageSummaryInput),
    });

  return {
    merged,
    environments,
    selectedEnvironments,
    isPending,
    isPartial,
    refresh,
  };
}
