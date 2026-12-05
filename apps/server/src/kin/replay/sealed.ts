import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../config.ts";
import { ManagedPolicy } from "../../policy/ManagedPolicy.ts";

const SEAL_TABLE = "kin_replay_seal";

export class KinSealError extends Schema.TaggedError<KinSealError>()("KinSealError", {
  message: Schema.String,
}) {}

export class KinSealed extends Context.Reference<{ readonly takenAt: number } | null>(
  "t3/kin/replay/KinSealed",
  { defaultValue: () => null },
) {}

export const isSealed = Effect.map(KinSealed, (seal) => seal !== null);

export const unlessSealed = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.flatMap(isSealed, (sealed): Effect.Effect<A | void, E, R> =>
    sealed ? Effect.void : work,
  );

const requestedSeal = Config.String("KIN_SEALED").pipe(
  Config.withDefault(""),
  Config.map((value) => value === "1"),
);
const needsCopy = () => new KinSealError({ message: "KIN_SEALED needs an imported replay copy." });

export const hasStamp = Effect.fn("KinReplay.hasStamp")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows =
    yield* sql`SELECT 1 FROM sqlite_schema WHERE name = ${SEAL_TABLE} AND type = 'table'`;
  return rows.length > 0;
});

export const validate = Effect.fn("KinReplay.validate")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const requested = yield* requestedSeal;
  if (!(yield* hasStamp())) {
    if (requested) return yield* needsCopy();
    return null;
  }

  const config = yield* ServerConfig;
  const policy = yield* ManagedPolicy;
  const checkout = yield* Config.String("KIN_CHECKOUT").pipe(Config.option);
  if (
    !requested ||
    config.devUrl === undefined ||
    config.devUrl.protocol !== "http:" ||
    !isLocalLoopbackHost(config.devUrl.hostname) ||
    (config.host !== undefined && !isLocalLoopbackHost(config.host)) ||
    config.tailscaleServeEnabled ||
    Option.isSome(checkout) ||
    policy.hasInstalledPolicy
  )
    return yield* new KinSealError({
      message:
        "A stamped replay copy only runs in a loopback dev server with KIN_SEALED=1 and no host policy.",
    });

  if ((yield* Config.String("KIN_REPLAY_LAUNCHED").pipe(Config.withDefault(""))) !== "1")
    return yield* new KinSealError({ message: "Start this sealed copy with kv replay up." });

  const rows = yield* sql<{ readonly taken_at: number }>`SELECT taken_at FROM kin_replay_seal`;
  const takenAt = rows[0]?.taken_at;
  if (
    rows.length !== 1 ||
    takenAt === undefined ||
    !Number.isSafeInteger(takenAt) ||
    takenAt <= 0 ||
    takenAt > 8.64e15
  )
    return yield* new KinSealError({ message: "Invalid replay seal. Import the snapshot again." });
  return { takenAt };
});

export const layer = Layer.effect(
  KinSealed,
  Effect.gen(function* () {
    const { dbPath } = yield* ServerConfig;
    if (!(yield* (yield* FileSystem.FileSystem).exists(dbPath))) {
      if (yield* requestedSeal) return yield* needsCopy();
      return null;
    }
    return yield* validate().pipe(
      Effect.provide(NodeSqliteClient.layer({ filename: dbPath, readonly: true })),
    );
  }),
);
