import { mSource, msg } from "gt-i18n";
// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import {
  AVALON_CODING_AGENT_UNNAMED,
  AVALON_WORK_ALSO_ON_MAX,
  type AvalonPersonId,
  avalonWorkMove,
  type AvalonWorkMoveGroup,
  type AvalonAttachment,
  type AvalonProjectNote,
  type AvalonRecordChange,
  type AvalonRecordComment,
  type AvalonRecord,
  type AvalonRecordDetail,
  type AvalonRecordWaiting,
  type AvalonWorkPrincipal,
} from "@t3tools/contracts";

import { AVALON_RETIRED_LABEL } from "./avalonAgentRetire.ts";
import { avalonAwayDay } from "./avalonAway.ts";
import { avalonFold } from "./avalonFold.ts";
import { avalonSafeWebUrl } from "./avalonLinks.ts";
import { formatAvalonTime, type AvalonAvatarView } from "./avalonScreenState.ts";
import {
  AVALON_WORK_YOURS_TO_DO,
  avalonWorkWaitsOnMe,
  avalonWorkActorName,
  avalonWorkAvatar,
  avalonWorkChangeText,
  avalonWorkDueDayText,
  avalonWorkDueDays,
  avalonWorkGiven,
  avalonWorkName,
  avalonWorkPrincipalKey,
  avalonWorkSamePrincipal,
  type AvalonWorkAssignee,
  type AvalonWorkItemView,
  type AvalonWorkNames,
} from "./avalonWork.ts";
import { AVALON_WORK_COPY, avalonWorkStatusOffer } from "./avalonWorkChanges.ts";

export const AVALON_TASK_RECORD = {
  addBrief: "Add brief",
  editBrief: "Edit the brief",
  moreDetails: "More details",
  hideDetails: "Hide details",
  rename: "Rename",
  renameTask: "Rename the task",
  details: "Details",
  askedBy: "Asked by",
  heldBy: "Held by",
  due: "Due",
  brief: "Brief",
  noBrief: "No brief yet.",
  activity: "Activity",
  linked: "Linked",
  edit: "Edit",
  more: "More",
  noActivity: "Nothing has happened here yet.",
  addNote: "Add a note…",
  removed: "removed this note",
  older: "Show earlier changes",
  openDraft: "Open the draft",
  openQuestion: "Open the question",
  waitingSend: "A draft is waiting for your OK",
  waitingQuestion: "A question is waiting",
  briefMoved: "The brief now says:",
  removeDetail: "It stays in Activity as removed, without its words or files.",
  noteTooLong: (max: number) => `Keep a note under ${max.toLocaleString()} characters.`,
  fromProject: "From the project",
  toldWhenBack: (name: string, day: string) =>
    `${name} is away until ${day}, so they'll be told when they're back.`,
  /** The one row the less-used settings fold behind, and what it holds. */
  moreHint: "With, project, client and more",
  drop: "Drop this task",
  dropNote: "Takes it off every list. You can reopen it.",
  earlierChanges: (count: number) => `Earlier changes · ${count.toLocaleString()}`,
  hideEarlier: "Hide earlier changes",
  moreSteps: (count: number) => `Show ${count} more ${count === 1 ? "step" : "steps"}`,
  fewerSteps: "Show fewer",
  stepsDone: (count: number) => `${count} done`,
  dueOn: (due: string) => `Due ${due}`,
} as const;

/** Open steps shown before "Show N more steps": the phone fits fewer above the fold. */
export const AVALON_TASK_STEPS_SHOWN = { phone: 5, web: 8 } as const;

/**
 * Which of a task's steps its page draws. A short checklist reads whole, in order; a longer one
 * shows its open steps first, `cap` of them until "Show N more" (which closes again from "Show
 * fewer", `avalonFold`), and folds the done ones into one row that opens in place.
 */
export function avalonTaskStepsFold<S extends { readonly done: boolean }>(
  items: ReadonlyArray<S>,
  input: { readonly cap: number; readonly allOpen: boolean; readonly doneOpen: boolean },
): {
  readonly open: ReadonlyArray<S>;
  /** "Show 4 more steps", "Show fewer" once open, or null when the open steps fit. */
  readonly more: string | null;
  /** The finished steps' row ("28 done"), whether it is open, and what it shows; null unfolded. */
  readonly done: {
    readonly label: string;
    readonly open: boolean;
    readonly items: ReadonlyArray<S>;
  } | null;
} {
  if (items.length <= input.cap) return { open: items, more: null, done: null };
  const open = items.filter((step) => !step.done);
  const done = items.filter((step) => step.done);
  const shown = avalonFold(open, input.cap, input.allOpen, {
    more: AVALON_TASK_RECORD.moreSteps,
    fewer: AVALON_TASK_RECORD.fewerSteps,
  });
  return {
    open: shown.rows,
    more: shown.toggle,
    done:
      done.length === 0
        ? null
        : {
            label: AVALON_TASK_RECORD.stepsDone(done.length),
            open: input.doneOpen,
            items: input.doneOpen ? done : [],
          },
  };
}

/** Activity lines shown before "Earlier changes". */
const AVALON_TASK_CHANGES_SHOWN = 3;

/**
 * A task's Activity as its page draws it: the newest three lines, then all it holds once opened.
 * `older` is what the host holds beyond them (`olderCommentCount` + `olderChanges`), so the count
 * never leaves anything out; `loads` says the control must read a page before it shows more.
 */
