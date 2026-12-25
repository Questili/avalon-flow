import { renameKinSettings } from "./fromKin.ts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Config from "effect/Config";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerConfig } from "../config.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import type { ServerSettingsService } from "../serverSettings.ts";
import * as ProofKeySessions from "./auth/ProofKeySessions.ts";
import * as Avalon from "./layer.ts";
import * as ToolBlockStarts from "./reply/ToolBlockStarts.ts";
import * as ReferenceRates from "./work/referenceRates.ts";
import { AvalonConnections } from "./connections/ConnectionsService.ts";
import * as DevFakes from "./connections/DevFakes.ts";
import * as Marking from "./connections/marking.ts";
import { attachHostModels } from "./reader/routineAsk.ts";

export { companyGateway } from "./mcp/companyGateway.ts";
export { agentScope } from "./fence/scope.ts";
export { safeGitLayer as safeGit } from "./fence/safeGit.ts";
export { recordRoutes } from "./http/routeTable.ts";
export { layerRoutes } from "./layer.ts";

export const proofKeySessions = ProofKeySessions.layer;
// Named by the server's own entry, which this fork leaves alone.
export const bankAlertReader = DevFakes.decisionModel;
const attachDecisionModel = Layer.effectDiscard(
  Effect.gen(function* () {
    const avalon = yield* Avalon.AvalonServer;
    const model = yield* Marking.AvalonDecisionModel;
    if (Option.isSome(avalon.services)) {
      yield* Context.get(avalon.services.value, AvalonConnections).attachDecisionModel(model);
    }
  }),
);
export const mcpLayer = (entry: Parameters<typeof Avalon.mcpLayer>[0]) =>
  Layer.mergeAll(Avalon.mcpLayer(entry), attachDecisionModel, attachHostModels).pipe(
    Layer.provide(bankAlertReader),
  );

export const registry = <E, R>(settings: Layer.Layer<ServerSettingsService, E, R>) =>
  Avalon.mcpRegistryLayer(McpSessionRegistry.layer, settings);

export const withRunningAvalon = <E, R, E2, R2>(
  base: Layer.Layer<McpSessionRegistry.McpSessionRegistry, E, R>,
  settings: Layer.Layer<ServerSettingsService, E2, R2>,
) =>
  Avalon.mcpRegistryLayer(base, settings).pipe(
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

// Imported copies can contain pending outbound work. Never open one as a live host.
class RetiredSnapshot extends Schema.TaggedError<RetiredSnapshot>()("RetiredSnapshot", {
  message: Schema.String,
}) {}
const rejectSnapshot = Layer.effectDiscard(
  Effect.gen(function* () {
    const refused = new RetiredSnapshot({ message: "Avalon Flow cannot serve a replay copy." });
    if ((yield* Config.String("AVALON_SEALED").pipe(Config.withDefault(""))) === "1")
      return yield* refused;
    const { dbPath } = yield* ServerConfig;
    if (!(yield* (yield* FileSystem.FileSystem).exists(dbPath))) return;
    const rows = yield* SqlClient.SqlClient.use(
      (sql) =>
        sql`SELECT 1 FROM sqlite_schema WHERE name IN ('avalon_replay_seal', 'kin_replay_seal') AND type = 'table'`,
    ).pipe(Effect.provide(NodeSqliteClient.layer({ filename: dbPath, readonly: true })));
    if (rows.length > 0) return yield* refused;
  }),
);

export const beforeServing = <A, E, R>(application: Layer.Layer<A, E, R>) =>
  application.pipe(
    Layer.provide(ToolBlockStarts.layer),
    Layer.provide(exitOnSecondSignal()),
    Layer.provide(renameKinSettings),
    Layer.provide(rejectSnapshot),
  );
