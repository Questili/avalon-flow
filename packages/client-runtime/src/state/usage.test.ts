import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  UsageDay,
  USAGE_CONTRACT_VERSION,
  type AuthEnvironmentScope,
  type AuthSessionState,
  type ServerConfig,
  type UsageAccessRequest,
  type UsageBucket,
  type UsageModelFilter,
  type UsageProviderKind,
  type UsageSource,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import type { M } from "gt-i18n";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import {
  createUsageAtoms,
  deriveUsageViewState,
  mergeAnsweredUsage,
  refreshUsage,
  refreshUsageLimits,
  translateUsageStatusErrors,
  usageWindowKey,
  withoutHiddenUsageProviders,
  type EnvironmentUsageStatus,
} from "./usage.ts";

const input = {
  sinceDay: UsageDay.make("2026-09-05"),
  untilDay: UsageDay.make("2026-09-05"),
  timeZone: "UTC",
};
const pricing = { status: "fresh" as const, source: "test", fetchedAt: null, knownModels: 1 };
const summary: UsageSummary = {
  ...input,
  contractVersion: USAGE_CONTRACT_VERSION,
  readAt: "2026-09-05T12:00:00Z",
  buckets: [],
  sources: [],
  pricing,
  scanDurationMs: 1,
};
const registries: AtomRegistry.AtomRegistry[] = [];
afterEach(() => {
  for (const registry of registries.splice(0)) registry.dispose();
});

function harness(ids = ["a"], modelFilters: Record<string, UsageModelFilter> = {}) {
  const registry = AtomRegistry.make();
  registries.push(registry);
  const environments = ids.map((id) => {
    const environmentId = EnvironmentId.make(id);
    const rates = Promise.withResolvers<
      AsyncResult.Success<typeof pricing> | AsyncResult.Failure<never, Error>
    >();
    const scan = Promise.withResolvers<UsageSummary>();
    const scanStarted = Promise.withResolvers<void>();
    const presentation = Atom.make({
      connection: { phase: "connected" },
    } as EnvironmentPresentation | null);
    const query = Atom.make(
      Effect.promise(() => {
        scanStarted.resolve();
        return scan.promise;
      }),
    );
    return { environmentId, rates, scan, scanStarted, presentation, query };
  });
  function get(environmentId: EnvironmentId) {
    const environment = environments.find((entry) => entry.environmentId === environmentId);
    if (!environment) throw new Error(`Unknown environment: ${environmentId}`);
    return environment;
  }
  const requested: { environmentId: EnvironmentId; input: UsageSummaryInput }[] = [];
  const options = {
    registry,
    environmentIds: environments.map((entry) => entry.environmentId),
    input,
    server: {
      usageSummary: (target: { environmentId: EnvironmentId; input: UsageSummaryInput }) => {
        requested.push(target);
        return get(target.environmentId).query;
      },
      usageModelFilterAtom: (environmentId: EnvironmentId) =>
        Atom.make<UsageModelFilter | undefined>(modelFilters[environmentId]),
      refreshUsageRates: {
        label: "test:rates",
        requiredScopes: () => [],
        permissionAtom: () => Atom.make(true),
        run: (
          _registry: AtomRegistry.AtomRegistry,
          { environmentId }: { environmentId: EnvironmentId },
        ) =>
          Effect.promise(() => get(environmentId).rates.promise).pipe(
            Effect.flatMap((result) =>
              AsyncResult.isSuccess(result)
                ? Effect.succeed(result.value)
                : Effect.failCause(result.cause),
            ),
          ),
      },
    },
    presentations: {
      presentationAtom: (environmentId: EnvironmentId) => get(environmentId).presentation,
    },
  } satisfies Parameters<typeof refreshUsage>[0];
  return { registry, environments, requested, refresh: () => refreshUsage(options) };
}