export function avalonTaskActivityFold<L>(
  lines: ReadonlyArray<L>,
  input: {
    readonly open: boolean;
    /** What the host holds beyond these; null where an older host says only that there are more. */
    readonly older: number | null;
  },
): {
  readonly lines: ReadonlyArray<L>;
  readonly earlier: { readonly label: string; readonly loads: boolean } | null;
  readonly hide: string | null;
} {
  const folded = !input.open && lines.length > AVALON_TASK_CHANGES_SHOWN;
  const hidden = folded ? lines.length - AVALON_TASK_CHANGES_SHOWN : 0;
  const older = input.older;
  const count = older === null ? null : hidden + older;
  return {
    lines: folded ? lines.slice(-AVALON_TASK_CHANGES_SHOWN) : lines,
    earlier:
      count === 0
        ? null
        : {
            label:
              count === null ? AVALON_TASK_RECORD.older : AVALON_TASK_RECORD.earlierChanges(count),
            // Opening shows what is held; only with nothing held unseen does it read a page.
            loads: hidden === 0,
          },
    hide:
      input.open && lines.length > AVALON_TASK_CHANGES_SHOWN
        ? AVALON_TASK_RECORD.hideEarlier
        : null,
  };
}

/**
 * How many changes and notes the host holds beyond what this page has read: the sheet's counts
 * until an Earlier page answers with its own. Null where an older host sends only a flag.
 */
export function avalonTaskOlder(
  item: Pick<AvalonRecordDetail, "olderChanges" | "olderCommentCount" | "olderComments">,
  earlier: { readonly changes: number; readonly comments: number } | null,
): number | null {
  if (earlier !== null) return earlier.changes + earlier.comments;
  if (item.olderComments === true && item.olderCommentCount === undefined) return null;
  return (item.olderChanges ?? 0) + (item.olderCommentCount ?? 0);
}

/** Changes read before a task's sheet, newest first, and how many the host still holds. */
export interface AvalonTaskEarlier {
  readonly changes: ReadonlyArray<AvalonRecordChange>;
  readonly olderChanges: number;
}

/**
 * A task's sheet with the changes read before it: its changes, the count for "Earlier", the read
 * for one page back, and the pages held once it answers. Notes live in the task's chat, so a page
 * is changes alone.
 */
export function avalonTaskEarlier(
  item: Pick<
    AvalonRecordDetail,
    "changes" | "olderComments" | "olderCommentCount" | "olderChanges"
  >,
  earlier: AvalonTaskEarlier | null,
) {
  const changes = [...item.changes, ...(earlier?.changes ?? [])];
  const last = changes.at(-1);
  return {
    changes,
    older: avalonTaskOlder(item, earlier && { changes: earlier.olderChanges, comments: 0 }),
    read: () => (last === undefined ? {} : { changesBeforeSeq: last.seq }),
    next: (page: Pick<AvalonRecordDetail, "changes" | "olderChanges">): AvalonTaskEarlier => ({
      changes: [...(earlier?.changes ?? []), ...page.changes],
      olderChanges: page.olderChanges ?? 0,
    }),
  };
}

/**
 * The quiet line under a task's title: its project, its client and who else is on it, each only
 * when set. Null with none of them.
 */
export function avalonTaskSetLine(input: {
  readonly view: Pick<AvalonWorkItemView, "project" | "party">;
  readonly with: ReadonlyArray<Pick<AvalonTaskWithPerson, "name">>;
}): string | null {
  const { view } = input;
  const people = input.with.map((one) => one.name);
  const withLine =
    people.length === 0
      ? null
      : people.length <= 2
        ? `with ${people.join(" and ")}`
        : `with ${people[0]} and ${people.length - 1} more`;
  const parts = [view.project?.title ?? null, view.party?.title ?? null, withLine].filter(
    (part) => part !== null,
  );
  return parts.length === 0 ? null : parts.join(" · ");
}

/**
 * The card's due button: "Due today, 5:00 PM", red when late. Null where there is no date and
 * nobody here may set one.
 */
export function avalonTaskDue(input: {
  readonly view: Pick<AvalonWorkItemView, "due" | "late" | "closed">;
  /** This viewer may change the date here. */
  readonly edit: boolean;
}): { readonly label: string; readonly late: boolean; readonly opens: boolean } | null {
  const { view } = input;
  const opens = input.edit && !view.closed;
  if (view.due === null && !opens) return null;
  return {
    label: view.due === null ? AVALON_WORK_COPY.noDate : AVALON_TASK_RECORD.dueOn(view.due),
    late: view.late && !view.closed,
    opens,
  };
}

/** "Add a link" on a task: a web page with an optional name. */
export const AVALON_TASK_LINK = {
  add: "Add a link",
  url: "Web address",
  urlPlaceholder: "https://",
  name: "Name (optional)",
  save: "Add link",
  next: "Next",
  cancel: "Cancel",
  remove: (label: string) => `Remove the link ${label}`,
  removeTitle: "Remove this link?",
  removeConfirm: "Remove",
  notWeb: "A link needs a web address that starts with https:// or http://.",
  notAdded: "The link wasn't added.",
  notRemoved: "The link wasn't removed.",
} as const;

