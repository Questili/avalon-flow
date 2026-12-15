import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/**
 * Controls whether Kin's periodic background loops (Scheduler, retention prune, connection sweeps,
 * push recovery) start. Always on in production. Off on the migrated test database unless a test
 * asks with `makeMigratedSqliteLayer({ backgroundLoops: true })`; other test setups opt out via
 * `withoutBackgroundLoops`.
 */
class KinBackgroundLoops extends Context.Reference<boolean>("t3code/kin/KinBackgroundLoops", {
  defaultValue: () => true,
}) {}

export const backgroundLoopsEnabled = Effect.map(KinBackgroundLoops, (enabled) => enabled);

export const withoutBackgroundLoops: Layer.Layer<never> = Layer.succeed(KinBackgroundLoops, false);