describe("manual usage refresh", () => {
  it.each(["success"])("waits for the rescan after a pricing %s", async (result) => {
    const {
      environments: [environment],
      refresh,
    } = harness();
    const entry = environment!;
    let finished = false;
    const refreshing = refresh().then(() => {
      finished = true;
    });
    expect(finished).toBe(false);
    entry.rates.resolve(
      result === "success"
        ? AsyncResult.success(pricing)
        : AsyncResult.fail(new Error("Pricing offline")),
    );
    await entry.scanStarted.promise;
    expect(finished).toBe(false);
    entry.scan.resolve(summary);
    await refreshing;
    expect(finished).toBe(true);
  });

  it("rescans each environment with its own configured model filter", async () => {
    const modelFilter = { include: [{ provider: "claude" as const, model: "orbit-1" }] };
    const { environments, requested, refresh } = harness(["filtered", "plain"], {
      filtered: modelFilter,
    });
    const refreshing = refresh();
    for (const entry of environments) {
      entry.rates.resolve(AsyncResult.success(pricing));
      entry.scan.resolve(summary);
    }
    await refreshing;
    expect(requested).toEqual([
      { environmentId: "filtered", input: { ...input, modelFilter } },
      { environmentId: "plain", input },
    ]);
  });
});

describe("limits refresh cooldown", () => {
  it("runs a manual refresh after an automatic one and shares it with later refreshes", async () => {
    const id = EnvironmentId.make("limits-in-flight");
    const oldCheck = Promise.withResolvers<string>();
    const first = refreshUsageLimits(id, () => oldCheck.promise, true);
    const newCheck = vi.fn(async () => "new limits");
    const manual = refreshUsageLimits(id, newCheck);
    const otherManual = vi.fn(async () => "other limits");
    const joined = refreshUsageLimits(id, otherManual);
    expect(await refreshUsageLimits(id, newCheck, true)).toBeUndefined();
    expect(newCheck).not.toHaveBeenCalled();
    oldCheck.resolve("old limits");
    expect(await first).toBe("old limits");
    expect(await manual).toBe("new limits");
    expect(await joined).toBe("new limits");
    expect(newCheck).toHaveBeenCalledTimes(1);
    expect(otherManual).not.toHaveBeenCalled();
  });
});

function makeBucket(provider: UsageProviderKind, model: string, costUsd: number): UsageBucket {
  return {
    day: UsageDay.make("2026-09-05"),
    provider,
    model,
    totals: {
      uncachedInputTokens: 100,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 50,
      reasoningTokens: 0,
    },
    costUsd,
    cacheSavingsUsd: 0,
    costSource: "modelPriced",
    records: 1,
    unpricedRecords: 0,
    sessions: 1,
  };
}

function makeSource(provider: UsageProviderKind, hostId: string): UsageSource {
  return {
    fingerprint: {
      hostId,
      provider,
      resolvedHomePath: `/home/${hostId}/${provider}`,
      volumeId: `${hostId}-vol`,
    },
    status: "ok",
    scannedFiles: 1,
    skippedFiles: 0,
    malformedRecords: 0,
    distinctSessions: 1,
    message: null,
  };
}

function makeSummary(
  buckets: readonly UsageBucket[],
  sources: readonly UsageSource[] = [],
  accessRequests?: readonly UsageAccessRequest[],
): UsageSummary {
  return {
    ...summary,
    buckets: [...buckets],
    sources: [...sources],
    ...(accessRequests === undefined ? {} : { accessRequests: [...accessRequests] }),
  };
}

function makePresentation(
  label: string,
  phase: EnvironmentPresentation["connection"]["phase"],
  pinned?: boolean,
): EnvironmentPresentation {
  return {
    entry: {
      target: { label },
      ...(pinned === undefined ? {} : { pinned }),
    },
    connection: { phase },
  } as unknown as EnvironmentPresentation;
}

function makeSession(scopes: readonly AuthEnvironmentScope[]): AuthSessionState {
  return {
    authenticated: true,
    scopes: [...scopes],
    auth: { serverUpdateScope: "environment:maintain" },
  } as unknown as AuthSessionState;
}