/** What stops this address being added as a link, or null when it is a web page. */
export const avalonTaskLinkProblem = (url: string): string | null =>
  url.trim() === "" ? null : avalonSafeWebUrl(url.trim()) === null ? AVALON_TASK_LINK.notWeb : null;

/** A project's one note, shown at the top of each of its tasks. */
export const AVALON_PROJECT_NOTE = {
  title: "Note for every task",
  hint: "Shown at the top of every task in this project.",
  placeholder: "Write a note for every task…",
  empty: "No note yet.",
  edit: "Edit",
  save: "Save",
  cancel: "Cancel",
  clear: "Clear",
  notSaved: "The note wasn't saved.",
} as const;

/** "From the project" at the top of a task's Activity: who wrote it, when, and which project. */
export function avalonProjectNoteLine(note: AvalonProjectNote, names: AvalonWorkNames, now: Date) {
  return {
    who: avalonWorkActorName(note.by, names),
    avatar: avalonWorkAvatar(note.by),
    when: formatAvalonTime(new Date(note.at), now),
    body: note.body,
    project: note.project,
    afterReading: note.afterReading ?? null,
  };
}

/** Someone the record names, as a row draws them: "Rhea (you)", or the agent's name. */
export interface AvalonRecordWho {
  readonly name: string;
  readonly avatar: AvalonAvatarView;
}

function avalonRecordWho(who: AvalonWorkPrincipal, names: AvalonWorkNames): AvalonRecordWho {
  const mine = who._tag === "person" && who.personId === names.me;
  const own = mine ? names.people.get(who.personId) : undefined;
  return {
    name: mine ? (own === undefined ? "You" : `${own} (you)`) : avalonWorkName(who, names),
    avatar: avalonWorkAvatar(who),
  };
}

/** The one a banner's sentence is about: "You finished this", never "Rhea (you) finished this". */
function avalonRecordSubject(who: AvalonWorkPrincipal, names: AvalonWorkNames): AvalonRecordWho {
  const named = avalonRecordWho(who, names);
  return who._tag === "person" && who.personId === names.me ? { ...named, name: "You" } : named;
}

const isMe = (who: AvalonWorkPrincipal, names: Pick<AvalonWorkNames, "me">) =>
  who._tag === "person" && who.personId === names.me;

/**
 * Who asked for it: the person the host stored when it was made. Older entries have none, so
 * then the person who made it, else the person who gave it to its holder; an agent that wrote
 * the task down asked nothing. Null when no person is on record.
 */
export const avalonRecordAskedBy = (
  item: Pick<AvalonRecordDetail, "createdBy" | "assignedBy" | "askedBy">,
): AvalonWorkPrincipal | null =>
  item.askedBy !== undefined
    ? { _tag: "person", personId: item.askedBy }
    : item.createdBy._tag === "person"
      ? item.createdBy
      : item.assignedBy?._tag === "person"
        ? item.assignedBy
        : null;

const samePrincipal = (a: AvalonWorkPrincipal, b: AvalonWorkPrincipal) =>
  a._tag === "person"
    ? b._tag === "person" && a.personId === b.personId
    : b._tag === "agent" && a.agentId === b.agentId;

/** The newest comment still standing, by `who` when given. */
function avalonLatestComment(
  item: Pick<AvalonRecordDetail, "comments">,
  who?: AvalonWorkPrincipal,
): AvalonRecordComment | null {
  const comments = item.comments ?? [];
  for (let index = comments.length - 1; index >= 0; index--) {
    const comment = comments[index]!;
    if (comment.removed !== undefined || comment.body.trim() === "") continue;
    if (who === undefined || samePrincipal(comment.by, who)) return comment;
  }
  return null;
}

/**
 * How late a task is, in whole calendar days in the company's zone as Money counts days overdue:
 * "3 days late", "1 day late", or "Late" the same day.
 */
export function avalonLateWords(
  record: Pick<AvalonRecord, "dueAt" | "dueAllDay">,
  names: Pick<AvalonWorkNames, "zone">,
  now: Date,
): string {
  const days = -(avalonWorkDueDays(record, names, now) ?? 0);
  return days >= 2 ? `${days} days late` : days === 1 ? "1 day late" : "Late";
}

/**
 * Whose move a record is for this viewer (`avalonWorkMove`), from what its page holds: the card
 * waiting on them, and who asked for it. `ownerLevel` is whether they keep suggestions.
 */
export function avalonRecordMove(
  item: Pick<
    AvalonRecordDetail,
    | "state"
    | "owner"
    | "waitingOn"
    | "late"
    | "confirmed"
    | "createdBy"
    | "assignedBy"
    | "askedBy"
    | "givenBy"
    | "waiting"
    | "alsoOn"
  >,
  names: AvalonWorkNames,
  ownerLevel: boolean,
): AvalonWorkMoveGroup | null {
  if (names.me === null) return null;
  const asker = avalonRecordAskedBy(item);
  return avalonWorkMove(
    {
      state: item.state,
      owner: item.owner,
      waitingOn: item.waitingOn,
      late: item.late,
      confirmed: item.confirmed,
      askedBy: asker?._tag === "person" ? asker.personId : null,
      givenBy: item.givenBy ?? null,
      card: item.waiting !== undefined,
      ...(item.alsoOn === undefined ? {} : { alsoOn: item.alsoOn }),
    },
    { personId: names.me, ownerLevel },
  );
}

