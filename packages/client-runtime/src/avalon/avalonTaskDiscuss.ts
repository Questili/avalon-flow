import type { AvalonChatTaskRef, AvalonChatTaskState } from "@t3tools/contracts/avalonChat";
import { mSource, msg, type M } from "gt-i18n";

import { avalonRecordStep } from "./avalonPins.ts";
import { avalonSearchText } from "./avalonSearchText.ts";
import { avalonWorkDueText, avalonWorkLateness, type AvalonWorkNames } from "./avalonWork.ts";

export type AvalonTaskChatContext = { readonly key: string; readonly title: string };

/** The task pinned on top of its chat: where it stands, when it is due, and its steps. */
export interface AvalonTaskPinView {
  readonly title: string;
  readonly state: AvalonChatTaskState;
  /** The step it is on, in its Space's words; null where it has none. */
  readonly step: string | null;
  /** "Fri 18 Dec", or "due Dec 18" once it is late; null with no date or once it is closed. */
  readonly due: string | null;
  readonly late: boolean;
  /** "12 days late", as the task's own row has it; null when its day doesn't say so. */
  readonly since: string | null;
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
  m: M = mSource,
): AvalonTaskPinView {
  const closed = task.state === "done" || task.state === "dropped";
  const late = closed ? null : avalonWorkLateness(task, names, now, m);
  return {
    title: task.title,
    state: task.state,
    step: avalonRecordStep(task),
    due: closed || task.dueAt === null ? null : (late?.due ?? avalonWorkDueText(task, names, now)),
    late: !closed && (task.late || late !== null),
    since: late?.late ?? null,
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
        : view.since !== null
          ? `${view.since} · ${view.due}`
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
