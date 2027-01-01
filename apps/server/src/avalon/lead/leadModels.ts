import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonLead } from "@t3tools/contracts/avalonLead";
import { avalonAgentDriverAllowed, avalonProviderFacts } from "@t3tools/contracts/avalonProviders";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestratorMcpTarget } from "@t3tools/contracts/orchestratorMcp";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { findProviderModel, isModelHidden } from "@t3tools/shared/listedModels";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { isExplicitModelError } from "../reply/classify.ts";
import { ServerConfig } from "../../config.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { deriveProviderInstanceConfigMap } from "../../provider/ProviderInstanceRegistryHydration.ts";
import { AvalonCompanyKey } from "../people/companyKey.ts";
import { ServerSettingsService } from "../../serverSettings.ts";

// These read and mark; neither drafts for a person nor decides what to bring.
const BACKGROUND_EVENT_TAGS = new Set(["bills.read", "watchdog"]);

export const backgroundWake = (tags: ReadonlyArray<string>): boolean =>
  tags.length > 0 && tags.every((tag) => BACKGROUND_EVENT_TAGS.has(tag));

const decodeModel = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonLead.fields.model));
const encodeSelection = Schema.encodeSync(AvalonLead.fields.model);
/** Rows from before K163 also carry `strong` and `cheap`; decoding ignores them. */
export const encodeLeadModel = (model: ModelSelection) => JSON.stringify(encodeSelection(model));

/** A dev server also runs leads on the scripted agent, so checks drive real turns for free. */
export const isDevServer = Effect.serviceOption(ServerConfig).pipe(
  Effect.map(Option.exists((config) => config.devUrl !== undefined)),
);

/** The models this host offers an agent: the one place that decides which providers qualify. */
export const avalonAgentModels = (
  providers: ReadonlyArray<ServerProvider>,
  otherProviders: boolean,
  devServer = false,
) =>
  providers
    .filter(
      (provider) =>
        provider.enabled &&
        provider.driver !== "acpRegistry" &&
        avalonAgentDriverAllowed(provider.driver, otherProviders, devServer),
    )
    .flatMap((provider) =>
      provider.models.map((model) => ({ instanceId: provider.instanceId, model })),
    );

export const driverOf = (settings: ServerSettings, model: ModelSelection) =>
  deriveProviderInstanceConfigMap(settings)[model.instanceId]?.driver;

/** An agent runs only on a provider Avalon plans its sessions for (`lead/turn/providers.ts`). */
export const leadProviderProblem = (
  settings: ServerSettings,
  model: ModelSelection,
  devServer = false,
): string | undefined => {
  const driver = driverOf(settings, model);
  if (avalonAgentDriverAllowed(driver, settings.avalonNonClaudeAgents, devServer)) return undefined;
  const facts = avalonProviderFacts(driver);
  return `Avalon Flow agents can't run on ${model.instanceId}: ${
    driver === undefined
      ? "it isn't a configured provider"
      : facts === undefined
        ? `Avalon Flow doesn't run agents on ${driver} yet`
        : "it runs agents only on a dev server"
  }. Helper tasks follow the same rule.`;
};

/** The model's name as its provider lists it, else the id it was saved with. */
export const modelLabel = (
  providers: ReadonlyArray<ServerProvider> | null,
  selection: ModelSelection,
) => {
  const provider = providers?.find((entry) => entry.instanceId === selection.instanceId);
  return (provider && findProviderModel(provider, selection.model))?.name ?? selection.model;
};

/**
 * Whether a snapshot's list says what the provider offers, so a model missing from it is gone.
 * Drivers Avalon runs no agent on keep the old reading: any list at all.
 */
export const hasFinalModelList = (provider: ServerProvider) => {
  if (provider.models.length === 0) return false;
  const facts = avalonProviderFacts(provider.driver);
  if (facts === undefined) return true;
  if (
    !provider.enabled ||
    !provider.installed ||
    provider.status !== "ready" ||
    // A provider with no sign-in of its own stays "unknown" after its full check.
    provider.auth.status === "unauthenticated" ||
    provider.availability === "unavailable"
  )
    return false;
  if (facts.modelList?.afterFullCheck === true && provider.nativeSessions === undefined)
    return false;
  return !(
    provider.modelsIncomplete === true &&
    provider.auth.type !== undefined &&
    (facts.modelList?.incompleteOn?.includes(provider.auth.type) ?? false)
  );
};

export const providerModelProblem = (
  settings: ServerSettings,
  provider: ServerProvider | undefined,
  slug: string,
): string | undefined => {
  if (provider === undefined || !provider.enabled || !provider.installed) return undefined;
  const model = findProviderModel(provider, slug);
  if (model === undefined && hasFinalModelList(provider))
    return `${slug} isn't offered by ${provider.displayName ?? provider.instanceId} on this server any more.`;
  if (
    model?.isCustom !== true &&
    settings.providerModelPreferences?.[provider.instanceId]?.refusedAt?.[model?.slug ?? slug] !==
      undefined
  )
    return "The provider previously refused this model.";
};

