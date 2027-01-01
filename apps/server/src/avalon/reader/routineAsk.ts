import { avalonRouteModel } from "@t3tools/contracts/avalonModelRouting";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";

import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import {
  chooseLeadModel,
  companyDefaultModel,
  driverOf,
  isDevServer,
  leadModelProblem,
} from "../lead/leadModels.ts";
import { AvalonCompanyKey } from "../people/companyKey.ts";
import {
  makeSmallModel,
  type SmallModelAsk,
  SmallModelUnavailable,
  type SmallModelUnparsable,
} from "./smallModel.ts";

type HostModels = {
  readonly generation: TextGeneration.TextGeneration["Service"];
  readonly registry: ProviderRegistry["Service"];
  readonly settings: ServerSettingsService["Service"];
  readonly fs: FileSystem.FileSystem;
};

/**
 * The host's cheapest routine model, asked one question. The running server builds Avalon before
 * its models and attaches them once they exist, so they are looked up as each question is asked.
 */
export class RoutineModel extends Context.Service<
  RoutineModel,
  {
    readonly ask: <S extends Schema.Decoder<unknown>>(
      input: SmallModelAsk<S>,
    ) => Effect.Effect<
      S["Type"],
      SmallModelUnavailable | SmallModelUnparsable,
      S["DecodingServices"]
    >;
    /** Whether a signed-in AI account can answer; true where that can't be told. */
    readonly ready: Effect.Effect<boolean>;
    readonly attach: (models: HostModels) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/avalon/reader/routineAsk/RoutineModel") {}

const make = Effect.gen(function* () {
  let models: HostModels | undefined;
  const devServer = yield* isDevServer;
  const key = yield* Effect.serviceOption(AvalonCompanyKey);
  const sql = yield* Effect.serviceOption(SqlClient.SqlClient);
  const identity = yield* Effect.serviceOption(AvalonIdentity);
  /** What new agents run on, for when the host's own small model is on an account a team can't use. */
  const companyDefault =
    Option.isNone(sql) || Option.isNone(identity)
      ? Effect.succeed(null)
      : companyDefaultModel(identity.value.owner.orgId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql.value),
          Effect.orElseSucceed(() => null),
        );
  const routeFrom = Effect.fnUntraced(function* ({ registry, settings }: HostModels) {
    const host = yield* settings.getSettings;
    const providers = yield* registry.getProviders;
    const onPlan = Option.isNone(key) ? undefined : yield* key.value.rule;
    const problemOf = (candidate: ModelSelection) => {
      const listed = providers.find(({ instanceId }) => instanceId === candidate.instanceId);
      return (
        leadModelProblem(host, providers, candidate, devServer) ??
        (listed?.auth.status === "unauthenticated"
          ? `${listed.displayName ?? listed.instanceId} is signed out.`
          : undefined) ??
        onPlan?.(candidate.instanceId)
      );
    };
    const routed = avalonRouteModel({
      lane: "triage",
      flagship: host.textGenerationModelSelection,
      routineSetting: host.avalonBackgroundModelSelection,
      driverOf: (candidate) => driverOf(host, candidate),
      otherProviders: host.avalonNonClaudeAgents,
      devServer,
      problemOf,
    }).model;
    const model =
      onPlan?.(routed.instanceId) === undefined
        ? routed
        : chooseLeadModel({ own: routed, companyDefault: yield* companyDefault, problemOf }).model;
    return { model, problem: problemOf(model) };
  });
  return RoutineModel.of({
    ask: Effect.fnUntraced(function* (input) {
      if (models === undefined)
        return yield* new SmallModelUnavailable({
          generationDetail: "The host has none yet.",
          isMissing: true,
        });
      const ask = yield* makeSmallModel.pipe(
        Effect.provideService(TextGeneration.TextGeneration, models.generation),
        Effect.provideService(FileSystem.FileSystem, models.fs),
        (made) =>
          Option.isNone(key) ? made : Effect.provideService(made, AvalonCompanyKey, key.value),
      );
      return yield* ask({
        ...input,
        modelSelection: Effect.map(routeFrom(models), ({ model }) => model),
      });
    }),
    ready: Effect.suspend(() =>
      models?.generation.generateStructuredText === undefined
        ? Effect.succeed(false)
        : routeFrom(models).pipe(
            Effect.map(({ problem }) => problem === undefined),
            Effect.orElseSucceed(() => true),
          ),
    ),
    attach: Effect.fn("RoutineModel.attach")((given: HostModels) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          models = given;
        }),
        () =>
          Effect.sync(() => {
            if (models === given) models = undefined;
          }),
      ),
    ),
  });
});

export const layer = Layer.effect(RoutineModel, make);

/** Gives Avalon the host's models. They are asked for outright, so a server without them won't compile. */
export const attachModels = Layer.effectDiscard(
  Effect.gen(function* () {
    const routine = yield* RoutineModel;
    yield* routine.attach({
      generation: yield* TextGeneration.TextGeneration,
      registry: yield* ProviderRegistry,
      settings: yield* ServerSettingsService,
      fs: yield* FileSystem.FileSystem,
    });
  }),
);
