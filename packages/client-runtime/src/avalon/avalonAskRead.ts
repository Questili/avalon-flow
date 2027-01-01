import type { AvalonAsksGetRpc, AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

export type AvalonAsksGetResult = typeof AvalonAsksGetRpc.successSchema.Type;
export type AvalonAskInPlaceCard =
  | { readonly kind: "line" }
  | { readonly kind: "card"; readonly ask: AvalonAsksGetResult };

const isAvalonChatError = (cause: unknown): cause is AvalonChatError =>
  typeof cause === "object" && cause !== null && Reflect.get(cause, "_tag") === "AvalonChatError";

/** One in-place read: the card, or a line for an ask the host won't give this reader. */
export const readAvalonAskInPlace = <E, R>(read: Effect.Effect<AvalonAsksGetResult, E, R>) =>
  read.pipe(
    Effect.map((ask): AvalonAskInPlaceCard => ({ kind: "card", ask })),
    Effect.catchIf(
      (cause) =>
        isAvalonChatError(cause) &&
        (cause.reason === "not_found" || cause.reason === "not_allowed"),
      () => Effect.succeed<AvalonAskInPlaceCard>({ kind: "line" }),
    ),
  );

/** Reads a card shown by id again, as no chat's stream brings its changes, and waits for it. */
export const rereadAvalonAsk = <A, E>(
  registry: AtomRegistry.AtomRegistry,
  read: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
): Promise<void> => {
  registry.refresh(read);
  return Effect.runPromise(
    AtomRegistry.getResult(registry, read, { suspendOnWaiting: true }).pipe(
      Effect.timeout("5 seconds"),
      Effect.ignore,
    ),
  );
};