describe("createUsageAtoms", () => {
  it("computes pinned, locale-independent error markers, and unanswered access requests", () => {
    const registry = AtomRegistry.make();
    registries.push(registry);

    const readyId = EnvironmentId.make("ready");
    const failedId = EnvironmentId.make("failed");
    const deniedId = EnvironmentId.make("denied");
    const offlineId = EnvironmentId.make("offline");

    const codexId = ProviderInstanceId.make("codex");
    const customId = ProviderInstanceId.make("codex_work");
    const accessRequests: UsageAccessRequest[] = [
      {
        instanceId: codexId,
        driver: ProviderDriverKind.make("codex"),
        provider: "codex",
        paths: [],
      },
      {
        instanceId: customId,
        driver: ProviderDriverKind.make("codex"),
        provider: "codex",
        paths: [],
      },
    ];
    const readySummary = makeSummary([makeBucket("codex", "m1", 1.25)], [], accessRequests);

    const presentationsMap = new Map<EnvironmentId, EnvironmentPresentation>([
      [readyId, makePresentation("Ready Env", "connected", true)],
      [failedId, makePresentation("Failed Env", "connected", false)],
      [deniedId, makePresentation("Denied Env", "connected")],
      [offlineId, makePresentation("Offline Env", "offline")],
    ]);
    const sessionAtoms = new Map<
      EnvironmentId,
      Atom.Atom<AsyncResult.AsyncResult<AuthSessionState, Error>>
    >([
      [
        readyId,
        Atom.make(
          AsyncResult.success(makeSession([AuthDiagnosticsReadScope, AuthProvidersManageScope])),
        ),
      ],
      [failedId, Atom.make(AsyncResult.success(makeSession([AuthDiagnosticsReadScope])))],
      [deniedId, Atom.make(AsyncResult.success(makeSession([AuthOrchestrationReadScope])))],
      [offlineId, Atom.make(AsyncResult.initial<AuthSessionState, Error>())],
    ]);
    const requestedInputs: { environmentId: EnvironmentId; input: UsageSummaryInput }[] = [];
    const modelFilter: UsageModelFilter = { include: [{ provider: "codex", model: "m1" }] };
    const configAtom = Atom.make<ServerConfig | null>({
      settings: {
        providerInstances: {
          codex: { driver: "codex", usageAccess: "allowed" },
        },
      },
      providers: [
        { instanceId: codexId, enabled: true },
        { instanceId: customId, enabled: true },
      ],
    } as unknown as ServerConfig);

    const usageSummaryAtoms = new Map<
      EnvironmentId,
      Atom.Atom<AsyncResult.AsyncResult<UsageSummary, Error>>
    >([
      [readyId, Atom.make(AsyncResult.success(readySummary))],
      [failedId, Atom.make(AsyncResult.fail(new Error("boom")))],
    ]);

    const { usageByWindowAtom, usageEnvironmentsAtom } = createUsageAtoms({
      presentations: {
        presentationsAtom: Atom.make(presentationsMap),
      },
      session: {
        sessionStateAtom: (environmentId) =>
          sessionAtoms.get(environmentId) ?? Atom.make(AsyncResult.initial()),
      } as Parameters<typeof createUsageAtoms>[0]["session"],
      server: {
        usageSummary: (target) => {
          requestedInputs.push(target);
          return usageSummaryAtoms.get(target.environmentId) ?? Atom.make(AsyncResult.initial());
        },
        usageModelFilterAtom: (environmentId) =>
          Atom.make<UsageModelFilter | undefined>(
            environmentId === readyId ? modelFilter : undefined,
          ),
        configValueAtom: () => configAtom,
      } as Parameters<typeof createUsageAtoms>[0]["server"],
      labelPrefix: "test-usage",
    });

    const key = usageWindowKey(input);
    const statuses = registry.get(usageByWindowAtom(key));

    expect(requestedInputs).toEqual([
      { environmentId: readyId, input: { ...input, modelFilter } },
      { environmentId: failedId, input },
    ]);

    expect(statuses).toEqual([
      {
        environmentId: readyId,
        label: "Ready Env",
        pinned: true,
        isPending: false,
        isConnected: true,
        canReadDiagnostics: true,
        accessRequests: [accessRequests[1]],
        error: null,
        summary: readySummary,
      },
      {
        environmentId: failedId,
        label: "Failed Env",
        pinned: false,
        isPending: false,
        isConnected: true,
        canReadDiagnostics: true,
        accessRequests: [],
        error: "This environment could not report usage.",
        summary: null,
      },
      {
        environmentId: deniedId,
        label: "Denied Env",
        pinned: false,
        isPending: false,
        isConnected: true,
        canReadDiagnostics: false,
        accessRequests: [],
        error: "This connection does not have access to diagnostics and usage.",
        summary: null,
      },
      {
        environmentId: offlineId,
        label: "Offline Env",
        pinned: false,
        isPending: false,
        isConnected: false,
        canReadDiagnostics: false,
        accessRequests: [],
        error: "This environment is not connected.",
        summary: null,
      },
    ]);

    // Translating cached error markers updates every error without re-running usageSummary.
    const spanish = ((message: unknown) => `es:${String(message)}`) as M;
    const translated = translateUsageStatusErrors(statuses, spanish);
    expect(translated.map((entry) => entry.error)).toEqual([
      null,
      "es:This environment could not report usage.",
      "es:This connection does not have access to diagnostics and usage.",
      "es:This environment is not connected.",
    ]);
    expect(requestedInputs).toHaveLength(2);

    // usageEnvironmentsAtom lists all environments without querying usageSummary.
    const listed = registry.get(usageEnvironmentsAtom);
    expect(
      listed.map(({ environmentId, pinned, isPending, isConnected, canReadDiagnostics }) => ({
        environmentId,
        pinned,
        isPending,
        isConnected,
        canReadDiagnostics,
      })),
    ).toEqual([
      {
        environmentId: readyId,
        pinned: true,
        isPending: true,
        isConnected: true,
        canReadDiagnostics: false,
      },
      {
        environmentId: failedId,
        pinned: false,
        isPending: true,
        isConnected: true,
        canReadDiagnostics: false,
      },
      {
        environmentId: deniedId,
        pinned: false,
        isPending: true,
        isConnected: true,
        canReadDiagnostics: false,
      },
      {
        environmentId: offlineId,
        pinned: false,
        isPending: true,
        isConnected: false,
        canReadDiagnostics: false,
      },
    ]);
    expect(requestedInputs).toHaveLength(2);
  });

  it("hides access requests when the session lacks AuthProvidersManageScope", () => {
    const registry = AtomRegistry.make();
    registries.push(registry);

    const envId = EnvironmentId.make("read-only");
    const codexId = ProviderInstanceId.make("codex");
    const envSummary = makeSummary(
      [],
      [],
      [
        {
          instanceId: codexId,
          driver: ProviderDriverKind.make("codex"),
          provider: "codex",
          paths: [],
        },
      ],
    );

    const { usageByWindowAtom } = createUsageAtoms({
      presentations: {
        presentationsAtom: Atom.make(
          new Map([[envId, makePresentation("Read Only", "connected")]]),
        ),
      },
      session: {
        sessionStateAtom: () =>
          Atom.make(AsyncResult.success(makeSession([AuthDiagnosticsReadScope]))),
      } as Parameters<typeof createUsageAtoms>[0]["session"],
      server: {
        usageSummary: () => Atom.make(AsyncResult.success(envSummary)),
        usageModelFilterAtom: () => Atom.make<UsageModelFilter | undefined>(undefined),
        configValueAtom: () =>
          Atom.make<ServerConfig | null>({
            settings: { providerInstances: {} },
            providers: [{ instanceId: codexId, enabled: true }],
          } as unknown as ServerConfig),
      } as Parameters<typeof createUsageAtoms>[0]["server"],
      labelPrefix: "test-usage",
    });

    const [status] = registry.get(usageByWindowAtom(usageWindowKey(input)));
    expect(status?.accessRequests).toEqual([]);
  });
});