/**
 * Why a turn can't run on this model: unsupported provider, or (when the host's providers are known) its
 * instance is off or not installed, or it no longer lists the model. Undefined when it can.
 */
export const leadModelProblem = (
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider> | null,
  selection: ModelSelection,
  devServer = false,
): string | undefined => {
  const refused = leadProviderProblem(settings, selection, devServer);
  if (refused !== undefined) return refused;
  if (providers === null) return undefined;
  // The registry is used by avalon-verify's scripted agent, which lists no models of its own.
  if (driverOf(settings, selection) === "acpRegistry") return undefined;
  const provider = providers.find((entry) => entry.instanceId === selection.instanceId);
  if (provider === undefined || !provider.enabled || !provider.installed)
    return `${modelLabel(providers, selection)} isn't available on this server right now.`;
  return providerModelProblem(settings, provider, selection.model);
};

/** Hide only an explicit model refusal, never a generic transport, sign-in or quota error. */
export const modelNotOffered = (
  failure: {
    readonly code: string | null | undefined;
    readonly message: string | null | undefined;
  },
  model: string,
) =>
  model !== "" &&
  (failure.message ?? "").includes(model) &&
  (failure.code === "api_error_400" ||
    failure.code === "api_error_404" ||
    isExplicitModelError(failure));

/**
 * The models a helper task (`delegate_task`) may run on: the ones Avalon's agent picker offers, on an
 * installed provider agents may run on, less those the owner hid. Current models first.
 */
const avalonHelperModels = (settings: ServerSettings, providers: ReadonlyArray<ServerProvider>) =>
  providers
    .filter(
      (provider) =>
        provider.installed &&
        provider.enabled &&
        avalonAgentDriverAllowed(provider.driver, settings.avalonNonClaudeAgents),
    )
    .flatMap((provider) =>
      provider.models
        .filter((model) => !isModelHidden(settings, provider, model.slug))
        .map((model) => ({ provider, model })),
    )
    .toSorted((a, b) => Number(a.model.isLegacy === true) - Number(b.model.isLegacy === true));

/** The host's providers as `orchestrator_capabilities` shows them to an Avalon agent: `avalonHelperModels`. */
export const avalonHelperProviders = (
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider>,
) => {
  const admitted = new Set(avalonHelperModels(settings, providers).map(({ model }) => model));
  return providers.flatMap((provider) => {
    const models = provider.models.filter((model) => admitted.has(model));
    return models.length === 0 ? [] : [{ ...provider, models }];
  });
};

/** Why a helper can't run on this model, in a few words; undefined when it can. */
const helperModelProblem = (
  settings: ServerSettings,
  providers: ReadonlyArray<ServerProvider> | null,
  selection: { readonly instanceId: ProviderInstanceId; readonly model: string | undefined },
  devServer: boolean,
) => {
  const { instanceId } = selection;
  if (leadProviderProblem(settings, { instanceId, model: "" }, devServer) !== undefined)
    return `Avalon Flow's agents don't run on ${instanceId}`;
  if (driverOf(settings, { instanceId, model: "" }) === "acpRegistry") return undefined;
  const unreadable = `Avalon Flow can't read ${instanceId}'s model list right now, so it can't check the model`;
  if (providers === null) return unreadable;
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (provider === undefined || !provider.enabled || !provider.installed)
    return `${instanceId} isn't available on this server right now`;
  if (provider.models.length === 0) return unreadable;
  const listed =
    selection.model === undefined ? undefined : findProviderModel(provider, selection.model);
  if (listed === undefined) return `${instanceId} doesn't offer it`;
  if (isModelHidden(settings, provider, listed.slug)) {
    const refusedAt = settings.providerModelPreferences?.[instanceId]?.refusedAt?.[listed.slug];
    return refusedAt === undefined
      ? "it's switched off in this server's model list"
      : `this server's provider refused it on ${DateTime.formatIsoDateUtc(DateTime.makeUnsafe(refusedAt))}`;
  }
  return undefined;
};

/**
 * Why Avalon refuses a helper task on this target, as the agent reads it, or undefined when it may
 * start: no model named runs on the caller's own (`callerInstanceId`), which its turn already
 * passed; anything else must be one of `avalonHelperModels`. Never swaps in another model.
 */
