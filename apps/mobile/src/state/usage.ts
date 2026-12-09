import {
  AuthDiagnosticsReadScope,
  type EnvironmentId,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import {
  createUsageAtoms,
  deriveUsageViewState,
  refreshUsage,
  translateUsageStatusErrors,
  usageWindowKey,
  type EnvironmentUsageStatus,
} from "@t3tools/client-runtime/state/usage";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { useMessages } from "gt-react-native";
import { use, useCallback, useMemo } from "react";

import { useAtomValueWhileVisible } from "../features/home/home-route-visibility";
import { NativeWorkspaceTabActivityContext } from "../native/v5-workspace-context";
import { appAtomRegistry } from "./atom-registry";
import { environmentPresentations } from "./presentation";
import { serverEnvironment } from "./server";
import { environmentSession, readEnvironmentScope } from "./session";

export type { EnvironmentUsageStatus };

const { usageByWindowAtom, usageEnvironmentsAtom } = createUsageAtoms({
  presentations: environmentPresentations,
  session: environmentSession,
  server: serverEnvironment,
  labelPrefix: "mobile-usage",
});

export interface UsageView {
  readonly merged: MergedUsage;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly isPending: boolean;
  readonly isPartial: boolean;
  readonly refresh: (input?: UsageSummaryInput) => Promise<void>;
}

export function useUsage(
  input: UsageSummaryInput,
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null = null,
  /** Off, it lists the environments without loading their usage. */
  load = true,
): UsageView {
  const windowKey = useMemo(
    () =>
      usageWindowKey({
        sinceDay: input.sinceDay,
        untilDay: input.untilDay,
        timeZone: input.timeZone,
        resolution: input.resolution,
        sinceTime: input.sinceTime,
        untilTime: input.untilTime,
      }),
    [
      input.sinceDay,
      input.untilDay,
      input.timeZone,
      input.resolution,
      input.sinceTime,
      input.untilTime,
    ],
  );
  const messages = useMessages();
  // Reads each environment's config, which every provider check rewrites; a retained, hidden
  // Usage tab holds its last value until shown.
  const markedEnvironments = useAtomValueWhileVisible(
    load ? usageByWindowAtom(windowKey) : usageEnvironmentsAtom,
    use(NativeWorkspaceTabActivityContext)?.active ?? true,
  );
  const environments = useMemo(
    () => translateUsageStatusErrors(markedEnvironments, messages),
    [markedEnvironments, messages],
  );
  const { selectedEnvironments, merged, isPending, isPartial, refreshableEnvironmentIds } = useMemo(
    () => deriveUsageViewState({ environments, selectedEnvironmentIds }),
    [environments, selectedEnvironmentIds],
  );

  const refresh = useCallback(
    (nextInput?: UsageSummaryInput) =>
      refreshUsage({
        registry: appAtomRegistry,
        server: serverEnvironment,
        presentations: environmentPresentations,
        environmentIds: refreshableEnvironmentIds.filter((environmentId) =>
          readEnvironmentScope(environmentId, AuthDiagnosticsReadScope),
        ),
        input: nextInput ?? (JSON.parse(windowKey) as UsageSummaryInput),
      }),
    [refreshableEnvironmentIds, windowKey],
  );

  return {
    merged,
    environments,
    selectedEnvironments,
    isPending,
    isPartial,
    refresh,
  };
}
