import { mSource, msg } from "gt-i18n";
import type {
  AvalonOrgId,
  AvalonRecord,
  AvalonRecordDetail,
  AvalonRecordKey,
  AvalonRecordSide,
  AvalonRecordState,
  AvalonRepeatRule,
  AvalonWorkAssignInput,
  AvalonWorkConfirmInput,
  AvalonWorkPrincipal,
  AvalonWorkStep,
  AvalonWorkTickStepInput,
  AvalonWorkUpdateInput,
} from "@t3tools/contracts";

import * as DateTime from "effect/DateTime";

import type { AtomCommandResult } from "../state/runtime.ts";
import {
  AVALON_WORK_NOTES_MAX,
  AVALON_WORK_TITLE_MAX,
  AVALON_WORK_TITLE_TOO_LONG,
  avalonWorkClosed,
  avalonRepeatText,
  avalonWorkName,
  avalonWorkNewest,
  avalonWorkSamePrincipal,
  avalonWorkSettled,
  type AvalonWorkAnswers,
  type AvalonWorkChangeResult,
  type AvalonWorkItemView,
  type AvalonWorkNames,
  type AvalonWorkRef,
} from "./avalonWork.ts";
import { avalonZonedDayStart } from "./avalonDates.ts";
import type { AvalonWorkLive } from "./avalonWorkStream.ts";

export const AVALON_UNDO_MS = 8_000;

const HOUR_MS = 3_600_000;

/** One thing the owner does to a task. */
export type AvalonWorkAction =
  | {
      readonly type: "state";
      readonly state: AvalonRecordState;
      readonly mistaken?: true | undefined;
      /** Who it waits on, with `waiting`. */
      readonly waitingOn?: AvalonWorkPrincipal | null;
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
  | { readonly type: "give"; readonly to: AvalonWorkPrincipal }
  | { readonly type: "takeBack" }
  /** Which client and project it belongs to, and whose move it is. Null takes one off. */
  | {
      readonly type: "place";
      readonly party?: AvalonWorkRef | null;
      readonly project?: AvalonWorkRef | null;
      readonly side?: AvalonRecordSide;
    }
  /** The task's own label; its client or project can still keep it private. */
  | { readonly type: "private"; readonly private: boolean }
  /** How it comes back once closed, from its due date; null stops it. */
  | { readonly type: "repeat"; readonly rule: AvalonRepeatRule | null }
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
      readonly steps: ReadonlyArray<AvalonWorkStep>;
      readonly said: "added" | "removed" | "back";
    }
  /**
   * Who else is on it, the whole list after one person was put on or taken off (`who`); `left`
   * is the reader taking themselves off, and `back` puts the list as it was.
   */
  | {
      readonly type: "alsoOn";
      readonly alsoOn: ReadonlyArray<AvalonWorkPrincipal>;
      readonly who: AvalonWorkPrincipal;
      readonly said: "added" | "removed" | "left" | "back";
    };

export const AVALON_WORK_OFFLINE_CHANGE = "You're offline. Changes need a connection.";
export const AVALON_WORK_EDIT_CHANGED =
  "This changed while you were looking at it. The latest is shown and your edit is still here. Save again to keep it.";

