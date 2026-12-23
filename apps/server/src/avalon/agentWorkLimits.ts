import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

export const agentWorkLimits = Config.Boolean("AVALON_AGENT_WORK_LIMITS").pipe(
  Config.withDefault(false),
  Effect.catch((error) =>
    Effect.logError("Ignoring invalid AVALON_AGENT_WORK_LIMITS.", error.message).pipe(
      Effect.as(false),
    ),
  ),
);