export type AvalonRecordChipTone = "wait" | "doing" | "late" | "done" | "plain";

/** The state chip above the title: the one word on where it stands for this viewer. */
export function avalonRecordChip(
  item: AvalonRecordDetail,
  view: Pick<AvalonWorkItemView, "suggestion" | "can" | "status" | "closed">,
  names: AvalonWorkNames,
  now: Date,
): { readonly tone: AvalonRecordChipTone; readonly label: string } {
  if (item.state === "done") return { tone: "done", label: "Done" };
  if (item.state === "dropped")
    return {
      tone: "plain",
      label: item.mistaken ? mSource(msg("Recorded by mistake")) : "Dropped",
    };
  if (item.late && item.dueAt !== null)
    return { tone: "late", label: avalonLateWords(item, names, now) };
  // Waiting on this viewer is theirs to move, never a pause (`avalonWorkWaitsOnMe`).
  if (avalonWorkWaitsOnMe(item, names)) return { tone: "plain", label: AVALON_WORK_YOURS_TO_DO };
  const handedToMe = item.handedBack !== undefined && isMe(item.owner, names);
  // Tasks' Needs you and this chip read one rule; a plain task of your own says its status.
  const move = avalonRecordMove(item, names, view.can.confirm);
  if (handedToMe || (move === "needsYou" && !isMe(item.owner, names)))
    return { tone: "wait", label: "Waiting on you" };
  if (item.state === "doing" || item.working) return { tone: "doing", label: "In progress" };
  if (item.state === "waiting") return { tone: "wait", label: view.status };
  return { tone: "plain", label: view.status };
}

export type AvalonNextStepAct =
  | "keep"
  | "decline"
  | "done"
  | "reopen"
  | "give"
  | "handBack"
  | "openWaiting";

/**
 * The one thing that moves this task for this viewer, drawn as a card under the title. `acts`
 * holds only moves the host takes from this viewer; the first is the primary one.
 */
export interface AvalonNextStepView {
  readonly kind: "suggested" | "handedBack" | "yours" | "late" | "agent" | "held" | "closed";
  readonly who: AvalonRecordWho | null;
  /** What follows the name: "suggested this task", "is on it". */
  readonly line: string;
  readonly when: string | null;
  /** Someone's own words, quoted: the holder's latest note, or a done task's last one. */
  readonly words: string | null;
  readonly note: string | null;
  /** A draft or question waiting in a chat about this task; `openWaiting` opens it there. */
  readonly waiting: AvalonRecordWaiting | null;
  readonly acts: ReadonlyArray<{ readonly id: AvalonNextStepAct; readonly label: string }>;
}

type NextStepInput = {
  readonly item: AvalonRecordDetail;
  readonly view: AvalonWorkItemView;
  readonly names: AvalonWorkNames;
  readonly now: Date;
  /** This viewer may change the task, and give it to someone. */
  readonly change: boolean;
  readonly give: boolean;
};

export function avalonNextStep(input: NextStepInput): AvalonNextStepView {
  const step = stepFor(input);
  const { item } = input;
  // A note beats the stored reason: it is the latest thing they said.
  const said =
    step.kind === "closed"
      ? item.state === "done"
        ? avalonLatestComment(item)
        : null
      : step.kind === "agent" || step.kind === "held" || step.kind === "late"
        ? avalonLatestComment(item, item.owner)
        : null;
  const waiting = item.waiting ?? null;
  return {
    ...step,
    words: said?.body ?? step.words,
    waiting,
    acts:
      waiting === null
        ? step.acts
        : [
            {
              id: "openWaiting",
              label:
                waiting.kind === "send"
                  ? AVALON_TASK_RECORD.openDraft
                  : AVALON_TASK_RECORD.openQuestion,
            },
            ...step.acts,
          ],
  };
}

/**
 * A task page's Brief section under the next-step card, web and phone: whole, or without its words
 * where the card quotes them already (keeping its Edit, who wrote it and earlier versions), or not
 * drawn where that leaves nothing to do.
 */
export function avalonTaskBrief(input: {
  readonly view: Pick<AvalonWorkItemView, "notes">;
  readonly step: Pick<AvalonNextStepView, "words">;
  /** This viewer may edit the brief here. */
  readonly edit: boolean;
  /** How many earlier versions of the brief there are. */
  readonly versions: number;
}): { readonly words: boolean } | null {
  if (input.view.notes === null) return input.versions > 0 ? { words: false } : null;
  const quoted = input.step.words === input.view.notes;
  if (!quoted) return { words: true };
  return input.edit || input.versions > 0 ? { words: false } : null;
}

/**
 * Where a task page's own controls sit for this viewer: status on the page, the rest in the ••• /
 * More menu; the Brief section carries the page's edit. Each is present only where the host takes
 * that move from this viewer, and Done or Reopen only where the next-step card doesn't offer it.
 */
