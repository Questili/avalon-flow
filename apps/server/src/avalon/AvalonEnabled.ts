import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

export class AvalonEnabled extends Context.Service<
  AvalonEnabled,
  {
    readonly enabled: boolean;
    readonly reportFailure: (cause: Cause.Cause<unknown>) => Effect.Effect<void>;
  }
>()("t3/avalon/AvalonEnabled") {}

export const layer = Layer.effect(
  AvalonEnabled,
  Effect.gen(function* () {
    const enabled = yield* Config.Boolean("AVALON_ENABLED").pipe(
      Config.withDefault(false),
      Effect.catch((error) =>
        Effect.logError("Avalon disabled: invalid AVALON_ENABLED.", error.message).pipe(
          Effect.as(false),
        ),
      ),
    );
    const reported = yield* Ref.make(false);
    return {
      enabled,
      reportFailure: Effect.fn("AvalonEnabled.reportFailure")(function* (cause) {
        if (!(yield* Ref.getAndSet(reported, true)))
          yield* Effect.logError("Avalon disabled: initialization failed.", Cause.pretty(cause));
      }),
    };
  }),
);
