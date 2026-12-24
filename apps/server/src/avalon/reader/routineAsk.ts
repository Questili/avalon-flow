import { avalonRouteModel } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";

import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import { driverOf, isDevServer, leadModelProblem } from "../lead/leadModels.ts";
import { makeSmallModel, type SmallModelAsk } from "./smallModel.ts";

/** Asks the host's cheapest routine model one question. Undefined on a host without text generation. */
export const makeRoutineAsk = Effect.gen(function* () {
  const services = Option.all({
    generation: yield* Effect.serviceOption(TextGeneration.TextGeneration),
    settings: yield* Effect.serviceOption(ServerSettingsService),
    fs: yield* Effect.serviceOption(FileSystem.FileSystem),
  });
  if (Option.isNone(services)) return undefined;
  const { generation, settings, fs } = services.value;
  const ask = yield* makeSmallModel.pipe(
    Effect.provideService(TextGeneration.TextGeneration, generation),
    Effect.provideService(FileSystem.FileSystem, fs),
  );
  const devServer = yield* isDevServer;
  const registry = yield* Effect.serviceOption(ProviderRegistry);
  const modelSelection = Effect.gen(function* () {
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
  return <S extends Schema.Decoder<unknown>>(input: SmallModelAsk<S>) =>
    ask({ ...input, modelSelection });
});
