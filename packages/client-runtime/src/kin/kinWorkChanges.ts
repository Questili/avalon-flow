import type {
  KinRecordKey,
  KinRecordSide,
  KinRecordState,
  KinRepeatRule,
  KinWorkPrincipal,
  KinWorkStep,
} from "@t3tools/contracts";

import { type KinWorkItemView, type KinWorkRef } from "./kinWork.ts";

export const KIN_UNDO_MS = 8_000;

/** One thing the owner does to a task. */
export type KinWorkAction =
  | {
      readonly type: "state";
      readonly state: KinRecordState;
      readonly mistaken?: true | undefined;
      /** Who it waits on, with `waiting`. */
      readonly waitingOn?: KinWorkPrincipal | null;
    }
  /** A calendar day, `YYYY-MM-DD`; null takes the date off. */
  | { readonly type: "due"; readonly day: string | null }
  /** Undo of `due`: the date as it was, exact time included. */
  | { readonly type: "dueBack"; readonly dueAt: string | null; readonly allDay: boolean }
  /** Only what the owner retyped, so a lead's change to the other field stays. */
  | { readonly type: "edit"; readonly title?: string; readonly notes?: string }
  /** Keep a lead's suggestion, or say no to it. */
  | { readonly type: "confirm" }
  | { readonly type: "decline" }
  | { readonly type: "give"; readonly to: KinWorkPrincipal }
  | { readonly type: "takeBack" }
  /** Which client and project it belongs to, and whose move it is. Null takes one off. */
  | {
      readonly type: "place";
      readonly party?: KinWorkRef | null;
      readonly project?: KinWorkRef | null;
      readonly side?: KinRecordSide;
    }
  /** The task's own label; its client or project can still keep it private. */
  | { readonly type: "private"; readonly private: boolean }
  /** How it comes back once closed, from its due date; null stops it. */
  | { readonly type: "repeat"; readonly rule: KinRepeatRule | null }
  | { readonly type: "urgent"; readonly urgent: boolean }
  /** Ticks or unticks one step, as the page showed it. */
  | {
      readonly type: "tick";
      readonly index: number;
      readonly title: string;
      readonly done: boolean;
    }
  /** The whole checklist after a step was added or removed, or put back. */
  | {
      readonly type: "steps";
      readonly steps: ReadonlyArray<KinWorkStep>;
      readonly said: "added" | "removed" | "back";
    }
  /**
   * Who else is on it, the whole list after one person was put on or taken off (`who`); `left`
   * is the reader taking themselves off, and `back` puts the list as it was.
   */
  | {
      readonly type: "alsoOn";
      readonly alsoOn: ReadonlyArray<KinWorkPrincipal>;
      readonly who: KinWorkPrincipal;
      readonly said: "added" | "removed" | "left" | "back";
    };

export const KIN_WORK_COPY = {
  nowSays: (text: string) => `It now says: ${text}`,
  /** What an empty field shows on its input line when it has no words of its own. */
  typeHere: "Tap to type",
  done: "Mark done",
  reopen: "Reopen",
  status: "Status",
  drop: "Drop it",
  waitingOn: "Waiting on",
  waitingOnNobody: "No one in particular",
  takeBack: "Take it back",
  take: "Take it",
  keep: "Keep",
  decline: "Not needed",
  edit: "Edit",
  editTitle: "Edit task",
  save: "Save",
  cancel: "Cancel",
  saving: "Saving…",
  undo: "Undo",
  noDate: "No date",
  pickDate: "Pick a date",
  openThread: "Open thread",
};

const KIN_WORK_STATE_CHOICES: ReadonlyArray<{
  readonly state: "open" | "doing";
  readonly label: string;
}> = [
  { state: "open", label: "Not started" },
  { state: "doing", label: "In progress" },
];

/** The status controls a task's sheet shows, each only where the host takes it (`view.can`). */
export function kinWorkStatusOffer(view: Pick<KinWorkItemView, "state" | "closed" | "can">) {
  const to = (state: KinRecordState) => view.can.states.includes(state);
  const states = KIN_WORK_STATE_CHOICES.filter(
    (choice) => choice.state === view.state || to(choice.state),
  );
  const waiting = to("waiting") || (view.state === "waiting" && view.can.edit);
  const drop = to("dropped");
  return {
    done: !view.closed && to("done"),
    reopen: view.closed && to("open"),
    states,
    waiting,
    drop,
    menu: !view.closed && (states.some((choice) => to(choice.state)) || waiting || drop),
  };
}

export interface KinWorkNotice {
  readonly key: KinRecordKey;
  /** `saved` went through; `conflict` was refused because the task had moved on. */
  readonly kind: "saved" | "failed" | "conflict" | "offline";
  readonly text: string;
  /** The way back from a change that closed or dropped something. */
  readonly undo: KinWorkAction | null;
}
