import {
  AVALON_TASK_DISCUSS_COPY,
  avalonTaskDiscussMembersText,
  avalonTaskDiscussStartText,
} from "@t3tools/client-runtime/avalon/avalonTaskDiscuss";
import { part, plural, useGT, useMessages, type M } from "gt-react-native";

type GT = ReturnType<typeof useGT>;

/** A task's Discuss card, its picker, its pinned task and its unread pill, in the reader's language. */
export const avalonTaskDiscussWords = (gt: GT, resolve: M) => ({
  title: gt({ context: "heading: talk a task over with its people" })`Discuss`,
  noMessages: resolve(AVALON_TASK_DISCUSS_COPY.noMessages),
  join: resolve(AVALON_TASK_DISCUSS_COPY.join),
  dropped: resolve(AVALON_TASK_DISCUSS_COPY.dropped),
  solo: resolve(AVALON_TASK_DISCUSS_COPY.solo),
  pickTitle: gt({ context: "sheet title: who to discuss a task with" })`Discuss with`,
  yourAgent: gt`Your agent`,
  directChat: gt`Direct chat`,
  teammates: gt`Teammates`,
  noTeammates: gt`Nobody else is on the team yet.`,
  notOpened: resolve(AVALON_TASK_DISCUSS_COPY.notOpened),
  taskChats: gt`Task chats`,
  taskChat: gt`Task chat`,
  lateTaskChat: gt`Late task chat`,
  openTask: gt`Opens the task`,
  openChat: gt`Opens the chat`,
  lostDraft: gt`You can no longer see that chat. What you were writing is copied.`,
  /** "Start a chat with Priya and Daniel": who a task's chat would hold besides the reader. */
  start: (names: ReadonlyArray<string>) => avalonTaskDiscussStartText(names, resolve),
  /** Who a task's chat holds: "You and Priya", "You, Priya and Daniel"; without "You" when not in it. */
  members: (names: ReadonlyArray<string>, withYou: boolean) =>
    avalonTaskDiscussMembersText(names, withYou, resolve),
  unread: (count: number) =>
    gt`${plural(
      { count },
      {
        one: part`${{ count }} unread message`,
        other: part`${{ count }} unread messages`,
      },
    )}`,
});

export type AvalonTaskDiscussWords = ReturnType<typeof avalonTaskDiscussWords>;

/** The Discuss words in the language on screen. */
export const useAvalonTaskDiscussWords = () => avalonTaskDiscussWords(useGT(), useMessages());
