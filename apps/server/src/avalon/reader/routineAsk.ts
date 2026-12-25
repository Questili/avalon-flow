import { avalonRouteModel } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";

import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import { driverOf, isDevServer, leadModelProblem } from "../lead/leadModels.ts";
import { makeSmallModel, type SmallModelAsk, SmallModelUnavailable } from "./smallModel.ts";

type HostModels = {
  readonly generation: TextGeneration.TextGeneration["Service"];
  readonly registry: Option.Option<ProviderRegistry["Service"]>;
};
/**
 * The running server's models. Its Avalon is built before they are, so they are named here once
 * they exist, and looked up as a question is asked.
 */
const HostModelsNow = Context.Reference<{ now: Option.Option<HostModels> }>(
  "t3/avalon/reader/HostModelsNow",
  { defaultValue: () => ({ now: Option.none() }) },
);
const modelsHere = Effect.gen(function* () {
  const generation = yield* Effect.serviceOption(TextGeneration.TextGeneration);
  const registry = yield* Effect.serviceOption(ProviderRegistry);
  return Option.map(generation, (one): HostModels => ({ generation: one, registry }));
});
export const attachHostModels = Layer.effectDiscard(
  Effect.gen(function* () {
    const held = yield* HostModelsNow;
    // Asked for outright, so a server without them doesn't build.
    const here = Option.some<HostModels>({
      generation: yield* TextGeneration.TextGeneration,
      registry: Option.some(yield* ProviderRegistry),
    });
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        held.now = here;
      }),
      () =>
        Effect.sync(() => {
          if (held.now === here) held.now = Option.none();
        }),
    );
  }),
);

/** Asks the host's cheapest routine model one question. Undefined on a host without settings. */
export const makeRoutineAsk = Effect.gen(function* () {
  const services = Option.all({
    settings: yield* Effect.serviceOption(ServerSettingsService),
    fs: yield* Effect.serviceOption(FileSystem.FileSystem),
  });
  if (Option.isNone(services)) return undefined;
  const { settings, fs } = services.value;
  const held = yield* HostModelsNow;
  const given = yield* modelsHere;
  const devServer = yield* isDevServer;
  const selectionFrom = Effect.fnUntraced(function* (
    registry: Option.Option<ProviderRegistry["Service"]>,
  ) {
    const host = yield* settings.getSettings;
    const providers = Option.isSome(registry) ? yield* registry.value.getProviders : null;
    return avalonRouteModel({
      lane: "triage",
      flagship: host.textGenerationModelSelection,
      routineSetting: host.avalonBackgroundModelSelection,
      driverOf: (candidate) => driverOf(host, candidate),
      otherProviders: host.avalonNonClaudeAgents,
      devServer,
      problemOf: (candidate) => {
        const listed = providers?.find(({ instanceId }) => instanceId === candidate.instanceId);
        return (
          leadModelProblem(host, providers, candidate, devServer) ??
          (listed?.auth.status === "unauthenticated"
            ? `${listed.displayName ?? listed.instanceId} is signed out.`
            : undefined)
        );
      },
    }).model;
  });
  return Effect.fnUntraced(function* <S extends Schema.Decoder<unknown>>(input: SmallModelAsk<S>) {
    const models = Option.orElse(given, () => held.now);
    if (Option.isNone(models)) return yield* new SmallModelUnavailable();
    const { generation, registry } = models.value;
    const ask = yield* makeSmallModel.pipe(
      Effect.provideService(TextGeneration.TextGeneration, generation),
      Effect.provideService(FileSystem.FileSystem, fs),
    );
    return yield* ask({ ...input, modelSelection: selectionFrom(registry) });
  });
});
