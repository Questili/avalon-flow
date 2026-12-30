import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonRefreshRpcs, type AvalonRefreshTopic } from "@t3tools/contracts/avalonRefresh";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as RpcGroup from "effect/rpc/RpcGroup";

import type { resolveCliAuthConfig } from "../../cli/config.ts";
import * as ServerConfig from "../../config.ts";
import { readPersistedServerRuntimeState } from "../../serverRuntimeState.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuthRuntime.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { openRemote } from "./openRemote.ts";

class AvalonAnnounceError extends Schema.TaggedError<AvalonAnnounceError>()("AvalonAnnounceError", {
  message: Schema.String,
}) {}
const group = RpcGroup.make(...AvalonRefreshRpcs);
type CliConfig = Effect.Success<ReturnType<typeof resolveCliAuthConfig>>;

/**
 * What an `avalon` CLI write touched, kept in this process: its commits never reach the server's hub,
 * so the running server is told afterwards (`announceToServer`).
 */
export const cliChanges = () => {
  const touched = new Map<AvalonOrgId, { topics: Set<AvalonRefreshTopic>; records: boolean }>();
  const entry = (orgId: AvalonOrgId) => {
    const held = touched.get(orgId) ?? { topics: new Set<AvalonRefreshTopic>(), records: false };
    touched.set(orgId, held);
    return held;
  };
  return {
    // A rolled-back write is announced too: a needless re-read costs less than a missed one.
    layer: Layer.succeed(AvalonRefreshObserver, {
      touch: Effect.fn("AvalonCli.touch")((orgId: AvalonOrgId, topic: AvalonRefreshTopic) =>
        Effect.sync(() => {
          entry(orgId).topics.add(topic);
        }),
      ),
    }),
    records: (orgId: AvalonOrgId) => {
      entry(orgId).records = true;
    },
    all: () =>
      [...touched].map(([orgId, held]) => ({
        orgId,
        topics: [...held.topics],
        records: held.records,
      })),
  };
};

/** Like `cliChanges`, but only what committed: a host auth revoke that rolls back tells nobody. */
export const cliCommits = () => {
  const touched = new Map<AvalonOrgId, Set<AvalonRefreshTopic>>();
  return {
    layer: Layer.effect(
      AvalonRefreshObserver,
      Effect.map(SqlClient.SqlClient, (sql) => ({
        touch: (orgId: AvalonOrgId, topic: AvalonRefreshTopic) =>
          sql.afterCommit(
            Effect.sync(() => {
              touched.set(orgId, (touched.get(orgId) ?? new Set()).add(topic));
            }),
          ),
      })),
    ),
    all: () =>
      [...touched].map(([orgId, topics]) => ({ orgId, topics: [...topics], records: false })),
  };
};

/** Tells the running server what this process changed; with none running, no screen is open. */
export const announceToServer = Effect.fn("avalon.cli.announce")(function* (
  config: CliConfig,
  changes: ReturnType<ReturnType<typeof cliChanges>["all"]>,
) {
  if (changes.length === 0) return;
  yield* Effect.gen(function* () {
    const state = yield* readPersistedServerRuntimeState(config.serverRuntimeStatePath);
    if (Option.isNone(state)) return;
    const client = yield* openRemote(
      state.value.origin,
      group,
      "Avalon Flow CLI",
      new AvalonAnnounceError({ message: "unreachable" }),
    );
    for (const change of changes) yield* client["avalon.refreshes.announce"](change);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.merge(
        EnvironmentAuth.layerRuntime.pipe(
          Layer.provide(ServerConfig.layer(config)),
          Layer.provide(Layer.succeed(References.MinimumLogLevel, "Warn")),
        ),
        FetchHttpClient.layer,
      ),
    ),
    Effect.catchCause(() =>
      Console.error(
        "Saved. Avalon Flow's running server couldn't be told, so screens already open show it once they are opened again.",
      ),
    ),
  );
});
