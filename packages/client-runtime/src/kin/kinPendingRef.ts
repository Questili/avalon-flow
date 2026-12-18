import type { KinMessageRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

export type KinDocAsk = "ask" | "change" | "suggest";

export interface KinPendingRef {
  readonly ref: KinMessageRef;
  readonly intent: KinDocAsk;
}

/** One waiting reference per chat, set where a doc is read and taken where the chat is typed. */
export const kinPendingRefAtom = Atom.family((chat: string) =>
  Atom.make<KinPendingRef | null>(null).pipe(
    Atom.keepAlive,
    Atom.withLabel(`kin:pending-ref:${chat}`),
  ),
);

export const kinPendingRefKey = (environmentId: string, chatId: string) =>
  `${environmentId}\u0000${chatId}`;
