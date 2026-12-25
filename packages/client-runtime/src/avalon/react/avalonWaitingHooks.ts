// oxlint-disable effecttsgo/global-date -- A message's time, read in a React handler outside an Effect runtime.
import { useAtomValue } from "@effect/atom-react";
import type { AvalonMessage, AvalonMessageId, AvalonPresence } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";

import { avalonNowMs } from "../avalonNow.ts";
import {
  AVALON_WAITING_EMPTY,
  avalonWaitingAdd,
  avalonWaitingChatView,
  avalonWaitingCount,
  avalonWaitingNow,
  avalonWaitingRows,
  avalonWaitingRunGoing,
  type AvalonWaitingChat,
  type AvalonWaitingItem,
  type AvalonWaitingRow,
  type AvalonWaitingState,
} from "../avalonWaiting.ts";
import type { AvalonWaitingChatKey, AvalonWaitingStore } from "../avalonWaitingStore.ts";
import type { AvalonWaitingWatcher } from "../avalonWaitingWatcher.ts";

const NO_WAITING = Atom.make<AvalonWaitingState>(AVALON_WAITING_EMPTY);
const NO_COUNT = Atom.make<string | null>(null);

export interface AvalonWaitingControls {
  /** The person may set a message to wait now: a direct chat whose agent's run is going. */
  readonly offered: boolean;
  readonly rows: ReadonlyArray<AvalonWaitingRow>;
  /** "2 waiting" or "2 held"; null with none. */
  readonly count: string | null;
  /**
   * "added" once this device has saved it. "notOffered": nothing is going to wait behind, so the
   * caller sends it. "notSaved": nothing was kept; the caller keeps the text and says so.
   */
  readonly add: (
    body: string,
    replyTo?: {
      readonly messageId: AvalonMessageId;
      readonly author: string;
      readonly line: string;
    } | null,
  ) => Promise<"added" | "notOffered" | "notSaved">;
  /** Stop was pressed here on that wake-up. */
  readonly stopped: (wakeupId: string) => void;
  readonly sendNow: (id: string) => Promise<void>;
  readonly sendAll: () => Promise<void>;
  readonly remove: (id: string) => Promise<void>;
  /** Takes the message out for the composer to edit; null if another window has it or it is gone. */
  readonly take: (id: string) => Promise<string | null>;
  /**
   * Atomically claims and validates the full item (body and any quoted reply) before removing it.
   * When `accept` returns false, the item stays untouched at its original position and held state.
   */
  readonly takeItem?: (
    id: string,
    accept?: (item: AvalonWaitingItem) => boolean,
  ) => Promise<AvalonWaitingItem | null>;
  /** Fallback restore hook for custom waiting controls whose `takeItem` ignores `accept`. */
  readonly restoreItem?: (item: AvalonWaitingItem) => Promise<boolean>;
}

/**
 * A chat's waiting messages on this device. The open chat tells the app's one watcher what it
 * shows of its runs; leaving it hands the chat back to the Chats list row, and nothing is held.
 */
export function useAvalonWaiting(
  store: AvalonWaitingStore,
  watcher: AvalonWaitingWatcher,
  input: {
    /** Null until the host has said who is signed in. */
    readonly key: AvalonWaitingChatKey | null;
    readonly chat: AvalonWaitingChat;
    /** The chat's stream is connected and caught up. */
    readonly live: boolean;
    readonly presence: ReadonlyArray<AvalonPresence>;
    readonly messages: ReadonlyArray<AvalonMessage>;
  },
): AvalonWaitingControls {
  const { key, chat, live, presence, messages } = input;
  const { session } = store;
  const state = useAtomValue(key === null ? NO_WAITING : store.chatAtom(key));
  const environmentId = key?.environmentId ?? null;
  const personId = key?.personId ?? null;
  const chatId = key?.chatId ?? null;
  const agentId = chat?.kind === "direct" ? chat.agentId : null;
  const chatKind = chat?.kind ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the app's watcher, outside React, what this chat shows of its runs; the watcher sends or holds
  useEffect(() => {
    if (environmentId === null || personId === null || chatId === null) return;
    const shown =
      chatKind === null
        ? null
        : chatKind === "other"
          ? ({ kind: "other" } as const)
          : agentId === null
            ? null
            : ({ kind: "direct", agentId } as const);
    watcher.show({ environmentId, personId, chatId }, { chat: shown, live, presence, messages });
  }, [watcher, environmentId, personId, chatId, chatKind, agentId, live, presence, messages]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the chat back to the watcher's Chats list view when it leaves the screen
  useEffect(() => {
    if (environmentId === null || personId === null || chatId === null) return;
    return () => watcher.hide({ environmentId, personId, chatId });
  }, [watcher, environmentId, personId, chatId]);

  const view =
    agentId === null
      ? null
      : avalonWaitingChatView({ session, live, agentId, presence, messages, now: avalonNowMs() });
  const rows = avalonWaitingRows(state.items, session);
  const waitingNow = state.items.some((item) => avalonWaitingNow(item, session));
  const offered =
    key !== null &&
    view !== null &&
    (avalonWaitingRunGoing(view) || (live && waitingNow && state.watch?.kind === "next"));

  return {
    offered,
    rows,
    count: avalonWaitingCount(rows),
    add: async (body, replyTo) => {
      if (key === null || view === null) return "notOffered";
      const message = {
        id: store.makeId(),
        body,
        createdAt: new Date(avalonNowMs()).toISOString(),
        ...(replyTo == null
          ? {}
          : {
              replyTo: replyTo.messageId,
              replyQuote: { author: replyTo.author, line: replyTo.line },
            }),
      };
      return watcher.add(key, message.id, (current) => avalonWaitingAdd(current, view, message));
    },
    stopped: (wakeupId) => {
      if (key !== null) void watcher.stopped(key, wakeupId);
    },
    sendNow: async (id) => {
      if (key !== null) await watcher.sendNow(key, id);
    },
    sendAll: async () => {
      if (key === null) return;
      // Another open window's waiting ones are that window's to send.
      for (const item of store.read(key).items)
        if (item.elsewhere !== true && !(await watcher.sendNow(key, item.id))) return;
    },
    remove: async (id) => {
      if (key !== null) await watcher.remove(key, id);
    },
    take: async (id) => (key === null ? null : watcher.take(key, id)),
    takeItem: async (id, accept) => (key === null ? null : watcher.takeItem(key, id, accept)),
  };
}

/** What a Chats list row says in place of its preview: "2 waiting", "2 held", or nothing. */
export function useAvalonWaitingCount(
  store: AvalonWaitingStore,
  row: { readonly environmentId: string; readonly chatId: string } | null,
): string | null {
  return useAtomValue(row === null ? NO_COUNT : store.countAtom(row));
}
