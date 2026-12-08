import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig, layerTest } from "../../config.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { validate } from "./sealed.ts";

const when = (
  stamp: boolean,
  requested: boolean,
  options: {
    dev?: boolean;
    hostPolicy?: boolean;
    checkout?: string;
    host?: string;
    tail?: boolean;
    launched?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    if (stamp) {
      yield* sql`CREATE TABLE kin_replay_seal (taken_at INTEGER NOT NULL)`;
      yield* sql`INSERT INTO kin_replay_seal VALUES (1234)`;
    }
    return yield* validate();
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        makeMigratedSqliteLayer(),
        ManagedPolicy.layerTest(
          options.hostPolicy ? { schemaVersion: 1, organization: "Fixture" } : undefined,
        ),
        Layer.effect(
          ServerConfig,
          Effect.map(ServerConfig, (config) => ({
            ...config,
            devUrl: options.dev === false ? undefined : new URL("http://localhost:12345"),
            host: options.host,
            tailscaleServeEnabled: options.tail ?? false,
          })),
        ).pipe(Layer.provide(layerTest("/private/tmp", { prefix: "replay-seal-" }))),
      ).pipe(
        Layer.provideMerge(
          Layer.merge(
            NodeServices.layer,
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                ...(requested ? { KIN_SEALED: "1" } : {}),
                ...(options.launched === false ? {} : { KIN_REPLAY_LAUNCHED: "1" }),
                ...(options.checkout === undefined ? {} : { KIN_CHECKOUT: options.checkout }),
              }),
            ),
          ),
        ),
      ),
    ),
  );

describe("replay seal", () => {
  it.effect("allows ordinary databases normally and returns the recorded time for sealed dev", () =>
    Effect.gen(function* () {
      assert.isNull(yield* when(false, false));
      assert.deepEqual(yield* when(true, true), { takenAt: 1234 });
    }),
  );

  it.effect("fails closed for either mismatch and for each live host marker", () =>
    Effect.gen(function* () {
      for (const check of [
        when(true, false),
        when(false, true),
        when(true, true, { dev: false }),
        when(true, true, { checkout: "/fixture" }),
        when(true, true, { hostPolicy: true }),
        when(true, true, { host: "0.0.0.0" }),
        when(true, true, { tail: true }),
      ]) {
        const failure = yield* Effect.flip(check);
        assert.strictEqual(failure._tag, "KinSealError");
      }
    }),
  );

  it.effect("tells a hand-started sealed server to use the launcher", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(when(true, true, { launched: false }));
      assert.include(failure.message, "kv replay up");
    }),
  );
});
