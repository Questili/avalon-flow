import type { AvalonMessageRef } from "@t3tools/contracts/avalonChat";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-i18n";

export type AvalonDocAsk = "ask" | "change" | "suggest";

export interface AvalonPendingRef {
  readonly ref: AvalonMessageRef;
  readonly intent: AvalonDocAsk;
}

/** One waiting reference per chat, set where a doc, record, or Space is viewed and taken where the chat is typed. */
export const avalonPendingRefAtom = Atom.family((chat: string) =>
  Atom.make<AvalonPendingRef | null>(null).pipe(
    Atom.keepAlive,
    Atom.withLabel(`avalon:pending-ref:${chat}`),
  ),
);

export const avalonPendingRefKey = (environmentId: string, chatId: string) =>
  `${environmentId}\u0000${chatId}`;

/** Pill label over the composer naming the doc, record, or Space the message is about. */
export const avalonPendingRefAbout = (label: string) => msg`About: ${{ label }}`;

/** Accessible label for removing the composer's pending reference pill. */
export const avalonPendingRefRemove = (label: string) => msg`Remove ${{ label }}`;
