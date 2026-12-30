import type { AvalonChatError } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCheckProgress } from "@t3tools/contracts/avalonEngine";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

type Checking = Stream.Stream<AvalonEngineCheckProgress, AvalonChatError>;
type Heard = AvalonEngineCheckProgress | Exit.Exit<never, AvalonChatError> | null;

/**
 * A check takes minutes, so it carries on when whoever asked for it leaves. Anyone who asks for the
 * same one meanwhile, a person or an agent, hears the one that is running.
 */
export const makeJoinedChecks = (scope: Scope.Scope) => {
  const running = new Map<string, SubscriptionRef.SubscriptionRef<Heard>>();
  const join = (key: string, check: Checking): Checking =>
    Stream.unwrap(
      Effect.gen(function* () {
        const had = running.get(key);
        const heard = had ?? (yield* SubscriptionRef.make<Heard>(null));
        if (had === undefined) {
          running.set(key, heard);
          yield* check.pipe(
            Stream.runForEach((step) => SubscriptionRef.set(heard, step)),
            Effect.onExit((exit) =>
              Effect.andThen(
                Effect.sync(() => running.delete(key)),
                Exit.isFailure(exit)
                  ? SubscriptionRef.set(heard, Exit.failCause(exit.cause))
                  : Effect.void,
              ),
            ),
            Effect.exit,
            Effect.forkIn(scope),
          );
        }
        return SubscriptionRef.changes(heard).pipe(
          Stream.mapEffect((step) =>
            step !== null && Exit.isExit(step) ? step : Effect.succeed(step),
          ),
          Stream.filter((step) => step !== null),
          Stream.takeUntil((step) => step._tag === "finished"),
        );
      }),
    );
  return { join, isRunning: (key: string) => running.has(key) };
};
