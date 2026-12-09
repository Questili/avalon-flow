import {
  AuthProvidersManageScope,
  USAGE_CONTRACT_VERSION,
  sessionGrantsScope,
  type EnvironmentId,
  type UsageAccessRequest,
  type UsageBucket,
  type UsageModelFilter,
  type UsageProviderKind,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import { mergeUsage, type EnvironmentUsage, type MergedUsage } from "@t3tools/shared/usageMerge";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import { errorDisplayMessage } from "../errors/translatable.ts";
import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import type { createEnvironmentPresentationAtoms } from "./presentation.ts";
import { executeAtomQuery, runAtomCommand, squashAtomCommandFailure } from "./runtime.ts";
import type { createServerEnvironmentAtoms } from "./server.ts";
import type { createEnvironmentSessionAtoms } from "./session.ts";
import { resolveUsageAccess, unansweredUsageAccessRequests } from "./usageAccess.ts";

const isEnvironmentRpcUnavailable = Schema.is(EnvironmentRpcUnavailableError);

export interface EnvironmentUsageStatus {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly pinned: boolean;
  readonly isPending: boolean;
  readonly isConnected: boolean;
  readonly canReadDiagnostics: boolean;
  /** Agents still waiting for a usage access answer that this session may save. */
  readonly accessRequests: readonly UsageAccessRequest[];
  readonly error: string | null;
  readonly summary: UsageSummary | null;
}

export function createUsageAtoms({
  presentations,
  session,
  server,
  labelPrefix,
}: {
  readonly presentations: Pick<
    ReturnType<typeof createEnvironmentPresentationAtoms>,
    "presentationsAtom"
  >;
  readonly session: Pick<ReturnType<typeof createEnvironmentSessionAtoms>, "sessionStateAtom">;
  readonly server: Pick<
    ReturnType<typeof createServerEnvironmentAtoms>,
    "usageSummary" | "usageModelFilterAtom" | "configValueAtom"
  >;
  readonly labelPrefix: string;
}) {
  const usageByWindowAtom = Atom.family((windowKey: string) =>
    Atom.make((get): readonly EnvironmentUsageStatus[] => {
      const input = JSON.parse(windowKey) as UsageSummaryInput;
      const statuses: EnvironmentUsageStatus[] = [];
      for (const [environmentId, presentation] of get(presentations.presentationsAtom)) {
        const isConnected = presentation.connection.phase === "connected";
        const pinned = presentation.entry.pinned === true;
        const sessionResult = get(session.sessionStateAtom(environmentId));
        const sessionState = AsyncResult.getOrElse(sessionResult, () => null);
        const access = resolveUsageAccess(
          {
            connectionPhase: presentation.connection.phase,
            session: sessionState,
            hasSessionError: sessionResult._tag === "Failure",
          },
          // Keep raw English markers in the cache; each client resolves them in render so locale switches update immediately.
          mFallback,
        );
        if (!access.canReadDiagnostics) {
          statuses.push({
            environmentId,
            label: presentation.entry.target.label,
            pinned,
            isConnected,
            ...access,
            accessRequests: [],
            summary: null,
          });
          continue;
        }
        const result = get(
          server.usageSummary({
            environmentId,
            input: usageSummaryInput(input, get(server.usageModelFilterAtom(environmentId))),
          }),
        );
        const summary = AsyncResult.getOrElse(result, () => null);
        statuses.push({
          environmentId,
          label: presentation.entry.target.label,
          pinned,
          isPending: result.waiting,
          isConnected,
          canReadDiagnostics: true,
          accessRequests:
            (summary?.accessRequests?.length ?? 0) === 0
              ? []
              : unansweredUsageAccessRequests({
                  canAnswer:
                    sessionResult._tag !== "Failure" &&
                    sessionState !== null &&
                    sessionGrantsScope(sessionState, AuthProvidersManageScope),
                  summary,
                  config: get(server.configValueAtom(environmentId)),
                }),
          error: result._tag === "Failure" ? msg("This environment could not report usage.") : null,
          summary,
        });
      }
      return statuses;
    }).pipe(Atom.withLabel(`${labelPrefix}:window:${windowKey}`)),
  );

  /** Every environment usage can come from, without asking any of them for usage. */
  const usageEnvironmentsAtom = Atom.make((get): readonly EnvironmentUsageStatus[] =>
    [...get(presentations.presentationsAtom)].map(([environmentId, presentation]) => ({
      environmentId,
      label: presentation.entry.target.label,
      pinned: presentation.entry.pinned === true,
      isPending: true,
      isConnected: presentation.connection.phase === "connected",
      canReadDiagnostics: false,
      accessRequests: [],
      error: null,
      summary: null,
    })),
  ).pipe(Atom.withLabel(`${labelPrefix}:environments`));

  return {
    usageByWindowAtom,
    usageEnvironmentsAtom,
  };
}

export function usageWindowKey(input: UsageSummaryInput): string {
  return JSON.stringify({
    sinceDay: input.sinceDay,
    untilDay: input.untilDay,
    timeZone: input.timeZone,
    resolution: input.resolution,
    sinceTime: input.sinceTime,
    untilTime: input.untilTime,
  });
}

export function withoutHiddenUsageProviders(
  environments: readonly EnvironmentUsageStatus[],
  hiddenProviders: ReadonlySet<UsageProviderKind>,
): readonly EnvironmentUsageStatus[] {
  if (hiddenProviders.size === 0) return environments;
  return environments.map((environment) =>
    environment.summary === null
      ? environment
      : {
          ...environment,
          summary: {
            ...environment.summary,
            buckets: environment.summary.buckets.filter(
              (bucket) => !hiddenProviders.has(bucket.provider),
            ),
            sources: environment.summary.sources.filter(
              (source) => !hiddenProviders.has(source.fingerprint.provider),
            ),
          },
        },
  );
}

export function mergeAnsweredUsage(
  environments: readonly EnvironmentUsageStatus[],
  keepBucket?: (bucket: UsageBucket) => boolean,
): MergedUsage {
  const answered: EnvironmentUsage[] = environments.flatMap(({ environmentId, label, summary }) =>
    summary === null
      ? []
      : [
          {
            environmentId,
            label,
            summary:
              keepBucket === undefined
                ? summary
                : { ...summary, buckets: summary.buckets.filter(keepBucket) },
          },
        ],
  );
  return mergeUsage(answered, USAGE_CONTRACT_VERSION);
}

export function translateUsageStatusErrors(
  environments: readonly EnvironmentUsageStatus[],
  resolve: M = mFallback,
): readonly EnvironmentUsageStatus[] {
  if (environments.every((environment) => environment.error === null)) return environments;
  return environments.map((environment) =>
    environment.error === null
      ? environment
      : { ...environment, error: resolve(environment.error) },
  );
}

export function deriveUsageViewState({
  environments,
  selectedEnvironmentIds,
  hiddenProviders,
}: {
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly hiddenProviders?: ReadonlySet<UsageProviderKind>;
}): {
  readonly selectedEnvironments: readonly EnvironmentUsageStatus[];
  readonly merged: MergedUsage;
  readonly isPending: boolean;
  readonly isPartial: boolean;
  readonly refreshableEnvironmentIds: readonly EnvironmentId[];
} {
  const selectedEnvironments =
    selectedEnvironmentIds === null
      ? environments
      : environments.filter((environment) => selectedEnvironmentIds.has(environment.environmentId));
  const merged = mergeAnsweredUsage(
    hiddenProviders === undefined || hiddenProviders.size === 0
      ? selectedEnvironments
      : withoutHiddenUsageProviders(selectedEnvironments, hiddenProviders),
  );
  const answeredCount = selectedEnvironments.filter(
    (environment) => environment.summary !== null,
  ).length;
  const stillReporting = selectedEnvironments.filter(
    (environment) => environment.summary === null && environment.error === null,
  ).length;
  const refreshableEnvironmentIds = selectedEnvironments
    .filter((environment) => environment.canReadDiagnostics)
    .map(({ environmentId }) => environmentId);

  return {
    selectedEnvironments,
    merged,
    isPending: answeredCount === 0 && stillReporting > 0,
    isPartial: answeredCount > 0 && stillReporting > 0,
    refreshableEnvironmentIds,
  };
}

/** The Usage tab asks each environment with that environment's configured model filter. */
export function usageSummaryInput(
  input: UsageSummaryInput,
  modelFilter: UsageModelFilter | undefined,
): UsageSummaryInput {
  return modelFilter === undefined ? input : { ...input, modelFilter };
}

/** The server's reason a reset credit could not be used, or a generic line when it gave none. */
export function resetCreditFailureText(
  result: { readonly cause: Cause.Cause<unknown> },
  resolve: M = mFallback,
): string {
  // Squashing an interrupt-only cause invents Effect's own "All fibers interrupted" text.
  const failed = Cause.hasFails(result.cause) || Cause.hasDies(result.cause);
  return (
    (failed ? errorDisplayMessage(squashAtomCommandFailure(result), resolve) : null) ??
    resolve(msg("Could not use the reset credit."))
  );
}

/** One key per environment selection; JSON keeps an id containing a comma whole. */
export function environmentIdsKey(environmentIds: Iterable<EnvironmentId>): string {
  const sorted = [...environmentIds].sort();
  return sorted.length === 0 ? "" : JSON.stringify(sorted);
}

const limitsRefreshAfter = new Map<EnvironmentId, number>();
const limitsRefreshes = new Map<
  EnvironmentId,
  { readonly done: Promise<unknown>; readonly automatic: boolean }
>();

export async function refreshUsageLimits<A>(
  environmentId: EnvironmentId,
  refresh: () => Promise<A>,
  automatic = false,
): Promise<A | undefined> {
  const pending = limitsRefreshes.get(environmentId);
  if (pending !== undefined && (automatic || !pending.automatic)) {
    return automatic ? undefined : ((await pending.done) as A);
  }
  const refreshAfter = limitsRefreshAfter.get(environmentId) ?? 0;
  // @effect-diagnostics-next-line globalDate:off
  if (automatic && Date.now() < refreshAfter) return;
  // A manual refresh asks providers to read again, so it runs after an automatic one, not with it.
  const entry = {
    done: (pending?.done.catch(() => undefined) ?? Promise.resolve()).then(refresh),
    automatic,
  };
  limitsRefreshes.set(environmentId, entry);
  try {
    return await entry.done;
  } finally {
    if (limitsRefreshes.get(environmentId) === entry) limitsRefreshes.delete(environmentId);
    // @effect-diagnostics-next-line globalDate:off
    limitsRefreshAfter.set(environmentId, Date.now() + 5 * 60_000);
  }
}

export async function refreshUsage({
  registry,
  server,
  presentations,
  environmentIds,
  input,
}: {
  registry: AtomRegistry.AtomRegistry;
  server: Pick<
    ReturnType<typeof createServerEnvironmentAtoms>,
    "usageSummary" | "refreshUsageRates" | "usageModelFilterAtom"
  >;
  presentations: Pick<ReturnType<typeof createEnvironmentPresentationAtoms>, "presentationAtom">;
  environmentIds: readonly EnvironmentId[];
  input: UsageSummaryInput;
}): Promise<void> {
  await Promise.all(
    environmentIds.map(async (environmentId) => {
      const query = server.usageSummary({
        environmentId,
        input: usageSummaryInput(input, registry.get(server.usageModelFilterAtom(environmentId))),
      });
      const presentation = presentations.presentationAtom(environmentId);
      const controller = new AbortController();
      const abortWhenDisconnected = () => {
        if (registry.get(presentation)?.connection.phase !== "connected") controller.abort();
      };
      const unsubscribe = registry.subscribe(presentation, abortWhenDisconnected);
      abortWhenDisconnected();
      try {
        const ratesResult = await runAtomCommand(
          registry,
          server.refreshUsageRates,
          { environmentId, input: {} },
          { reportFailure: false },
        );
        const sessionUnavailable =
          ratesResult._tag === "Failure" &&
          isEnvironmentRpcUnavailable(squashAtomCommandFailure(ratesResult));
        registry.refresh(query);
        if (sessionUnavailable || controller.signal.aborted) return;
        await executeAtomQuery(registry, query, {
          reportFailure: false,
          signal: controller.signal,
        });
      } finally {
        unsubscribe();
      }
    }),
  );
}
