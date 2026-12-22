import type { AvalonMessageRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

export type AvalonDocAsk = "ask" | "change" | "suggest";

export interface AvalonPendingRef {
  readonly ref: AvalonMessageRef;
  readonly intent: AvalonDocAsk;
}

/** One waiting reference per chat, set where a doc is read and taken where the chat is typed. */
export const avalonPendingRefAtom = Atom.family((chat: string) =>
  Atom.make<AvalonPendingRef | null>(null).pipe(
    Atom.keepAlive,
    Atom.withLabel(`avalon:pending-ref:${chat}`),
  ),
);

export const avalonPendingRefKey = (environmentId: string, chatId: string) =>
  `${environmentId}\u0000${chatId}`;