export function avalonTaskControls(input: {
  readonly view: Pick<
    AvalonWorkItemView,
    "state" | "closed" | "can" | "assignLabel" | "handBackTo" | "takeBack"
  >;
  /** This viewer may change the task, and give it to someone. */
  readonly change: boolean;
  readonly give: boolean;
  /** What the next-step card offers (`avalonNextStep(...).acts`). */
  readonly step: ReadonlyArray<{ readonly id: AvalonNextStepAct }>;
}) {
  const { view, change, give } = input;
  const onCard = (id: AvalonNextStepAct) => input.step.some((act) => act.id === id);
  const offer = avalonWorkStatusOffer(view);
  const states =
    change && !view.closed && offer.states.some((c) => view.can.states.includes(c.state));
  const waiting = change && !view.closed && offer.waiting;
  const done = change && offer.done && !onCard("done");
  const reopen = change && offer.reopen && !onCard("reopen");
  return {
    page: {
      status: done || reopen || states || waiting ? { done, reopen, states, waiting } : null,
    },
    menu: {
      give: give && view.assignLabel !== null,
      takeBack: give && view.takeBack,
      handBack: change && view.handBackTo !== null,
      drop: change && !view.closed && offer.drop,
    },
  };
}

export type AvalonTaskPageStatus = NonNullable<
  ReturnType<typeof avalonTaskControls>["page"]["status"]
>;

function stepFor(input: NextStepInput): Omit<AvalonNextStepView, "waiting"> {
  const { item, view, names, now } = input;
  const to = (state: AvalonRecordDetail["state"]) =>
    input.change && view.can.states.includes(state);
  const giveAct =
    input.give && view.can.give ? [{ id: "give" as const, label: view.assignLabel ?? "" }] : [];
  const holder = avalonRecordWho(item.owner, names);
  const toldLater =
    item.toldWhenBack === undefined
      ? null
      : AVALON_TASK_RECORD.toldWhenBack(holder.name, avalonAwayDay(item.toldWhenBack, now));
  // A task waiting on this viewer never tells them nothing is needed: it says what it waits on.
  const waitsOnMe =
    item.state === "waiting" && item.waitingOn !== null && isMe(item.waitingOn, names);
  // Nothing asked of this viewer goes unsaid: who has it already says whose move it is.
  const nothingNeeded = waitsOnMe ? `${view.status}.` : null;
  // Theirs to do, with why it is when the record says and the card doesn't quote it already.
  const yoursToDo = (quoted: string | null) =>
    view.reason === null || quoted === view.reason
      ? `${AVALON_WORK_YOURS_TO_DO}.`
      : `${AVALON_WORK_YOURS_TO_DO}: ${view.reason}`;
  if (view.suggestion !== null) {
    const acts =
      input.change && view.can.confirm
        ? [
            { id: "keep" as const, label: "Keep it" },
            { id: "decline" as const, label: "Not needed" },
          ]
        : [];
    return {
      kind: "suggested",
      who: item.createdBy._tag === "system" ? null : avalonRecordSubject(item.createdBy, names),
      line:
        item.createdBy._tag === "system" ? "An agent suggested this task" : "suggested this task",
      when: formatAvalonTime(new Date(item.createdAt), now),
      words: null,
      note: acts.length === 0 ? nothingNeeded : null,
      acts,
    };
  }
  if (view.closed) {
    const closing = item.changes.find((change) =>
      change.fields.some((field) => field.field === "state" && field.to === item.state),
    );
    const by = closing?.by;
    const finished = item.state === "done" ? "finished this" : "dropped this";
    const at = closing?.at ?? item.closedAt;
    return {
      kind: "closed",
      who: by === undefined || by._tag === "system" ? null : avalonRecordSubject(by, names),
      line: by === undefined || by._tag === "system" ? capital(finished) : finished,
      when: at === null ? null : formatAvalonTime(new Date(at), now),
      words: null,
      note: null,
      acts: to("open") ? [{ id: "reopen", label: "Reopen" }] : [],
    };
  }
  const done = to("done") ? [{ id: "done" as const, label: "Mark done" }] : [];
  if (item.handedBack !== undefined && isMe(item.owner, names)) {
    return {
      kind: "handedBack",
      who: avalonRecordSubject(item.handedBack.by, names),
      line: "handed this back",
      when: formatAvalonTime(new Date(item.handedBack.at), now),
      words: view.reason,
      note: null,
      acts: [...done, ...giveAct],
    };
  }
  if (isMe(item.owner, names)) {
    const back =
      input.change && view.handBackTo !== null
        ? [{ id: "handBack" as const, label: `Hand back to ${view.handBackTo}` }]
        : [];
    return {
      kind: "yours",
      who: { name: "You", avatar: holder.avatar },
      line: "have this",
      // The card's own due control says when (`avalonTaskDue`).
      when: null,
      // What to do: the brief, and why it came only while there is none.
      words: view.notes ?? view.reason,
      note: waitsOnMe ? yoursToDo(view.notes ?? view.reason) : null,
      acts: [...done, ...back],
    };
  }
  if (item.late) {
    return {
      kind: "late",
      who: holder,
      line: "has this",
      when: null,
      words: null,
      note: toldLater ?? (giveAct.length === 0 || waitsOnMe ? nothingNeeded : null),
      acts: giveAct,
    };
  }
  if (item.owner._tag === "agent") {
    if (view.owner.retired)
      return {
        kind: "agent",
        who: holder,
        line: "is retired",
        when: null,
        words: null,
        note: "Nobody is working on this.",
        acts: giveAct,
      };
    const agent = item.owner.agentId;
    const latest = item.changes.find(
      (change) => change.by._tag === "agent" && change.by.agentId === agent,
    );
    return {
      kind: "agent",
      who: holder,
      line: item.working ? "is working on it now" : "is on it",
      when: latest === undefined ? null : `updated ${formatAvalonTime(new Date(latest.at), now)}`,
      words: null,
      note: nothingNeeded,
      acts: [],
    };
  }
  const waiting =
    item.state === "waiting" &&
    !waitsOnMe &&
    !(item.waitingOn !== null && samePrincipal(item.waitingOn, item.owner));
  return {
    kind: "held",
    who: holder,
    line: waiting ? view.status.replace(/^Waiting/, "is waiting") : "has this",
    when: null,
    words: null,
    note: toldLater ?? (waitsOnMe ? yoursToDo(null) : null),
    acts: [],
  };
}

