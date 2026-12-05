import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { allowsConnect } from "../../policy/managedLimits.ts";
import * as ServerRuntimeStartup from "../../serverRuntimeStartup.ts";
import type { ServerSettingsService } from "../../serverSettings.ts";
import * as ProofKeySessions from "../auth/ProofKeySessions.ts";
import * as Kin from "../layer.ts";
import * as ToolBlockStarts from "../reply/ToolBlockStarts.ts";
import * as ReferenceRates from "../work/referenceRates.ts";
import * as BankAlertReader from "../work/statements/BankAlertReader.ts";
import { withoutReplayRecovery } from "./runtimeRecovery.ts";
import * as Seal from "./sealed.ts";

export { analytics, providerInstances, usageSources } from "./hostServices.ts";
export { offlineInstallers } from "./providerInstallers.ts";
export { layerRoutes } from "../layer.ts";

export const proofKeySessions = ProofKeySessions.layer;
export const bankAlertReader = BankAlertReader.layer;
export const mcpLayer = (entry: Parameters<typeof Kin.mcpLayer>[0]) =>
  Kin.mcpLayer(entry).pipe(Layer.provide(bankAlertReader));

export const registry = <E, R, E2, R2>(
  settings: Layer.Layer<ServerSettingsService, E, R>,
  environment: Layer.Layer<ServerEnvironment, E2, R2>,
) => Kin.mcpRegistryLayer(McpSessionRegistry.layer, settings).pipe(Layer.provide(environment));

export const workers = <E, R, E2 = never, R2 = never>(
  first: Layer.Layer<never, E, R>,
  second?: Layer.Layer<never, E2, R2>,
) =>
  Layer.unwrap(
    Effect.map(Seal.isSealed, (sealed): Layer.Layer<never, E | E2, R | R2> =>
      sealed ? Layer.empty : second === undefined ? first : Layer.merge(first, second),
    ),
  );

export const startupLayer = (
  options: Parameters<typeof ServerRuntimeStartup.layerWithOptions>[0],
) => withoutReplayRecovery(ServerRuntimeStartup.layerWithOptions(options));

export const connectAllowed = Effect.gen(function* () {
  return !(yield* Seal.isSealed) && allowsConnect(yield* ManagedPolicy.ManagedPolicy);
});

export const withRunningKin =
  <A, E, R>(registry: Layer.Layer<A, E, R>) =>
  <B, E2, R2>(application: Layer.Layer<B, E2, R2>) =>
    application.pipe(
      Layer.provideMerge(
        registry.pipe(Layer.provide(Layer.succeed(ReferenceRates.HostFetches, true))),
      ),
    );

export const beforeServing = <A, E, R>(application: Layer.Layer<A, E, R>) =>
  application.pipe(
    Layer.provide(ToolBlockStarts.layer),
    Layer.provide(Seal.layer.pipe(Layer.provide(ManagedPolicy.layer))),
  );
