import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Semaphore from "effect/Semaphore";

const HeldLock = Context.Reference<Semaphore.Semaphore | null>(
  "@t3tools/server/avalon/auth/reentrantLock/HeldLock",
  { defaultValue: () => null },
);

/**
 * T3's sign-in lock, which its holder may take again. Our sign-out, key removal and recovery code
 * must take it before they open a transaction: waiting for it inside one stops the database, and
 * so the holder it waits for. The auth calls they make in there take it too.
 */
export const reentrantLock = (lock: Semaphore.Semaphore) => ({
  withPermits:
    (permits: 1) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.flatMap(HeldLock, (held) =>
        held === lock
          ? effect
          : lock.withPermits(permits)(Effect.provideService(effect, HeldLock, lock)),
      ),
});