describe("pure usage helpers", () => {
  const envAId = EnvironmentId.make("env-a");
  const envBId = EnvironmentId.make("env-b");
  const envCId = EnvironmentId.make("env-c");

  const statusA: EnvironmentUsageStatus = {
    environmentId: envAId,
    label: "Env A",
    pinned: true,
    isPending: false,
    isConnected: true,
    canReadDiagnostics: true,
    accessRequests: [],
    error: null,
    summary: makeSummary(
      [makeBucket("codex", "m1", 2), makeBucket("claude", "m2", 5)],
      [makeSource("codex", "host-a"), makeSource("claude", "host-a")],
    ),
  };

  const statusB: EnvironmentUsageStatus = {
    environmentId: envBId,
    label: "Env B",
    pinned: false,
    isPending: true,
    isConnected: true,
    canReadDiagnostics: true,
    accessRequests: [],
    error: null,
    summary: null,
  };

  const statusC: EnvironmentUsageStatus = {
    environmentId: envCId,
    label: "Env C",
    pinned: false,
    isPending: false,
    isConnected: false,
    canReadDiagnostics: false,
    accessRequests: [],
    error: "This environment is not connected.",
    summary: null,
  };

  it("filters hidden providers from buckets and sources", () => {
    expect(withoutHiddenUsageProviders([statusA], new Set())).toBeInstanceOf(Array);
    const unchanged = [statusA];
    expect(withoutHiddenUsageProviders(unchanged, new Set())).toBe(unchanged);

    const filtered = withoutHiddenUsageProviders([statusA, statusB], new Set(["claude"]));
    expect(filtered[0]?.summary?.buckets.map((bucket) => bucket.provider)).toEqual(["codex"]);
    expect(filtered[0]?.summary?.sources.map((source) => source.fingerprint.provider)).toEqual([
      "codex",
    ]);
    expect(filtered[1]).toBe(statusB);
  });

  it("merges answered usage with optional bucket filtering", () => {
    const all = mergeAnsweredUsage([statusA, statusB]);
    expect(all.costUsd).toBe(7);

    const codexOnly = mergeAnsweredUsage(
      [statusA, statusB],
      (bucket) => bucket.provider === "codex",
    );
    expect(codexOnly.costUsd).toBe(2);
  });

  it("derives isPending, isPartial, merged, and refreshableEnvironmentIds", () => {
    // One answered + one still reporting => partial, not pending.
    const partial = deriveUsageViewState({
      environments: [statusA, statusB, statusC],
      selectedEnvironmentIds: null,
      hiddenProviders: new Set(["claude"]),
    });
    expect(partial.selectedEnvironments).toEqual([statusA, statusB, statusC]);
    expect(partial.merged.costUsd).toBe(2);
    expect(partial.isPending).toBe(false);
    expect(partial.isPartial).toBe(true);
    expect(partial.refreshableEnvironmentIds).toEqual([envAId, envBId]);

    // Only pending environment selected => pending, not partial.
    const pendingOnly = deriveUsageViewState({
      environments: [statusA, statusB, statusC],
      selectedEnvironmentIds: new Set([envBId]),
    });
    expect(pendingOnly.isPending).toBe(true);
    expect(pendingOnly.isPartial).toBe(false);
    expect(pendingOnly.refreshableEnvironmentIds).toEqual([envBId]);

    // Only failed/disconnected environment selected => neither pending nor partial.
    const errorOnly = deriveUsageViewState({
      environments: [statusA, statusB, statusC],
      selectedEnvironmentIds: new Set([envCId]),
    });
    expect(errorOnly.isPending).toBe(false);
    expect(errorOnly.isPartial).toBe(false);
    expect(errorOnly.refreshableEnvironmentIds).toEqual([]);
  });
});