export const helperModelRefusal = (input: {
  readonly settings: ServerSettings;
  /** Null when the host's providers can't be read. */
  readonly providers: ReadonlyArray<ServerProvider> | null;
  readonly devServer: boolean;
  readonly callerInstanceId: ProviderInstanceId | undefined;
  readonly target: OrchestratorMcpTarget | undefined;
}): string | undefined => {
  const { target, providers, callerInstanceId: own } = input;
  if (target === undefined) return undefined;
  const { model, providerInstanceId, driverKind } = target;
  if (
    model === undefined &&
    driverKind === undefined &&
    (providerInstanceId === undefined || providerInstanceId === own)
  )
    return undefined;
  // T3 runs a driver-only target on the caller's instance when it has that driver, else on one of its instances.
  const ofDriver =
    providerInstanceId !== undefined || driverKind === undefined
      ? undefined
      : (providers ?? []).filter((provider) => provider.driver === driverKind);
  const instances =
    providerInstanceId !== undefined
      ? [providerInstanceId]
      : ofDriver === undefined
        ? own === undefined
          ? []
          : [own]
        : ofDriver.some((provider) => provider.instanceId === own) && own !== undefined
          ? [own]
          : ofDriver.map((provider) => provider.instanceId);
  const refusal = (named: string, why: string) => {
    const allowed = providers === null ? [] : avalonHelperModels(input.settings, providers);
    const offered = Map.groupBy(allowed, ({ provider }) => provider.instanceId);
    const list = [...offered].map(
      ([instanceId, entries]) =>
        `${entries
          .map(({ model: one }) => (one.name === one.slug ? one.slug : `${one.slug} (${one.name})`))
          .join(", ")} on ${instanceId}`,
    );
    return [
      `Avalon Flow didn't start this task on ${named}: ${why}. Nothing started, and no one was told.`,
      providers === null
        ? ""
        : list.length === 0
          ? "No other model is offered to Avalon Flow's agents here."
          : `Models you may use, as target.model with its target.providerInstanceId: ${list.join("; ")}.`,
      "Or leave target.model and target.providerInstanceId out, and it runs on your own model.",
    ]
      .filter((line) => line !== "")
      .join(" ");
  };
  if (instances.length === 0)
    return driverKind === undefined
      ? undefined
      : refusal(model ?? driverKind, `no ${driverKind} provider is available on this server`);
  for (const instanceId of instances) {
    const effective =
      model ??
      (instanceId === own
        ? undefined
        : providers?.find((provider) => provider.instanceId === instanceId)?.models[0]?.slug);
    if (model === undefined && instanceId === own) continue;
    const why = helperModelProblem(
      input.settings,
      providers,
      { instanceId, model: effective },
      input.devServer,
    );
    if (why !== undefined) return refusal(effective ?? instanceId, why);
  }
  return undefined;
};

/**
 * The model a turn runs on: the agent's own, or when it can't run, the company default, with the
 * line its page shows. When neither can run, its own, and the turn is refused as before.
 */
export const chooseLeadModel = (input: {
  readonly own: ModelSelection;
  readonly companyDefault: ModelSelection | null;
  readonly problemOf: (model: ModelSelection) => string | undefined;
}): { readonly model: ModelSelection; readonly note: string | null } => {
  const problem = input.problemOf(input.own);
  if (problem === undefined) return { model: input.own, note: null };
  if (input.companyDefault !== null && input.problemOf(input.companyDefault) === undefined)
    return {
      model: input.companyDefault,
      note: `${problem} It runs on the company default until you choose another.`,
    };
  return { model: input.own, note: problem };
};

/** The model the owner chose for new agents; null until they choose. */
export const companyDefaultModel = Effect.fn("AvalonLeadModels.companyDefault")(function* (
  orgId: AvalonOrgId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ model: string }>`SELECT models_json AS model
    FROM avalon_agent_defaults WHERE org_id = ${orgId}`;
  return row === undefined ? null : Option.getOrNull(decodeModel(row.model));
});

/** What a turn of this agent runs on right now, by the host's settings and providers. */
export const turnModel = Effect.fn("AvalonLeadModels.turnModel")(function* (
  orgId: AvalonOrgId,
  own: ModelSelection,
) {
  const settings = yield* (yield* ServerSettingsService).getSettings;
  const registry = yield* Effect.serviceOption(ProviderRegistry);
  const providers = Option.isSome(registry) ? yield* registry.value.getProviders : null;
  const devServer = yield* isDevServer;
  const key = yield* Effect.serviceOption(AvalonCompanyKey);
  const onPlan = Option.isNone(key) ? undefined : yield* key.value.rule;
  const chosen = chooseLeadModel({
    own,
    companyDefault: yield* companyDefaultModel(orgId),
    problemOf: (model) =>
      leadModelProblem(settings, providers, model, devServer) ?? onPlan?.(model.instanceId),
  });
  return { ...chosen, providers };
});
