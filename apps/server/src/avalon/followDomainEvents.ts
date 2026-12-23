import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

export const reconnect =
  (name: string, schedule?: Schedule.Schedule<unknown>) =>
  <A, E, R>(watch: Effect.Effect<A, E, R>) =>
    // oxlint-disable-next-line t3code/no-unbounded-retry -- a host-lifetime event stream must reconnect until its owning scope closes.
    Effect.retry(watch, {
      schedule: schedule ?? Schedule.min([Schedule.exponential(1_000), Schedule.spaced(30_000)]),
      while: () => Effect.as(Effect.logWarning(`Avalon ${name}: reconnecting stream.`), true),
    });
