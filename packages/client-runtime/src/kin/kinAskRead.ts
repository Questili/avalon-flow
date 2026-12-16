import type { KinAsksGetRpc, KinChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

export type KinAsksGetResult = typeof KinAsksGetRpc.successSchema.Type;
export type KinAskInPlaceCard =
  | { readonly kind: "line" }
  | { readonly kind: "card"; readonly ask: KinAsksGetResult };

const isKinChatError = (cause: unknown): cause is KinChatError =>
  typeof cause === "object" && cause !== null && Reflect.get(cause, "_tag") === "KinChatError";

/** One in-place read: the card, or a line for an ask the host won't give this reader. */
export const readKinAskInPlace = <E, R>(read: Effect.Effect<KinAsksGetResult, E, R>) =>
  read.pipe(
    Effect.map((ask): KinAskInPlaceCard => ({ kind: "card", ask })),
    Effect.catchIf(
      (cause) =>
        isKinChatError(cause) && (cause.reason === "not_found" || cause.reason === "not_allowed"),
      () => Effect.succeed<KinAskInPlaceCard>({ kind: "line" }),
    ),
  );