export type AvalonActivityIcon =
  | "made"
  | "gave"
  | "due"
  | "brief"
  | "title"
  | "state"
  | "link"
  | "change";

/**
 * One line of a task's Activity: a change, with what it replaced beside what it became, or a
 * note someone left, with its files.
 */
export interface AvalonActivityLine {
  readonly key: string;
  readonly icon: AvalonActivityIcon | "comment";
  /** Set in bold ahead of `text`; null when the line names nobody first. */
  readonly who: string | null;
  readonly text: string;
  readonly when: string;
  readonly before: string | null;
  readonly after: string | null;
  /** An agent that did it for `who`, or their coding-agent key: "via Chief of staff". */
  readonly via: string | null;
  /** Why it went to its holder, quoted under the newest hand-over (or the making that gave it). */
  readonly quote: string | null;
  /** A note's own words and files; null on a change. */
  readonly comment: {
    readonly commentId: string;
    readonly body: string;
    readonly files: ReadonlyArray<AvalonAttachment>;
    readonly removed: boolean;
    readonly canRemove: boolean;
    readonly afterReading: string | null;
  } | null;
}

export const avalonActivityTail = (line: AvalonActivityLine) => {
  const said = [line.text, line.via === null ? "" : `via ${line.via}`]
    .filter((part) => part !== "")
    .join(", ");
  return said === "" ? `· ${line.when}` : `${said} · ${line.when}`;
};

const SHOWN_CHANGES = ["due", "title", "notes"] as const;

function changeIcon(change: AvalonRecordChange): AvalonActivityIcon {
  if (change.kind === "created") return "made";
  if (change.kind === "linked") return "link";
  const has = (name: string) => change.fields.some((field) => field.field === name);
  if (has("owner")) return "gave";
  if (has("state")) return "state";
  if (has("due")) return "due";
  if (has("notes")) return "brief";
  if (has("title")) return "title";
  return "change";
}

function beforeAfter(change: AvalonRecordChange, names: AvalonWorkNames, now: Date) {
  if (change.kind !== "updated") return { before: null, after: null };
  for (const name of SHOWN_CHANGES) {
    const field = change.fields.find((held) => held.field === name);
    if (field === undefined) continue;
    if (name === "due") {
      const allDay = change.fields.find((held) => held.field === "dueAllDay");
      return {
        before:
          avalonWorkDueDayText(field.from, allDay && { to: allDay.from }, now, names) ?? "No date",
        after: avalonWorkDueDayText(field.to, allDay, now, names) ?? "No date",
      };
    }
    const before = field.from?.trim() || null;
    const after = field.to?.trim() || null;
    if (before !== null || after !== null) return { before, after };
  }
  return { before: null, after: null };
}

/** "coding agent “Work laptop”": the kind is Avalon's word and the name the key's, quoted, so none poses as Avalon. */
const codingAgentVia = (name: string | undefined) =>
  name === undefined
    ? null
    : name === AVALON_CODING_AGENT_UNNAMED
      ? AVALON_CODING_AGENT_UNNAMED
      : `coding agent “${name}”`;

function changeLine(
  change: AvalonRecordChange,
  names: AvalonWorkNames,
  now: Date,
): AvalonActivityLine {
  const full = avalonWorkChangeText(change, names, now, "work", "brief");
  const actor = avalonWorkActorName(change.by, names);
  const named = full.startsWith(`${actor} `);
  // An agent acting for a person: the person did it, through the agent.
  const asker = change.by._tag === "agent" && named ? change.askedBy : undefined;
  return {
    key: `change:${change.seq}`,
    icon: changeIcon(change),
    who:
      asker !== undefined
        ? avalonWorkActorName({ _tag: "person", personId: asker }, names)
        : named
          ? actor
          : null,
    text: named ? full.slice(actor.length + 1) : full,
    when: formatAvalonTime(new Date(change.at), now),
    ...beforeAfter(change, names, now),
    via:
      asker !== undefined
        ? actor
        : named && change.by._tag === "person"
          ? codingAgentVia(change.codingAgent)
          : null,
    quote: null,
    comment: null,
  };
}

function commentLine(
  comment: AvalonRecordComment,
  names: AvalonWorkNames,
  now: Date,
): AvalonActivityLine {
  const removed = comment.removed !== undefined;
  return {
    key: `comment:${comment.commentId}`,
    icon: "comment",
    who: avalonWorkActorName(comment.by, names),
    text: removed ? AVALON_TASK_RECORD.removed : "",
    when: formatAvalonTime(new Date(comment.at), now),
    before: null,
    after: null,
    via: comment.by._tag === "person" ? codingAgentVia(comment.codingAgent) : null,
    quote: null,
    comment: {
      commentId: comment.commentId,
      body: comment.body,
      files: comment.files,
      removed,
      canRemove: comment.canRemove === true,
      afterReading: removed ? null : (comment.afterReading ?? null),
    },
  };
}

