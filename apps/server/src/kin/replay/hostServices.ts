import { UsageLimitSourceError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Providers from "../../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstanceRegistryMutator } from "../../provider/ProviderInstanceRegistryMutator.ts";
import { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
import { AnalyticsService } from "../../telemetry/AnalyticsService.ts";
import { UsageLimitSources } from "../../usage/UsageLimitSources.ts";
import { isSealed } from "./sealed.ts";

const replayOnly = <A, E, R, E2, R2>(offline: Layer.Layer<A, E, R>, live: Layer.Layer<A, E2, R2>) =>
  Layer.unwrap(
    Effect.map(isSealed, (sealed): Layer.Layer<A, E | E2, R | R2> => (sealed ? offline : live)),
  );

export const providerInstances = <E, R>(
  live: Layer.Layer<Providers.ProviderInstanceRegistry | ProviderInstanceRegistryMutator, E, R>,
) =>
  replayOnly(
    Providers.layer<never>({ drivers: [], configMap: {} }).pipe(
      Layer.provide(
        Layer.succeed(SecretResolver, {
          read: Effect.fn("ReplaySecrets.read")((refs) =>
            Effect.succeed(refs.map(() => undefined)),
          ),
          invalidate: Effect.fn("ReplaySecrets.invalidate")(() => Effect.void),
          label: Effect.fn("ReplaySecrets.label")((id) => Effect.succeed(id)),
        }),
      ),
    ),
    live,
  );

export const analytics = <E, R>(live: Layer.Layer<AnalyticsService, E, R>) =>
  replayOnly(
    Layer.succeed(AnalyticsService, {
      record: Effect.fn("ReplayAnalytics.record")(() => Effect.succeed(false)),
      recordOwners: Effect.fn("ReplayAnalytics.recordOwners")(() => Effect.void),
      flush: Effect.void,
    }),
    live,
  );

export const usageSources = <E, R>(live: Layer.Layer<UsageLimitSources, E, R>) =>
  replayOnly(
    Layer.succeed(UsageLimitSources, {
      current: Effect.succeed([]),
      streamChanges: Stream.make([]).pipe(Stream.concat(Stream.never)),
      refresh: Effect.void,
      consumeResetCredit: Effect.fn("ReplayUsageSources.consumeResetCredit")(() =>
        Effect.fail(
          new UsageLimitSourceError({ detail: "Usage refresh is off in a sealed replay." }),
        ),
      ),
    }),
    live,
  );
