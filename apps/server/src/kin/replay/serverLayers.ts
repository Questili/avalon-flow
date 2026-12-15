import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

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
import { KinConnections } from "../connections/ConnectionsService.ts";
import * as DevFakes from "../connections/DevFakes.ts";
import * as Marking from "../connections/marking.ts";
import { withoutReplayRecovery } from "./runtimeRecovery.ts";
import * as Seal from "./sealed.ts";

export { analytics, providerInstances, usageSources } from "./hostServices.ts";
export { offlineInstallers } from "./providerInstallers.ts";
export { companyGateway } from "../mcp/companyGateway.ts";
export { agentScope } from "../fence/scope.ts";
export { safeGitLayer as safeGit } from "../fence/safeGit.ts";
export { recordRoutes } from "../http/routeTable.ts";
export { layerRoutes } from "../layer.ts";

export const proofKeySessions = ProofKeySessions.layer;
export const bankAlertReader = Layer.merge(BankAlertReader.layer, DevFakes.decisionModel);
const attachDecisionModel = Layer.effectDiscard(
  Effect.gen(function* () {
    const kin = yield* Kin.KinServer;
    const model = yield* Marking.KinDecisionModel;
    if (Option.isSome(kin.services)) {
      yield* Context.get(kin.services.value, KinConnections).attachDecisionModel(model);
    }
  }),
);
export const mcpLayer = (entry: Parameters<typeof Kin.mcpLayer>[0]) =>
  Layer.merge(Kin.mcpLayer(entry), attachDecisionModel).pipe(Layer.provide(bankAlertReader));

export const registry = <E, R>(settings: Layer.Layer<ServerSettingsService, E, R>) =>
  Kin.mcpRegistryLayer(McpSessionRegistry.layer, settings);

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

export const withRunningKin = <E, R, E2, R2>(
  base: Layer.Layer<McpSessionRegistry.McpSessionRegistry, E, R>,
  settings: Layer.Layer<ServerSettingsService, E2, R2>,
) =>
  Kin.mcpRegistryLayer(base, settings).pipe(
    Layer.provide(Layer.succeed(ReferenceRates.HostFetches, true)),
  );

type SignalListener = (signal: NodeJS.Signals) => void;
interface SignalHost {
  readonly on: (event: "SIGINT" | "SIGTERM", listener: SignalListener) => unknown;
  readonly off: (event: "SIGINT" | "SIGTERM", listener: SignalListener) => unknown;
  readonly exit: (code: number) => unknown;
  readonly now: () => number;
}
const processSignals: SignalHost = {
  on: (event, listener) => process.on(event, listener),
  off: (event, listener) => process.off(event, listener),
  exit: (code) => process.exit(code),
  now: () => performance.now(),
};
// A reflex double Ctrl-C, or one signal sent to the whole process group, arrives twice at once.
const SECOND_SIGNAL_AFTER_MS = 500;

/**
 * The runtime stops cleanly on the first SIGINT or SIGTERM and ignores the next, so a stop held
 * by a slow outside request could only be killed. A second signal exits at once; the next start
 * recovers what the clean stop didn't finish.
 */
export const exitOnSecondSignal = (host: SignalHost = processSignals) =>
  Layer.effectDiscard(
    Effect.acquireRelease(
      Effect.sync(() => {
        let firstAt = 0;
        const again: SignalListener = (signal) => {
          if (host.now() - firstAt < SECOND_SIGNAL_AFTER_MS) return;
          host.exit(signal === "SIGINT" ? 130 : 143);
        };
        const first: SignalListener = () => {
          firstAt = host.now();
          host.off("SIGINT", first);
          host.off("SIGTERM", first);
          host.on("SIGINT", again);
          host.on("SIGTERM", again);
        };
        host.on("SIGINT", first);
        host.on("SIGTERM", first);
        return [first, again];
      }),
      (listeners) =>
        Effect.sync(() => {
          for (const listener of listeners) {
            host.off("SIGINT", listener);
            host.off("SIGTERM", listener);
          }
        }),
    ),
  );

export const beforeServing = <A, E, R>(application: Layer.Layer<A, E, R>) =>
  application.pipe(
    Layer.provide(ToolBlockStarts.layer),
    Layer.provide(Seal.layer.pipe(Layer.provide(ManagedPolicy.layer))),
    Layer.provide(exitOnSecondSignal()),
  );