/**
 * A task's Activity: its changes and notes in one thread, oldest first, each with who, when and
 * what moved. A note and a change at the same moment read change first.
 */
export function avalonTaskActivity(
  item: Pick<AvalonRecordDetail, "changes" | "comments">,
  names: AvalonWorkNames,
  now: Date,
  /** Why its holder has it (`AvalonWorkItemView.reason`), quoted where it was given. */
  reason: string | null = null,
): ReadonlyArray<AvalonActivityLine> {
  const gave =
    reason === null
      ? undefined
      : item.changes.find(
          (change) =>
            change.kind === "created" || change.fields.some((field) => field.field === "owner"),
        );
  const lines = [
    ...[...item.changes].reverse().map((change) => {
      const line = changeLine(change, names, now);
      return {
        at: Date.parse(change.at),
        order: 0,
        line: change === gave ? { ...line, quote: reason } : line,
      };
    }),
    ...(item.comments ?? []).map((comment) => ({
      at: Date.parse(comment.at),
      order: 1,
      line: commentLine(comment, names, now),
    })),
  ];
  return lines
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => a.at - b.at || a.order - b.order || a.index - b.index)
    .map((entry) => entry.line);
}

/** Who wrote the brief as it reads now, and when: "Rhea, 12 Nov". Null with no brief. */
export function avalonBriefBy(
  item: Pick<AvalonRecordDetail, "notes" | "changes" | "createdBy" | "createdAt">,
  names: AvalonWorkNames,
  now: Date,
): {
  readonly name: string;
  readonly avatar: AvalonAvatarView | null;
  readonly when: string;
} | null {
  if (item.notes.trim() === "") return null;
  const wrote = item.changes.find((change) =>
    change.fields.some((field) => field.field === "notes"),
  );
  const by = wrote?.by ?? item.createdBy;
  return {
    name: avalonWorkActorName(by, names),
    avatar: by._tag === "system" ? null : avalonWorkAvatar(by),
    when: formatAvalonTime(new Date(wrote?.at ?? item.createdAt), now),
  };
}

/** Details' With row: who else is on a task besides its holder. */
export const AVALON_TASK_WITH = {
  label: "With",
  add: "Put someone on it",
  /** The With row's value while nobody else is on it, for a reader who may put someone on. */
  none: "Add someone",
  remove: (name: string) => `Take ${name} off it`,
  leave: "Leave",
  leaveLabel: "Leave this task",
  full: `${AVALON_WORK_ALSO_ON_MAX} are on it, the most a task takes.`,
  /** As the Team list says it beside someone whose access was removed. */
  noAccess: "No access",
  invited: "Invited",
} as const;

export interface AvalonTaskWithPerson {
  readonly key: string;
  readonly principal: AvalonWorkPrincipal;
  /** A person's first name, an agent's whole name; "You" for the reader. */
  readonly name: string;
  readonly avatar: AvalonAvatarView;
  /** No access, Invited or Retired, said quietly beside the name; null when all is well. */
  readonly status: string | null;
  /** × takes them off, Leave takes the reader off; null offers neither. */
  readonly act: "remove" | "leave" | null;
}

/**
 * Who else is on a task, as Details lists them under With, and whether the reader may
 * put someone on it: `edit` is the task's `can.edit`, `change` whether this device may update
 * tasks at all, which is all Leave needs. `joined` marks who no longer opens Avalon.
 */
export function avalonTaskWith(input: {
  readonly item: Pick<AvalonRecord, "alsoOn">;
  readonly names: AvalonWorkNames;
  readonly edit: boolean;
  readonly change: boolean;
  readonly joined?: ReadonlyArray<AvalonPersonId> | null;
  readonly invited?: ReadonlyArray<AvalonPersonId> | null;
}): {
  readonly people: ReadonlyArray<AvalonTaskWithPerson>;
  readonly add: boolean;
  readonly full: string | null;
} {
  const { names } = input;
  const on = input.item.alsoOn ?? [];
  const edit = input.edit && input.change;
  const joined = input.joined == null ? null : new Set<string>(input.joined);
  const invited = new Set<string>(input.invited ?? []);
  const people = on.map((who): AvalonTaskWithPerson => {
    const me = isMe(who, names);
    const status =
      who._tag === "agent"
        ? names.retired?.has(who.agentId) === true
          ? AVALON_RETIRED_LABEL
          : null
        : joined === null || joined.has(who.personId)
          ? null
          : invited.has(who.personId)
            ? AVALON_TASK_WITH.invited
            : AVALON_TASK_WITH.noAccess;
    const name = avalonWorkName(who, names);
    return {
      key: avalonWorkPrincipalKey(who),
      principal: who,
      name: who._tag === "agent" || me ? name : (name.split(/\s+/)[0] ?? name),
      avatar: avalonWorkAvatar(who),
      status,
      act: me && input.change ? "leave" : edit ? "remove" : null,
    };
  });
  const room = on.length < AVALON_WORK_ALSO_ON_MAX;
  return { people, add: edit && room, full: edit && !room ? AVALON_TASK_WITH.full : null };
}

