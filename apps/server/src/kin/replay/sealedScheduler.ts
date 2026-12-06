import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Scheduler from "../../scheduling/Scheduler.ts";
import { isSealed } from "./sealed.ts";

export const layer = Layer.unwrap(
  Effect.map(isSealed, (sealed) =>
    sealed
      ? Layer.succeed(Scheduler.Scheduler, {
          register: Effect.fn("KinReplay.skipSchedulerSource")((source: string) =>
            Effect.logInfo("Replay did not register scheduler source", { source }),
          ),
        })
      : Scheduler.layer,
  ),
);
