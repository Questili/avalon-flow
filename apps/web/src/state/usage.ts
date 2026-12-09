import { useAtomValue } from "@effect/atom-react";
import {
  AuthDiagnosticsReadScope,
  type EnvironmentId,
  type UsageProviderKind,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import {
  createUsageAtoms,
  deriveUsageViewState,
  mergeAnsweredUsage,
  refreshUsage,
  translateUsageStatusErrors,
  usageWindowKey,
  type EnvironmentUsageStatus,
} from "@t3tools/client-runtime/state/usage";
import { useMessages, type M } from "gt-react";
import { useState } from "react";

import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";
import { serverEnvironment } from "./server";
import { environmentSession, readEnvironmentScope } from "./session";

export { mergeAnsweredUsage, type EnvironmentUsageStatus };

const { usageByWindowAtom } = createUsageAtoms({
  presentations: environmentPresentations,
  session: environmentSession,
  server: serverEnvironment,
  labelPrefix: "web-usage",
});

export interface UsageView {
  readonly merged: MergedUsage;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly isPending: boolean;
  readonly shown: {
    readonly window: UsageSummaryInput;
    readonly merged: MergedUsage;
    readonly environments: readonly EnvironmentUsageStatus[];
  } | null;
  readonly isPartial: boolean;
  readonly refresh: (input?: UsageSummaryInput) => Promise<void>;
}

const NO_HIDDEN_PROVIDERS: ReadonlySet<UsageProviderKind> = new Set();

function sameSet<T>(a: ReadonlySet<T> | null, b: ReadonlySet<T> | null): boolean {
  if (a === b) return true;
  if (a === null || b === null || a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
}

function deriveSelection(
  markedEnvironments: readonly EnvironmentUsageStatus[],
  messages: M,
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null,
  hiddenProviders: ReadonlySet<UsageProviderKind>,
) {
  const environments = translateUsageStatusErrors(markedEnvironments, messages);
  return {
    markedEnvironments,
    messages,
    selectedEnvironmentIds,
    hiddenProviders,
    environments,
    ...deriveUsageViewState({
      environments,
      selectedEnvironmentIds,
      hiddenProviders,
    }),
  };
}

export function useUsage(
  input: UsageSummaryInput,
  selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null = null,
  hiddenProviders: ReadonlySet<UsageProviderKind> = NO_HIDDEN_PROVIDERS,
): UsageView {
  const windowKey = usageWindowKey(input);
  const messages = useMessages();
  const markedEnvironments = useAtomValue(usageByWindowAtom(windowKey));
  // Identity-based render sync needs a derivation retained by inputs across renders.
  const [derived, setDerived] = useState(() =>
    deriveSelection(markedEnvironments, messages, selectedEnvironmentIds, hiddenProviders),
  );
  let current = derived;
  if (
    derived.markedEnvironments !== markedEnvironments ||
    derived.messages !== messages ||
    !sameSet(derived.selectedEnvironmentIds, selectedEnvironmentIds) ||
    !sameSet(derived.hiddenProviders, hiddenProviders)
  ) {
    current = deriveSelection(
      markedEnvironments,
      messages,
      selectedEnvironmentIds,
      hiddenProviders,
    );
    setDerived(current);
  }
  const {
    environments,
    selectedEnvironments,
    merged,
    isPending,
    isPartial,
    refreshableEnvironmentIds,
  } = current;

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

  const hasAnswered = selectedEnvironments.some((environment) => environment.summary !== null);
  const [lastAnswered, setLastAnswered] = useState<
    | (NonNullable<UsageView["shown"]> & {
        readonly selection: typeof selectedEnvironmentIds;
        readonly hidden: typeof hiddenProviders;
      })
    | null
  >(null);
  if (
    hasAnswered &&
    (lastAnswered?.merged !== merged ||
      lastAnswered.window !== input ||
      !sameSet(lastAnswered.selection, selectedEnvironmentIds) ||
      !sameSet(lastAnswered.hidden, hiddenProviders))
  ) {
    setLastAnswered({
      window: input,
      merged,
      environments: selectedEnvironments,
      selection: selectedEnvironmentIds,
      hidden: hiddenProviders,
    });
  }
  const kept =
    lastAnswered !== null &&
    sameSet(lastAnswered.selection, selectedEnvironmentIds) &&
    sameSet(lastAnswered.hidden, hiddenProviders)
      ? lastAnswered
      : null;
  const fresh = { window: input, merged, environments: selectedEnvironments };
  const shown = isPending ? kept : fresh;

  return {
    merged,
    environments,
    selectedEnvironments,
    isPending,
    shown,
    isPartial,
    refresh,
  };
}