/** Who can be put on a task: the holder's own picker, less its holder and whoever is on it. */
export function avalonTaskWithChoices(
  assignees: {
    readonly leads: ReadonlyArray<AvalonWorkAssignee>;
    readonly people: ReadonlyArray<AvalonWorkAssignee>;
  },
  item: {
    readonly owner: AvalonWorkPrincipal | null;
    readonly alsoOn?: ReadonlyArray<AvalonWorkPrincipal> | undefined;
  },
) {
  const free = (row: AvalonWorkAssignee) =>
    !avalonWorkSamePrincipal(row.principal, item.owner) &&
    !(item.alsoOn ?? []).some((who) => avalonWorkSamePrincipal(who, row.principal));
  return {
    leads: assignees.leads.filter(free).map((row) => ({ ...row, current: false })),
    people: assignees.people.filter(free).map((row) => ({ ...row, current: false })),
  };
}

/** The list once `who` is taken off it. */
export const avalonTaskWithout = (
  item: Pick<AvalonRecord, "alsoOn">,
  who: AvalonWorkPrincipal,
): ReadonlyArray<AvalonWorkPrincipal> =>
  (item.alsoOn ?? []).filter((one) => !avalonWorkSamePrincipal(one, who));

/**
 * Who holds a task or a list entry, and whether pressing it opens the hand-over: only for a reader
 * the host lets give it (the holder or owner level) on a device that may give.
 */
export function avalonRecordHeld(input: {
  readonly item: Pick<AvalonRecordDetail, "owner">;
  readonly view: Pick<AvalonWorkItemView, "owner" | "can" | "assignLabel">;
  readonly names: AvalonWorkNames;
  /** This device may give tasks to someone. */
  readonly give: boolean;
}): AvalonRecordWho & { readonly opens: boolean } {
  const { view, names } = input;
  const holder = avalonRecordWho(input.item.owner, names);
  return {
    ...holder,
    name: view.owner.retired
      ? `${holder.name} (${AVALON_RETIRED_LABEL.toLowerCase()})`
      : holder.name,
    opens: input.give && view.can.give && view.assignLabel !== null,
  };
}

/**
 * Details' Held by and With rows. Held by opens the hand-over only for a reader who may give the
 * task; With opens a menu where someone on it can be taken off or the reader can leave, goes
 * straight to the picker when adding is all there is, and is absent when it has nothing to say.
 */
export function avalonTaskPeopleRows(input: {
  readonly item: Pick<AvalonRecordDetail, "owner">;
  readonly view: Pick<AvalonWorkItemView, "owner" | "can" | "assignLabel">;
  readonly names: AvalonWorkNames;
  /** This device may give tasks to someone. */
  readonly give: boolean;
  readonly with: ReturnType<typeof avalonTaskWith>;
}): {
  readonly held: AvalonRecordWho & { readonly opens: boolean };
  readonly with: { readonly value: string; readonly opens: "menu" | "add" | null } | null;
} {
  const { people, add } = input.with;
  const acts = people.some((who) => who.act !== null);
  const first = people[0]?.name ?? "";
  const value =
    people.length === 0
      ? AVALON_TASK_WITH.none
      : people.length === 1
        ? first
        : people.length === 2
          ? `${first} and ${people[1]?.name ?? ""}`
          : `${first} and ${people.length - 1} more`;
  return {
    held: avalonRecordHeld(input),
    with: people.length === 0 && !add ? null : { value, opens: acts ? "menu" : add ? "add" : null },
  };
}

/**
 * Where a task came from, said once under Details: "Asked by you · given to Dev through Chief of
 * staff · Nov 23". Null when the record names nobody who asked or gave it.
 */
export function avalonTaskOrigin(
  item: Pick<
    AvalonRecordDetail,
    | "owner"
    | "createdBy"
    | "assignedBy"
    | "assignedByAgent"
    | "assignedAt"
    | "askedBy"
    | "changes"
    | "handedBack"
    | "state"
  >,
  names: AvalonWorkNames,
  now: Date,
): string | null {
  const asker = avalonRecordAskedBy(item);
  const move = avalonWorkGiven(item);
  const when = (at: string) => formatAvalonTime(new Date(at), now);
  const holder = avalonWorkName(item.owner, names, "you");
  const gave =
    move === null
      ? null
      : move.kind === "handedBack"
        ? `handed back by ${avalonWorkName(move.by, names, "you")} · ${when(move.at)}`
        : move.kind === "handedBackChange"
          ? `handed back by ${move.by._tag === "system" ? "Avalon Flow" : avalonWorkName(move.by, names, "you")} · ${when(move.at)}`
          : [
              (asker !== null && samePrincipal(asker, move.giver)
                ? `given to ${holder}`
                : `${avalonWorkName(move.giver, names, "you")} gave it to ${holder}`) +
                (move.via === null ? "" : ` through ${avalonWorkActorName(move.via, names)}`),
              move.at === null ? null : when(move.at),
            ]
              .filter((part) => part !== null)
              .join(" · ");
  const line = [asker === null ? null : `Asked by ${avalonWorkName(asker, names, "you")}`, gave]
    .filter((part) => part !== null)
    .join(" · ");
  return line === "" ? null : capital(line);
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
