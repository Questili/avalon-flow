import type { KinMessageRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

export type KinDocAsk = "ask" | "change" | "suggest";

export interface KinPendingRef {
  readonly ref: KinMessageRef;
  readonly intent: KinDocAsk;
}

/** One waiting reference per chat, set where a doc, record, or Space is viewed and taken where the chat is typed. */
export const kinPendingRefAtom = Atom.family((chat: string) =>
  Atom.make<KinPendingRef | null>(null).pipe(
    Atom.keepAlive,
    Atom.withLabel(`kin:pending-ref:${chat}`),
  ),
);

export const kinPendingRefKey = (environmentId: string, chatId: string) =>
  `${environmentId}\u0000${chatId}`;

/** Pill label over the composer naming the doc, record, or Space the message is about. */
export const kinPendingRefAbout = (label: string) => msg`About: ${{ label }}`;

/** Accessible label for removing the composer's pending reference pill. */
export const kinPendingRefRemove = (label: string) => msg`Remove ${{ label }}`;