export const AVALON_WORK_COPY = {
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

const AVALON_WORK_STATE_CHOICES: ReadonlyArray<{
  readonly state: "open" | "doing";
  readonly label: string;
}> = [
  { state: "open", label: "Not started" },
  { state: "doing", label: "In progress" },
];

/** The status controls a task's sheet shows, each only where the host takes it (`view.can`). */
export function avalonWorkStatusOffer(view: Pick<AvalonWorkItemView, "state" | "closed" | "can">) {
  const to = (state: AvalonRecordState) => view.can.states.includes(state);
  const states = AVALON_WORK_STATE_CHOICES.filter(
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

type Patch = Partial<
  Pick<
    AvalonRecordDetail,
    | "state"
    | "mistaken"
    | "waitingOn"
    | "owner"
    | "dueAt"
    | "dueAllDay"
    | "confirmed"
    | "title"
    | "notes"
    | "late"
    | "working"
    | "side"
    | "sensitive"
    | "repeat"
    | "urgent"
    | "steps"
    | "checklist"
    | "alsoOn"
  >
>;

export interface AvalonWorkNotice {
  readonly key: AvalonRecordKey;
  /** `saved` went through; `conflict` was refused because the task had moved on. */
  readonly kind: "saved" | "failed" | "conflict" | "offline";
  readonly text: string;
  /** The way back from a change that closed or dropped something. */
  readonly undo: AvalonWorkAction | null;
}

export interface AvalonWorkEdit {
  readonly key: AvalonRecordKey;
  /** What is being retyped where it stands: the title (Rename) or the brief; absent is both. */
  readonly part?: "title" | "brief";
  readonly title: string;
  readonly notes: string;
  /** What the task said when the owner started typing. */
  readonly from: { readonly title: string; readonly notes: string };
}

export interface AvalonWorkChangesState {
  /** What the owner just asked for, shown as done while the host answers, by task. */
  readonly pending: Readonly<Record<string, Patch>>;
  /** The host's last answer for each task changed here, shown until a read catches up. */
  readonly answers: Readonly<Record<string, AvalonRecordDetail>>;
  /** The title and notes being typed. Kept through a refusal, so nothing typed is lost. */
  readonly edit: AvalonWorkEdit | null;
  readonly notice: AvalonWorkNotice | null;
}

const AVALON_WORK_NO_CHANGES: AvalonWorkChangesState = {
  pending: {},
  answers: {},
  edit: null,
  notice: null,
};

const editOf = (item: AvalonRecordDetail, part?: AvalonWorkEdit["part"]): AvalonWorkEdit => ({
  key: item.key,
  ...(part === undefined ? {} : { part }),
  title: item.title,
  notes: item.notes,
  from: { title: item.title, notes: item.notes },
});

/**
 * What the task says now where that differs from what the owner started typing over, so a form
 * can show someone else's change beside the owner's own words. Null where nothing moved.
 */
export const avalonWorkEditMoved = (
  edit: AvalonWorkEdit,
  item: Pick<AvalonRecordDetail, "title" | "notes">,
): { readonly title: string | null; readonly notes: string | null } => ({
  title: item.title === edit.from.title ? null : item.title,
  notes: item.notes === edit.from.notes ? null : item.notes.trim() || "No notes.",
});

/** Where the changes start: nothing done, and a form already typing over `editing` if given. */
export const avalonWorkChangesStart = (editing?: AvalonRecordDetail): AvalonWorkChangesState =>
  editing === undefined
    ? AVALON_WORK_NO_CHANGES
    : { ...AVALON_WORK_NO_CHANGES, edit: editOf(editing) };

/**
 * What a list says above its rows: a change that failed, or one with a way back. A change that
 * simply worked shows in the row itself, and the task's own sheet says the rest while it is open.
 */
export const avalonWorkListNotice = (
  state: AvalonWorkChangesState,
  openKey: AvalonRecordKey | null,
): AvalonWorkNotice | null => {
  const { notice } = state;
  return notice !== null &&
    notice.key !== openKey &&
    (notice.kind !== "saved" || notice.undo !== null)
    ? notice
    : null;
};

/** A list notice names its task by title, never by its code; unknown here, it says just what happened. */
export const avalonWorkNoticeLine = (
  notice: Pick<AvalonWorkNotice, "key" | "text">,
  records: ReadonlyArray<Pick<AvalonRecord, "key" | "title">>,
) => {
  const title = records.find((record) => record.key === notice.key)?.title;
  return title === undefined ? notice.text : `${title}: ${notice.text}`;
};

/**
 * Closing a task (Mark done) and re-dating it offer their Undo in a toast; the other ways back,
 * such as a removed step, stay on the screen beside what changed.
 */
export const avalonWorkUndoInToast = (notice: AvalonWorkNotice | null) =>
  notice !== null &&
  notice.kind === "saved" &&
  (notice.undo?.type === "dueBack" || notice.undo?.type === "state");

/** What a task's own screen says about it: nothing once a later change, such as Give to, is held. */
export const avalonWorkItemNotice = (
  state: AvalonWorkChangesState,
  item: AvalonRecord,
): AvalonWorkNotice | null => {
  const { notice } = state;
  if (notice === null || notice.key !== item.key) return null;
  const answer = state.answers[item.key];
  return notice.kind === "saved" && answer !== undefined && item.rev > answer.rev ? null : notice;
};

/** A task as the owner should see it now: the host's newest word, then what is being saved. */
export function avalonWorkApplied<R extends AvalonRecord>(
  record: R,
  state: AvalonWorkChangesState,
): R {
  const answer = state.answers[record.key];
  const base: R =
    answer !== undefined && answer.rev > record.rev ? { ...record, ...answer } : record;
  const pending = state.pending[record.key];
  return pending === undefined ? base : { ...base, ...pending };
}

const stops = (record: AvalonRecord, action: AvalonWorkAction): boolean => {
  if (record.owner._tag !== "agent" || avalonWorkClosed(record.state)) return false;
  switch (action.type) {
    case "state":
      return avalonWorkClosed(action.state);
    case "give":
      return !avalonWorkSamePrincipal(record.owner, action.to);
    case "decline":
    case "takeBack":
      return true;
    default:
      return false;
  }
};

/** The reader gave the task to whoever has it, so taking it is taking it back. */
const avalonWorkGaveIt = (
  record: Pick<AvalonRecord, "givenBy">,
  names: Pick<AvalonWorkNames, "me">,
) => record.givenBy?._tag === "person" && record.givenBy.personId === names.me;

/** Taking a task someone else has: "Take it back" only where the reader gave it to them. */
export const avalonWorkTakeLabel = (
  record: Pick<AvalonRecord, "givenBy">,
  names: Pick<AvalonWorkNames, "me">,
) => (avalonWorkGaveIt(record, names) ? AVALON_WORK_COPY.takeBack : AVALON_WORK_COPY.take);

/** What happened, in a few words, once the host says it did. */
function savedText(
  record: AvalonRecord,
  action: AvalonWorkAction,
  names: AvalonWorkNames,
  named: (text: string) => string,
): string {
  const holder = avalonWorkName(record.owner, names);
  const told = stops(record, action) ? ` ${holder} was told to stop.` : "";
  switch (action.type) {
    case "state":
      if (action.mistaken) return `${mSource(msg("Recorded by mistake"))}.${told}`;
      if (action.state === "done") return `Marked done.${told}`;
      if (action.state === "dropped") return `Dropped.${told}`;
      if (avalonWorkClosed(record.state))
        return record.owner._tag === "agent" ? `Reopened. ${holder} has it again.` : "Reopened.";
      if (action.state === "doing") return "Marked in progress.";
      if (action.state === "open") return "Back to not started.";
      return action.waitingOn == null
        ? "Marked waiting."
        : `Waiting on ${avalonWorkName(action.waitingOn, names, "you")}.`;
    case "due":
      return action.day === null ? "Due date removed." : "Due date changed.";
    case "dueBack":
      return "Due date put back.";
    case "edit":
      return "Saved.";
    case "confirm":
      return "Kept.";
    case "decline":
      return `Dropped.${told}`;
    case "give":
      return `Given to ${avalonWorkName(action.to, names, "you")}.${told}`;
    case "takeBack":
      return `${avalonWorkGaveIt(record, names) ? "It's yours again." : "It's yours now."}${told}`;
    case "place":
      if (action.party != null) return `Now under ${action.party.title}.`;
      if (action.project != null) return `Now in ${action.project.title}.`;
      if (action.side !== undefined)
        return action.side === "theirs" ? "Marked as theirs to do." : "Marked as ours to do.";
      return action.party === null ? named("Taken off its client.") : "Taken out of its project.";
    case "private":
      return action.private ? "Now only owners and people on it see this." : "No longer private.";
    case "repeat":
      return action.rule === null
        ? "No longer repeats."
        : `Repeats ${avalonRepeatText(action.rule).toLowerCase()}.`;
    case "urgent":
      return action.urgent ? "Marked urgent." : "No longer urgent.";
    case "tick":
      return action.done ? "Ticked." : "Unticked.";
    case "steps":
      return action.said === "added"
        ? "Step added."
        : action.said === "removed"
          ? "Step removed."
          : "Step put back.";
    case "alsoOn": {
      if (action.said === "left") return AVALON_WORK_ALSO_ON_COPY.left(record.title);
      const who = avalonWorkName(action.who, names);
      const you = action.who._tag === "person" && action.who.personId === names.me;
      if (action.said === "back") return you ? "You're back on it." : `${who} is back on it.`;
      if (action.said === "added") return you ? "You're on it." : `${who} is on it.`;
      return you ? "You're off it." : `${who} is off it.`;
    }
  }
}

/** Leaving a task, and the host refusing to put the reader back on it. */
const AVALON_WORK_ALSO_ON_COPY = {
  left: (title: string) => `You left “${title}”. You may no longer see it.`,
  backRefused: "You can't put yourself back on it now. Ask whoever holds it.",
} as const;

/** The steps a change would leave, shown at once with their count while the host answers. */
const stepsShown = (steps: ReadonlyArray<AvalonWorkStep>): Patch => ({
  checklist: steps,
  steps:
    steps.length === 0
      ? undefined
      : { done: steps.filter((step) => step.done).length, of: steps.length },
});

/** Leaving waiting clears its principal on the host. Restoring it needs both fields. */
export const avalonWorkStatePatch = ({
  state,
  mistaken,
  waitingOn,
}: Omit<Extract<AvalonWorkAction, { type: "state" }>, "type">) =>
  state === "waiting"
    ? { state, waitingOn: waitingOn ?? null }
    : { state, ...(mistaken ? { mistaken } : {}) };

/** Closing and re-dating have a way back: to where the task stood. Nothing else needs one. */
const undoOf = (
  record: AvalonRecord | AvalonRecordDetail,
  action: AvalonWorkAction,
): AvalonWorkAction | null => {
  if (action.type === "due")
    return { type: "dueBack", dueAt: record.dueAt, allDay: record.dueAllDay };
  if (action.type === "steps" && action.said === "removed" && "checklist" in record)
    return { type: "steps", steps: record.checklist ?? [], said: "back" };
  if (action.type === "alsoOn" && (action.said === "removed" || action.said === "left"))
    // Someone only on it may leave but never put anyone on it, themselves included.
    return action.said === "left" && "can" in record && record.can?.edit === false
      ? null
      : { type: "alsoOn", alsoOn: record.alsoOn ?? [], who: action.who, said: "back" };
  return !avalonWorkClosed(record.state) &&
    (action.type === "decline" || (action.type === "state" && avalonWorkClosed(action.state)))
    ? { type: "state", ...avalonWorkStatePatch(record) }
    : null;
};

function patchOf(
  record: AvalonRecord | AvalonRecordDetail,
  action: AvalonWorkAction,
  names: AvalonWorkNames,
): Patch {
  switch (action.type) {
    case "state": {
      const closing = avalonWorkClosed(action.state);
      return {
        state: action.state,
        ...(action.mistaken ? { mistaken: true as const } : {}),
        waitingOn: action.state === "waiting" ? (action.waitingOn ?? null) : null,
        ...(closing ? { late: false, working: false } : {}),
      };
    }
    case "due":
      return action.day === null
        ? { dueAt: null, dueAllDay: false, late: false }
        : // Midday where the company is keeps the picked day its day until the host answers.
          {
            dueAt: DateTime.formatIso(
              DateTime.makeUnsafe(
                avalonZonedDayStart(action.day, names.zone).getTime() + 12 * HOUR_MS,
              ),
            ),
            dueAllDay: true,
            late: false,
          };
    case "dueBack":
      // The host says whether the old date is late.
      return { dueAt: action.dueAt, dueAllDay: action.dueAt !== null && action.allDay };
    case "edit":
      return {
        ...(action.title === undefined ? {} : { title: action.title }),
        ...(action.notes === undefined ? {} : { notes: action.notes }),
      };
    case "confirm":
      return { confirmed: true };
    case "decline":
      return { state: "dropped", late: false, working: false };
    case "give":
      return { owner: action.to, working: false };
    case "takeBack":
      return names.me === null
        ? {}
        : { owner: { _tag: "person", personId: names.me }, working: false };
    case "place":
      // The client and project show once the host answers with them; only the side is known now.
      return action.side === undefined ? {} : { side: action.side };
    case "private":
      return { sensitive: action.private };
    case "repeat":
      return { repeat: action.rule ?? undefined };
    case "urgent":
      return { urgent: action.urgent ? true : undefined };
    case "tick": {
      const held = "checklist" in record ? record.checklist : undefined;
      return held === undefined
        ? {}
        : stepsShown(
            held.map((step, index) =>
              index === action.index ? { title: step.title, done: action.done } : step,
            ),
          );
    }
    case "steps":
      return stepsShown(action.steps);
    case "alsoOn":
      return { alsoOn: action.alsoOn.length === 0 ? undefined : action.alsoOn };
  }
}

type Sent = Promise<AtomCommandResult<AvalonRecordDetail, unknown>>;

/**
 * The owner's changes to tasks, for a list and a task sheet alike. Each shows at once and is
 * taken back if the host refuses; a task that moved on is read again and nothing typed is thrown
 * away. One change per task runs at a time, and none is queued for later.
 */
export function createAvalonWorkChanges(options: {
  readonly orgId: AvalonOrgId;
  readonly update: (input: AvalonWorkUpdateInput) => Sent;
  readonly assign: (input: AvalonWorkAssignInput) => Sent;
  readonly confirm: (input: AvalonWorkConfirmInput) => Sent;
  readonly decline: (input: AvalonWorkConfirmInput) => Sent;
  readonly tickStep: (input: AvalonWorkTickStepInput) => Sent;
  /** Reads a task again after the host said it had moved on. */
  readonly reread: (key: AvalonRecordKey) => void;
  readonly online: () => boolean;
  /** A form that opens already typing over this task. */
  readonly editing?: AvalonRecordDetail;
  readonly onChange: (state: AvalonWorkChangesState) => void;
  /** Answers shared with the task's other screens: read before sending, written on success. */
  readonly answers?: AvalonWorkAnswers;
  /** Avalon's words about clients in the company's own name for them (`avalonSectionNamed`). */
  readonly named?: (text: string) => string;
}) {
  const { orgId } = options;
  let state = avalonWorkChangesStart(options.editing);
  const set = (patch: Partial<AvalonWorkChangesState>) => {
    state = { ...state, ...patch };
    options.onChange(state);
  };
  const without = <A>(held: Readonly<Record<string, A>>, key: string) => {
    const { [key]: _gone, ...rest } = held;
    return rest;
  };

  const send = async (
    record: AvalonRecord,
    action: AvalonWorkAction,
  ): Promise<AvalonWorkChangeResult> => {
    const at = { orgId, key: record.key, rev: record.rev };
    switch (action.type) {
      case "state":
        return avalonWorkSettled(await options.update({ ...at, ...avalonWorkStatePatch(action) }));
      case "due":
        return avalonWorkSettled(
          await options.update(
            action.day === null
              ? { ...at, dueAt: null }
              : { ...at, dueAt: action.day, dueAllDay: true },
          ),
        );
      case "dueBack":
        return avalonWorkSettled(
          await options.update(
            action.dueAt === null
              ? { ...at, dueAt: null }
              : { ...at, dueAt: action.dueAt, dueAllDay: action.allDay },
          ),
        );
      case "edit":
        return avalonWorkSettled(
          await options.update({
            ...at,
            ...(action.title === undefined ? {} : { title: action.title }),
            ...(action.notes === undefined ? {} : { notes: action.notes }),
          }),
        );
      case "confirm":
        return avalonWorkSettled(await options.confirm(at));
      case "decline":
        return avalonWorkSettled(await options.decline(at), "decline");
      case "give":
        return avalonWorkSettled(await options.assign({ ...at, to: action.to }), "give");
      case "takeBack":
        return avalonWorkSettled(await options.assign({ ...at, to: null }), "give");
      case "place":
        return avalonWorkSettled(
          await options.update({
            ...at,
            ...(action.party === undefined ? {} : { party: action.party?.key ?? null }),
            ...(action.project === undefined ? {} : { project: action.project?.key ?? null }),
            ...(action.side === undefined ? {} : { side: action.side }),
          }),
        );
      case "private":
        return avalonWorkSettled(await options.update({ ...at, sensitive: action.private }));
      case "repeat":
        return avalonWorkSettled(await options.update({ ...at, repeat: action.rule }));
      case "urgent":
        return avalonWorkSettled(await options.update({ ...at, urgent: action.urgent }));
      case "tick":
        return avalonWorkSettled(
          await options.tickStep({
            orgId,
            key: record.key,
            index: action.index,
            title: action.title,
            done: action.done,
          }),
        );
      case "steps":
        return avalonWorkSettled(await options.update({ ...at, steps: action.steps }));
      case "alsoOn":
        return avalonWorkSettled(await options.update({ ...at, alsoOn: action.alsoOn }));
    }
  };

  /** Makes one change to the task as the owner sees it. Resolves true when the host took it. */
  const run = async (
    held: AvalonRecord | AvalonRecordDetail,
    action: AvalonWorkAction,
    names: AvalonWorkNames,
  ): Promise<boolean> => {
    const record = avalonWorkNewest(held, options.answers);
    const { key } = record;
    if (state.pending[key] !== undefined) return false;
    if (!options.online()) {
      set({ notice: { key, kind: "offline", text: AVALON_WORK_OFFLINE_CHANGE, undo: null } });
      return false;
    }
    set({
      pending: { ...state.pending, [key]: patchOf(record, action, names) },
      notice: null,
    });
    const outcome = await send(record, action);
    const pending = without(state.pending, key);
    if (outcome.ok) {
      options.answers?.put(outcome.item);
      set({
        pending,
        answers: { ...state.answers, [key]: outcome.item },
        // A tick shows in its own box; a notice for each would only cover the list.
        notice:
          action.type === "tick"
            ? null
            : {
                key,
                kind: "saved",
                text: savedText(record, action, names, options.named ?? String),
                undo: undoOf(record, action),
              },
      });
      return true;
    }
    if (outcome.changed) options.reread(key);
    set({
      pending,
      notice: {
        key,
        kind: outcome.changed ? "conflict" : "failed",
        text:
          outcome.changed && action.type === "edit"
            ? AVALON_WORK_EDIT_CHANGED
            : !outcome.changed &&
                action.type === "alsoOn" &&
                action.said === "back" &&
                action.who._tag === "person" &&
                action.who.personId === names.me
              ? AVALON_WORK_ALSO_ON_COPY.backRefused
              : outcome.problem,
        undo: null,
      },
    });
    return false;
  };

  return {
    getState: () => state,
    run,
    /**
     * Takes back the change the notice offers to undo, against the host's answer to it, or
     * `latest` when the screen holds a newer copy. Works after a list has dropped the task.
     */
    undo: (names: AvalonWorkNames, latest?: AvalonRecord) => {
      const { notice } = state;
      const answer = notice === null ? undefined : state.answers[notice.key];
      if (notice === null || notice.undo === null || answer === undefined)
        return Promise.resolve(false);
      const record =
        latest !== undefined && latest.key === notice.key && latest.rev > answer.rev
          ? latest
          : answer;
      return run(record, notice.undo, names);
    },
    dismiss: () => set({ notice: null }),
    startEdit: (item: AvalonRecordDetail, part?: AvalonWorkEdit["part"]) =>
      set({ edit: editOf(item, part), notice: null }),
    setEdit: (patch: Partial<Pick<AvalonWorkEdit, "title" | "notes">>) => {
      if (state.edit !== null) set({ edit: { ...state.edit, ...patch } });
    },
    cancelEdit: () => set({ edit: null }),
    /** Saves what was typed over the task as it is now; what was typed stays until it is saved. */
    saveEdit: async (item: AvalonRecordDetail, names: AvalonWorkNames): Promise<boolean> => {
      const { edit } = state;
      if (edit === null || edit.key !== item.key) return false;
      const title = edit.title.trim();
      const notes = edit.notes.trim();
      const problem =
        title === ""
          ? "A task needs a title."
          : title.length > AVALON_WORK_TITLE_MAX
            ? AVALON_WORK_TITLE_TOO_LONG
            : notes.length > AVALON_WORK_NOTES_MAX
              ? "Those notes are too long. Say the rest in chat."
              : null;
      if (problem !== null) {
        set({ notice: { key: item.key, kind: "failed", text: problem, undo: null } });
        return false;
      }
      const retyped = {
        ...(title === edit.from.title.trim() ? {} : { title }),
        ...(notes === edit.from.notes.trim() ? {} : { notes }),
      };
      if (retyped.title === undefined && retyped.notes === undefined) {
        set({ edit: null });
        return true;
      }
      const saved = await run(item, { type: "edit", ...retyped }, names);
      if (saved) set({ edit: null });
      return saved;
    },
  };
}

export type AvalonWorkChanges = ReturnType<typeof createAvalonWorkChanges>;

/**
 * Decides when an open task is read again. A change that names another task reads nothing, and
 * neither does one this device already holds the answer to (its own change, usually). A change
 * with no name is read, since it could be this task.
 */
export function createAvalonWorkItemWatch(options: {
  readonly key: AvalonRecordKey;
  readonly reread: () => void;
}) {
  let seen: number | null = null;
  let seenEpoch: number | null = null;
  let heldFromOldEpoch: number | null = null;
  return {
    /** Call with each state of Work and the task as held; `held` is null while it is first read. */
    changed: (
      live: Pick<AvalonWorkLive, "changed" | "unnamed"> & {
        readonly epoch?: number | undefined;
        readonly rows?: { readonly epoch: number } | null | undefined;
      },
      held: { readonly seq?: number | undefined } | null,
    ) => {
      const epoch = live.epoch ?? live.rows?.epoch ?? null;
      const named = live.changed[options.key] ?? 0;
      const at = Math.max(named, live.unnamed);
      const first = seen === null;
      const epochChanged = epoch !== null && seenEpoch !== null && epoch !== seenEpoch;
      if (epoch !== null && seenEpoch === null) seenEpoch = epoch;
      if (epochChanged) {
        seenEpoch = epoch;
        seen = at;
        heldFromOldEpoch = held?.seq ?? null;
        return;
      }
      if (held !== null && heldFromOldEpoch !== null && held.seq !== heldFromOldEpoch) {
        heldFromOldEpoch = null;
      }
      if (seen !== null && at <= seen) return;
      seen = at;
      if (held === null) return;
      // On opening, only a change that names this task says the copy held is old.
      const behind =
        heldFromOldEpoch !== null ||
        (held.seq === undefined ? !first : held.seq < (first ? named : at));
      if (behind) options.reread();
    },
  };
}
