import {
  KIN_TASK_DISCUSS_COPY,
  kinTaskDiscussMembersText,
  kinTaskDiscussStartText,
} from "@t3tools/client-runtime/kin/kinTaskDiscuss";
import { part, plural, useGT, useMessages, type M } from "gt-react-native";

type GT = ReturnType<typeof useGT>;

/** A task's Discuss card, its picker, its pinned task and its unread pill, in the reader's language. */
export const kinTaskDiscussWords = (gt: GT, resolve: M) => ({
  title: gt({ context: "heading: talk a task over with its people" })`Discuss`,
  noMessages: resolve(KIN_TASK_DISCUSS_COPY.noMessages),
  join: resolve(KIN_TASK_DISCUSS_COPY.join),
  dropped: resolve(KIN_TASK_DISCUSS_COPY.dropped),
  solo: resolve(KIN_TASK_DISCUSS_COPY.solo),
  pickTitle: gt({ context: "sheet title: who to discuss a task with" })`Discuss with`,
  yourAgent: gt`Your agent`,
  directChat: gt`Direct chat`,
  teammates: gt`Teammates`,
  noTeammates: gt`Nobody else is on the team yet.`,
  notOpened: resolve(KIN_TASK_DISCUSS_COPY.notOpened),
  taskChats: gt`Task chats`,
  taskChat: gt`Task chat`,
  lateTaskChat: gt`Late task chat`,
  openTask: gt`Opens the task`,
  openChat: gt`Opens the chat`,
  lostDraft: gt`You can no longer see that chat. What you were writing is copied.`,
  /** "Start a chat with Priya and Daniel": who a task's chat would hold besides the reader. */
  start: (names: ReadonlyArray<string>) => kinTaskDiscussStartText(names, resolve),
  /** Who a task's chat holds: "You and Priya", "You, Priya and Daniel"; without "You" when not in it. */
  members: (names: ReadonlyArray<string>, withYou: boolean) =>
    kinTaskDiscussMembersText(names, withYou, resolve),
  unread: (count: number) =>
    gt`${plural(
      { count },
      {
        one: part`${{ count }} unread message`,
        other: part`${{ count }} unread messages`,
      },
    )}`,
});

export type KinTaskDiscussWords = ReturnType<typeof kinTaskDiscussWords>;

/** The Discuss words in the language on screen. */
export const useKinTaskDiscussWords = () => kinTaskDiscussWords(useGT(), useMessages());
