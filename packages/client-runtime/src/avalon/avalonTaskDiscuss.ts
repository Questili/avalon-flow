import type { AvalonChatTaskRef, AvalonChatTaskState } from "@t3tools/contracts/avalonChat";
import { mSource, msg, type M } from "gt-i18n";

import { avalonRecordStep } from "./avalonPins.ts";
import { avalonSearchText } from "./avalonSearchText.ts";
import { AVALON_ENGINE_COPY } from "./engine/copy.ts";
import { avalonDaysLateText } from "./engine/late.ts";
import { avalonWorkDueDays, avalonWorkDueText, type AvalonWorkNames } from "./avalonWork.ts";

export type AvalonTaskChatContext = { readonly key: string; readonly title: string };

/** The task pinned on top of its chat: where it stands, when it is due, and its steps. */
export interface AvalonTaskPinView {
  readonly title: string;
  readonly state: AvalonChatTaskState;
  /** The step it is on, in its Space's words; null where it has none. */
  readonly step: string | null;
  /** "Fri 18 Dec"; null with no date or once it is closed. */
  readonly due: string | null;
  readonly late: boolean;
  /** Whole days past its day; 0 when it isn't late, or only by a time today. */
  readonly daysLate: number;
  /** Null without steps, and once it is closed. */
  readonly steps: { readonly done: number; readonly total: number } | null;
  readonly closed: boolean;
  /** Who holds it, by name; null from an older host. */
  readonly holder: string | null;
  /** The first unticked step's words; null with none, once closed, and from an older host. */
  readonly nextStep: string | null;
}

export function avalonTaskPinView(
  task: AvalonChatTaskRef,
  names: Pick<AvalonWorkNames, "zone" | "readerZone">,
  now: Date,
): AvalonTaskPinView {
  const closed = task.state === "done" || task.state === "dropped";
  const days = closed ? null : avalonWorkDueDays(task, names, now);
  return {
    title: task.title,
    state: task.state,
    step: avalonRecordStep(task),
    due: closed || task.dueAt === null ? null : avalonWorkDueText(task, names, now),
    late: !closed && (task.late || (days !== null && days < 0)),
    daysLate: days === null ? 0 : Math.max(0, -days),
    steps: closed ? null : (task.steps ?? null),
    closed,
    holder: task.holderName ?? null,
    nextStep: closed ? null : (task.nextStep ?? null),
  };
}

/** A dropped task's chat stays to read; nobody writes in it. */
export const avalonTaskChatReadOnly = (task: AvalonChatTaskRef | undefined) =>
  task?.state === "dropped";

/** The task chats whose task's title holds what was typed, for search. */
export function avalonTaskChatsMatching<
  C extends { readonly task?: AvalonChatTaskRef | undefined },
>(chats: ReadonlyArray<C>, text: string): ReadonlyArray<C & { readonly task: AvalonChatTaskRef }> {
  const words = avalonSearchText(text);
  if (words === "") return [];
  return chats.filter(
    (chat): chat is C & { readonly task: AvalonChatTaskRef } =>
      chat.task !== undefined && avalonSearchText(chat.task.title).includes(words),
  );
}

/** What a task's Discuss card and chat say, whole, on web and phone. */
export const AVALON_TASK_DISCUSS_COPY = {
  dropped: msg`This is closed, so its chat is read only.`,
  /** Under the holder in a task chat's members, where Remove would be. */
  holderStays: msg`Looks after this, so stays in the chat. Hand it over first.`,
};

/** Said before anyone is added to a task's chat: the host puts them on the task as well. */
export const avalonTaskChatAddsText = (title: string, resolve: M = mSource): string =>
  resolve(msg`Anyone you add is put on ${{ title }} too.`);

/** The pinned task's parts in words: state, due, steps, holder and the next step; null where absent. */
export function avalonTaskPinWords(view: AvalonTaskPinView, resolve: M = mSource) {
  return {
    state: view.step,
    due:
      view.due === null
        ? null
        : view.late
          ? view.daysLate > 0
            ? `${avalonDaysLateText(view.daysLate, resolve)} · ${resolve(AVALON_ENGINE_COPY.dueOn(view.due))}`
            : resolve(msg`Late, due ${{ day: view.due }}`)
          : resolve(msg`Due ${{ day: view.due }}`),
    steps:
      view.steps === null
        ? null
        : resolve(msg`${{ done: view.steps.done }} of ${{ total: view.steps.total }} steps`),
    holder: view.holder,
    next: view.nextStep === null ? null : resolve(msg`Next: ${{ step: view.nextStep }}`),
  };
}
