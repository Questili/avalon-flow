import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import { ProviderRuntimeRecoveryService } from "../../orchestration-v2/ProviderRuntimeRecoveryService.ts";
import { isSealed, unlessSealed } from "./sealed.ts";

const noRecovery = {
  terminalizedRuns: 0,
  stoppedSessions: 0,
  closedRequests: 0,
  retiredEffects: 0,
  requeuedEffects: 0,
};

const recoverUnlessSealed = <A, E>(work: Effect.Effect<A, E>) =>
  Effect.flatMap(isSealed, (sealed): Effect.Effect<A | typeof noRecovery, E> =>
    sealed ? Effect.succeed(noRecovery) : work,
  );

// Even terminal subagent rows can make startup deliver a result and start a continuation.
export const withoutReplayRecovery = <A, E, R>(startup: Layer.Layer<A, E, R>) =>
  startup.pipe(
    Layer.updateService(ProviderRuntimeRecoveryService, (live) => ({
      recover: recoverUnlessSealed(live.recover),
      reconcile: (trigger) => recoverUnlessSealed(live.reconcile(trigger)),
      prepareForShutdown: unlessSealed(live.prepareForShutdown),
    })),
    Layer.updateService(OrchestratorV2, (live) => ({
      ...live,
      recoverDelegatedTasks: unlessSealed(live.recoverDelegatedTasks),
    })),
  );
