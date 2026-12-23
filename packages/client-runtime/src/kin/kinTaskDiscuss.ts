import type { KinChatTaskRef, KinChatTaskState } from "@t3tools/contracts";
import { mSource, msg, select, type M } from "gt-i18n";

import { kinWorkDueDays, kinWorkDueText, type KinWorkNames } from "./kinWork.ts";

export type KinTaskChatContext = { readonly key: string; readonly title: string };

/** The task pinned on top of its chat: where it stands, when it is due, and its steps. */
export interface KinTaskPinView {
  readonly title: string;
  readonly state: KinChatTaskState;
  /** "Fri 18 Dec"; null with no date or once it is closed. */
  readonly due: string | null;
  readonly late: boolean;
  /** Null without steps, and once it is closed. */
  readonly steps: { readonly done: number; readonly total: number } | null;
  readonly closed: boolean;
  /** Who holds it, by name; null from an older host. */
  readonly holder: string | null;
  /** The first unticked step's words; null with none, once closed, and from an older host. */
  readonly nextStep: string | null;
}

export function kinTaskPinView(
  task: KinChatTaskRef,
  names: Pick<KinWorkNames, "zone" | "readerZone">,
  now: Date,
): KinTaskPinView {
  const closed = task.state === "done" || task.state === "dropped";
  const days = closed ? null : kinWorkDueDays(task, names, now);
  return {
    title: task.title,
    state: task.state,
    due: closed || task.dueAt === null ? null : kinWorkDueText(task, names, now),
    late: !closed && (task.late || (days !== null && days < 0)),
    steps: closed ? null : (task.steps ?? null),
    closed,
    holder: task.holderName ?? null,
    nextStep: closed ? null : (task.nextStep ?? null),
  };
}

/** A dropped task's chat stays to read; nobody writes in it. */
export const kinTaskChatReadOnly = (task: KinChatTaskRef | undefined) => task?.state === "dropped";

/** The task chats whose task's title holds what was typed, for search. */
export function kinTaskChatsMatching<C extends { readonly task?: KinChatTaskRef | undefined }>(
  chats: ReadonlyArray<C>,
  text: string,
): ReadonlyArray<C & { readonly task: KinChatTaskRef }> {
  const words = text.trim().toLocaleLowerCase();
  if (words === "") return [];
  return chats.filter(
    (chat): chat is C & { readonly task: KinChatTaskRef } =>
      chat.task !== undefined && chat.task.title.toLocaleLowerCase().includes(words),
  );
}

/** What a task's Discuss card and chat say, whole, on web and phone. */
export const KIN_TASK_DISCUSS_COPY = {
  dropped: msg`This task was dropped, so its chat is read only.`,
  join: msg`You're not in this chat yet. Opening it adds you.`,
  solo: msg`Only you are on this task. Pick who to talk it over with.`,
  notOpened: msg`The chat didn't open.`,
  noMessages: msg`No messages yet.`,
  /** Under the holder in a task chat's members, where Remove would be. */
  holderStays: msg`Holds this task, so stays in this chat. Hand the task over first.`,
};

/** Said before anyone is added to a task's chat: the host puts them on the task as well. */
export const kinTaskChatAddsText = (title: string, resolve: M = mSource): string =>
  resolve(msg`Anyone you add is put on ${{ title }} too.`);

/** The pinned task's parts in words: state, due, steps, holder and the next step; null where absent. */
export function kinTaskPinWords(view: KinTaskPinView, resolve: M = mSource) {
  return {
    state: resolve(
      msg`${select(
        { state: view.state },
        {
          open: "Not started",
          doing: "In progress",
          waiting: "Waiting",
          done: "Done",
          other: "Dropped",
        },
      )}`,
    ),
    due:
      view.due === null
        ? null
        : view.late
          ? resolve(msg`Late, due ${{ day: view.due }}`)
          : resolve(msg`Due ${{ day: view.due }}`),
    steps:
      view.steps === null
        ? null
        : resolve(msg`${{ done: view.steps.done }} of ${{ total: view.steps.total }} steps`),
    holder: view.holder,
    next: view.nextStep === null ? null : resolve(msg`Next: ${{ step: view.nextStep }}`),
  };
}
