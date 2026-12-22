// oxlint-disable effecttsgo/global-date -- Pure view helpers compare due times with the reader's local day, outside an Effect runtime.
import {
  AVALON_WORK_MOVE_PLACES,
  avalonWorkMove,
  avalonWorkMoveOrder,
  type AvalonChoiceOption,
  type AvalonPulseFact,
  type AvalonPulseScreenRead,
  type AvalonRecord,
  type AvalonWorkMoveCard,
  type AvalonWorkMoveCounts,
  type AvalonWorkMoveGroup,
  type AvalonWorkMovePlace,
  type AvalonWorkRowMove,
  type AvalonWorkSummary,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { avalonAttention, type AvalonAttentionRow } from "./avalonAttention.ts";
import { mSource, type M } from "gt-i18n";
import { avalonMayHaveGoneLine } from "./avalonChoicePresentation.ts";
import { AVALON_TASK_RECORD, avalonLateWords } from "./avalonTaskRecord.ts";
import { avalonWorkFilterCleared, avalonWorkFilterLabel } from "./avalonWorkHome.ts";
import {
  AVALON_WORK_COPY,
  type AvalonWorkAction,
  type AvalonWorkChangesState,
  type AvalonWorkNotice,
} from "./avalonWorkChanges.ts";
import {
  AVALON_WORK_DEFAULT_FILTER,
  AVALON_WORK_STEPS,
  AVALON_WORK_URGENT,
  avalonWorkByMove,
  avalonWorkClosed,
  avalonWorkDueChoices,
  avalonWorkDueDays,
  avalonWorkDueText,
  avalonMidSentence,
  avalonWorkName,
  avalonWorkPrincipalKey,
  avalonWorkStatusText,
  avalonWorkSameFilter,
  avalonWorkWaitsOnMe,
  type AvalonTaskGroupBy,
  type AvalonWorkFilter,
  type AvalonWorkNames,
  type AvalonWorkOverview,
  type AvalonWorkRef,
  type AvalonWorkViewId,
} from "./avalonWork.ts";

/** What the phone's Tasks says, in the drawing's words. */
export const AVALON_TASKS = {
  groups: {
    needsYou: "Waiting on you",
    waiting: "Waiting on others",
    rest: "Rest of the team",
  } satisfies Record<AvalonWorkMoveGroup, string>,
  /** Your own tasks nothing asks of yet, outside Needs you's count. */
  noDateGroup: "No date",
  comingUp: "Coming up",
  yourProjects: "Your projects",
  done: "Done in the last 14 days",
  clearTitle: "No tasks need you right now",
  clearDetail: "Nothing late or due. Cards waiting on you are in Chats.",
  teammateFoot: "You see tasks you hold, tasks you asked for, and tasks on your projects.",
  teammateFootWithoutClients: "You see tasks you hold and tasks you asked for.",
  groupBy: "Group by",
  approve: "Approve and send",
  review: "Review",
  other: "Other…",
  giveTo: "Give to…",
  nudge: (name: string) => `Nudge ${name}`,
  nudged: "Nudged today",
  sent: (to: string | null) => (to === null ? "Sent" : `Sent to ${to}`),
  answered: (label: string) => `Answered: ${label}`,
  replyHint: "Sends this as your reply",
  nudgeFailed: "Couldn't send the nudge.",
  handedBack: (name: string, note: string | null) =>
    note === null ? `${name} handed this back` : `${name} handed this back: “${note}”`,
  asked: (name: string) => `${name} asked where this stands`,
  working: "Working on it",
  dueToday: "Due today",
  noDate: "No date",
  notInProject: "Not in a project",
  notForClient: "Not for a client",
  with: (name: string) => `with ${name}`,
  withCount: (count: number) => `with ${count}`,
  withYou: "with you",
  /** A row's audience, said only where it isn't its project's usual one (`avalonTaskAudienceWord`). */
  audience: { team: "Shared with team", me: "Private" },
  /** What tapping a folded heading does, said to a screen reader and as a pointer's hint. */
  showDelegated: "Shows these tasks",
  hideDelegated: "Hides these tasks",
  searchAll: (text: string) => `Search all Spaces for “${text}”`,
  searchAllNote: "Only what you can open. Back returns to these filters.",
} as const;

export const AVALON_TASK_GROUP_BY: ReadonlyArray<{
  readonly id: AvalonTaskGroupBy;
  readonly label: string;
}> = [
  { id: "me", label: "Me first" },
  { id: "project", label: "Project" },
  { id: "person", label: "Person" },
  { id: "due", label: "Due date" },
  { id: "status", label: "Status" },
];

/** Tasks' Mine | Team switch and its one Filter. */
export const AVALON_TASK_FILTER = {
  mine: "Mine",
  team: "Team",
  scope: "Whose list",
  status: "Show",
  open: "Open",
  done: "Closed",
  only: "Only show",
  any: "Anything open",
  week: "Due this week",
  waiting: "Marked waiting",
  late: "Late",
  doing: "In progress",
  reset: "Reset",
  showing: (shown: number, of: number) => `Showing ${shown} of ${of}`,
  of: (shown: number, of: number) => `${shown} of ${of}`,
} as const;

export type AvalonTasksScope = "mine" | "team";

/** A list's grouping, Me until one is chosen. */
export const avalonTasksGroupBy = (filter: Pick<AvalonWorkFilter, "groupBy">): AvalonTaskGroupBy =>
  filter.groupBy ?? "me";

/** Mine is Me first, by whose move it is; Team is everyone's, by person or another grouping. */
export const avalonTasksScope = (filter: AvalonWorkFilter): AvalonTasksScope =>
  avalonTasksGroupBy(filter) === "me" ? "mine" : "team";

const narrowedToRecord = (filter: AvalonWorkFilter) =>
  filter.party !== null || filter.project !== null;

/**
 * Switches Mine and Team. On a list narrowed to a client or project, Mine is the reader's own tasks
 * there (the by-move list never narrows), and Team lets go of the reader again.
 */
export function avalonTasksScoped(
  filter: AvalonWorkFilter,
  scope: AvalonTasksScope,
  me: AvalonWorkNames["me"],
): AvalonWorkFilter {
  if (avalonTasksScope(filter) === scope) return filter;
  if (scope === "team") {
    const mineOwner =
      narrowedToRecord(filter) && filter.owner?._tag === "person" && filter.owner.personId === me;
    return { ...filter, groupBy: "person", ...(mineOwner ? { owner: null } : {}) };
  }
  return {
    ...filter,
    groupBy: "me",
    ...(narrowedToRecord(filter) && me !== null
      ? { owner: { _tag: "person", personId: me } as const }
      : {}),
  };
}

/**
 * Tasks opened from a client's or project's page ("All N open tasks", "N waiting", "N done and
 * dropped"): everyone's tasks on that record, so the list starts on Team.
 */
export const avalonTasksNarrowedTo = (
  to: { readonly party: AvalonWorkRef | null; readonly project: AvalonWorkRef | null },
  view?: AvalonWorkViewId,
): AvalonWorkFilter => ({
  ...AVALON_WORK_DEFAULT_FILTER,
  party: to.party,
  project: to.project,
  ...(view === undefined ? {} : { view }),
  groupBy: "person",
});

/** True when Team is unnarrowed and should exclude the current user's own tasks. */
export const avalonTasksExcludeMine = (filter: AvalonWorkFilter): boolean =>
  avalonTasksScope(filter) === "team" &&
  filter.owner === null &&
  filter.party === null &&
  filter.project === null;

/**
 * The totals beside Mine and Team: Mine is every task in its groups, from the by-move read's
 * `counts`, so it has no number while Team shows or an older host answers; Team is every open task
 * the reader can see (excluding the reader's own tasks when `me` is provided). `overview` is read unnarrowed.
 */
export function avalonTasksScopeTotals(
  overview: AvalonWorkOverview,
  counts: AvalonWorkMoveCounts | null,
  me?: AvalonWorkNames["me"],
  summary?: AvalonWorkSummary | null,
): Record<AvalonTasksScope, number | null> {
  const open = overview.chips.find((one) => one.id === "open")?.count ?? null;
  const myOpen =
    me == null
      ? 0
      : summary != null
        ? (summary.owners.find((one) => one.owner._tag === "person" && one.owner.personId === me)
            ?.open ?? 0)
        : (overview.owners.find((one) => one.owner._tag === "person" && one.owner.personId === me)
            ?.open ?? 0);
  const team = open === null ? null : Math.max(0, open - myOpen);
  const mine =
    counts === null
      ? null
      : counts.needsYou + counts.waiting + (counts.noDate ?? 0) + (counts.comingUp ?? 0);
  return { mine, team };
}

const ONLY_VIEWS = ["late", "week", "waiting", "doing"] as const;

/**
 * Tasks' one Filter: Open or Done, Only show one of Late, Due this week, Marked waiting and In
 * progress (a second tap takes it off), how many of how many it shows, and the one chip saying
 * what it is narrowed to. `of` is every task in Open or Done, unnarrowed; `shown` the host's total.
 */
export function avalonTaskFilter(input: {
  readonly filter: AvalonWorkFilter;
  readonly overview: AvalonWorkOverview;
  readonly names: AvalonWorkNames;
  readonly shown: number | null;
  readonly scope: ReturnType<typeof avalonTasksScopeTotals> | null;
  readonly of: number | null;
}) {
  const { filter, overview } = input;
  const count = (view: AvalonWorkViewId) =>
    overview.chips.find((one) => one.id === view)?.count ?? null;
  const done = filter.view === "closed";
  const label = avalonWorkFilterLabel(filter, input.names);
  // The by-move response also includes Team's rest group, which Mine never renders.
  const shown = input.scope !== null && avalonWorkByMove(filter) ? input.scope.mine : input.shown;
  const known = shown !== null && input.of !== null;
  const cleared = avalonWorkFilterCleared(filter);
  return {
    status: (["open", "closed"] as const).map((view) => ({
      id: view,
      label: view === "open" ? AVALON_TASK_FILTER.open : AVALON_TASK_FILTER.done,
      count: count(view),
      selected: view === "closed" ? done : !done,
      next: { ...filter, view, result: "both" } satisfies AvalonWorkFilter,
    })),
    only: done
      ? []
      : ONLY_VIEWS.map((view) => ({
          id: view,
          label: AVALON_TASK_FILTER[view],
          count: count(view),
          selected: filter.view === view,
          next: {
            ...filter,
            view: filter.view === view ? "open" : view,
          } satisfies AvalonWorkFilter,
        })),
    showing: known ? AVALON_TASK_FILTER.showing(shown, input.of!) : null,
    chip:
      label === null
        ? null
        : known
          ? `${label} · ${AVALON_TASK_FILTER.of(shown, input.of!)}`
          : label,
    /** Null when there is nothing to take off. */
    reset: avalonWorkSameFilter(cleared, filter) ? null : cleared,
  };
}

/**
 * Open tasks in hand the reader is on but doesn't hold: what the host's per-holder counts leave
 * out of Mine (`avalonWorkOverview`'s `onMine`).
 */
export function avalonTasksOnCount(
  records: ReadonlyArray<AvalonRecord>,
  me: AvalonWorkNames["me"],
): number {
  const isMe = (who: AvalonRecord["owner"]) => who._tag === "person" && who.personId === me;
  return records.filter(
    (record) =>
      !avalonWorkClosed(record.state) && !isMe(record.owner) && (record.alsoOn ?? []).some(isMe),
  ).length;
}

/** The chip that says Team is grouped some other way than by person, and clears it. */
export const avalonTaskGroupedChip = (groupBy: AvalonTaskGroupBy | undefined): string | null => {
  if (groupBy === undefined || groupBy === "me" || groupBy === "person") return null;
  const label = AVALON_TASK_GROUP_BY.find((one) => one.id === groupBy)?.label ?? groupBy;
  return `Grouped by ${label.toLowerCase()}`;
};

/**
 * The Needs you number, read alike by its heading and the dock's Tasks badge: the Tasks read's own
 * count with the deal facts beside it (`avalonTasksDealFactsOf`). Null until the count has arrived.
 */
import {
  AVALON_PERSON_TASKS_SHOWN,
  avalonNeedsYouCount,
  avalonPersonTasksCount,
  avalonPersonTasksCountText,
  avalonPersonTasksOnMoreText,
  avalonPersonTasksOnOnlyText,
  avalonTasksDealFactsOf,
  avalonTasksMostUrgent,
} from "./avalonOpenCounts.ts";

/** A person's page: the open tasks they hold or are on that the reader sees, and the top few. */
export const AVALON_PERSON_TASKS = {
  title: "Tasks",
  shown: AVALON_PERSON_TASKS_SHOWN,
  count: avalonPersonTasksCountText,
  onMore: avalonPersonTasksOnMoreText,
  onOnly: avalonPersonTasksOnOnlyText,
  none: "No open tasks you can see.",
  seeAll: "See all in Tasks",
  failed: "Couldn't load their tasks.",
} as const;

export {
  avalonNeedsYouCount,
  avalonPersonTasksCount,
  avalonTasksDealFactsOf,
  avalonTasksMostUrgent,
};

/**
 * A row's line after who has it: one coloured word first when there is one (late in red, due
 * today in amber, an agent working in blue), then when it is due and its client or project.
 */
export interface AvalonTaskLine {
  /** Null on the reader's own Tasks for a task they hold: the list is theirs. */
  readonly holder: string | null;
  /** Who sees it, beside the holder, only where that isn't its project's usual audience. */
  readonly audience: string | null;
  /** Who else is on it, after the holder: "with Asha", "with 2", or "with you" for the reader. */
  readonly with: string | null;
  readonly lead: { readonly text: string; readonly tone: "late" | "soon" | "working" } | null;
  readonly rest: string;
  /** Someone marked it urgent and it is still open: the row's flag. */
  readonly urgent: boolean;
}

export function avalonTaskLine(
  record: AvalonRecord,
  names: AvalonWorkNames,
  now: Date,
  /** The heading already names its project, or a step stands in for "No date". */
  options: {
    readonly inProject?: boolean;
    readonly quietNoDate?: boolean;
    /** The reader's own Tasks, where their own name needn't be said. */
    readonly ownList?: boolean;
    /** The client or project every row shares (`avalonTasksSharedAbout`), said by none of them. */
    readonly sharedAbout?: string | null;
  } = {},
): AvalonTaskLine {
  const closed = avalonWorkClosed(record.state);
  const working = record.working || (record.owner._tag === "agent" && record.state === "doing");
  const day = closed ? null : avalonWorkDueText(record, names, now);
  const today = !closed && !record.late && avalonWorkDueDays(record, names, now) === 0;
  const lead =
    record.late && record.dueAt !== null
      ? { text: avalonLateWords(record, names, now), tone: "late" as const }
      : working && !closed
        ? { text: AVALON_TASKS.working, tone: "working" as const }
        : today
          ? { text: AVALON_TASKS.dueToday, tone: "soon" as const }
          : null;
  const due =
    lead?.tone === "late" || today
      ? null
      : day !== null
        ? `Due ${day}`
        : closed || options.quietNoDate === true || lead !== null
          ? null
          : AVALON_TASKS.noDate;
  const named = record.party?.title ?? record.project?.title ?? null;
  const about = options.inProject || named === (options.sharedAbout ?? null) ? null : named;
  // The clock (`avalonWorkRow`'s state) always has these words beside it; one waiting on the
  // reader is drawn as a to-do and says nothing of waiting.
  const waiting =
    record.state !== "waiting" || avalonWorkWaitsOnMe(record, names)
      ? null
      : record.waitingOn === null
        ? avalonWorkStatusText(record, names)
        : `Waiting on ${avalonMidSentence(avalonWorkName(record.waitingOn, names, "you"))}`;
  const mine = record.owner._tag === "person" && record.owner.personId === names.me;
  const on = record.alsoOn ?? [];
  const only = on[0];
  return {
    holder: options.ownList === true && mine ? null : avalonWorkName(record.owner, names),
    audience: avalonTaskAudienceWord(record),
    with: on.some((who) => who._tag === "person" && who.personId === names.me)
      ? AVALON_TASKS.withYou
      : only === undefined
        ? null
        : on.length > 1
          ? AVALON_TASKS.withCount(on.length)
          : AVALON_TASKS.with(
              only._tag === "agent"
                ? avalonWorkName(only, names)
                : (avalonWorkName(only, names).split(/\s+/)[0] ?? ""),
            ),
    lead,
    rest: [
      closed ? avalonWorkStatusText(record, names) : null,
      waiting,
      due,
      record.steps === undefined ? null : AVALON_WORK_STEPS.count(record.steps),
      about,
    ]
      .filter((part) => part !== null)
      .join(" · "),
    urgent: record.urgent === true && !closed,
  };
}

/**
 * A task's audience in a row's words where it differs from the usual one: its people and its
 * project's (`avalonWorkAudience`). Private by its project or client is that project's usual, so
 * only its own private mark or sharing with the team is said; the task's page says it in full.
 */
export function avalonTaskAudienceWord(
  record: Pick<AvalonRecord, "sensitive" | "sensitiveInherited" | "shared" | "state">,
): string | null {
  if (avalonWorkClosed(record.state) || record.sensitiveInherited === true) return null;
  if (record.sensitive) return AVALON_TASKS.audience.me;
  return record.shared === true ? AVALON_TASKS.audience.team : null;
}

/** The client (else project) every one of several tasks names, which their rows needn't repeat. */
export function avalonTasksSharedAbout(records: ReadonlyArray<AvalonRecord>): string | null {
  const named = new Set(
    records.map((record) => record.party?.title ?? record.project?.title ?? null),
  );
  const [only] = named;
  return records.length > 1 && named.size === 1 ? (only ?? null) : null;
}

/** The one step a row carries for this reader, drawn under its line. */
export type AvalonTaskStep =
  | {
      readonly kind: "send";
      readonly line: string;
      readonly card: AvalonWorkMoveCard;
      /**
       * The card's Confirm; null on a card with none, or one whose earlier try may have gone,
       * which only Review opens.
       */
      readonly approve: AvalonChoiceOption | null;
      /** That an earlier try at this mail may already have gone (`avalonMayHaveGoneLine`). */
      readonly mayHaveGone: string | null;
      /** Who it goes to, for "Sent to …" once confirmed. */
      readonly to: string | null;
    }
  | {
      readonly kind: "question";
      readonly line: string;
      readonly card: AvalonWorkMoveCard;
      readonly options: ReadonlyArray<AvalonChoiceOption>;
    }
  | {
      readonly kind: "nudge";
      /** The holder's last word, quoted with their name; null when they left none. */
      readonly line: string | null;
      readonly name: string;
      readonly nudged: boolean;
      readonly give: boolean;
    }
  /** What someone did to a task the reader holds: handed it back, or asked where it stands. */
  | { readonly kind: "told"; readonly line: string };

const QUESTION_BUTTONS = 3;

/** The open task's row leaves its card to the task beside it: one set of answer buttons, not two. */
export const avalonTaskRowStep = <T extends AvalonTaskStep>(
  step: T | null,
  open: boolean,
): T | null =>
  open && step !== null && (step.kind === "send" || step.kind === "question") ? null : step;

/**
 * What a row's step did stands for the card it answered (`widgetId`): once the list reads a newer
 * card for the row, such as the same mail back after a failed send, the row offers that one.
 */
export function avalonTaskStepStatusShown<S extends object>(
  status: S | undefined,
  step: AvalonTaskStep | null,
): S | null {
  if (status === undefined) return null;
  const answered = "widgetId" in status ? status.widgetId : undefined;
  const card = step === null || !("card" in step) ? undefined : step.card.widgetId;
  return answered === undefined || card === undefined || card === answered ? status : null;
}

export function avalonTaskStep(
  record: AvalonRecord,
  move: AvalonWorkRowMove | null,
  names: AvalonWorkNames,
  now: Date = new Date(),
  resolve: M = mSource,
): AvalonTaskStep | null {
  if (move === null || avalonWorkClosed(record.state)) return null;
  const { card } = move;
  if (card !== undefined)
    return card.kind === "send"
      ? {
          kind: "send",
          line: card.preview,
          card,
          approve:
            card.mayHaveGone === undefined
              ? (card.options.find((option) => option.kind === "yes") ?? null)
              : null,
          mayHaveGone:
            card.mayHaveGone === undefined
              ? null
              : avalonMayHaveGoneLine(card.mayHaveGone, now, resolve),
          to: record.party?.title ?? null,
        }
      : {
          kind: "question",
          line: card.preview,
          card,
          options: card.options.slice(0, QUESTION_BUTTONS),
        };
  const holder = record.owner;
  if (holder._tag === "person" && holder.personId === names.me) {
    const first = (by: AvalonRecord["owner"], codingAgent?: boolean) => {
      const name = avalonWorkName(by, names).split(/\s+/)[0] ?? "";
      return codingAgent === true ? `${name} (coding agent)` : name;
    };
    // From the stored hand-back, as the task's page reads it: a change and its Undo keep it.
    if (record.handedBack !== undefined)
      return {
        kind: "told",
        line: AVALON_TASKS.handedBack(
          first(record.handedBack.by, move.handedBackByCodingAgent),
          move.handedBackNote ?? null,
        ),
      };
    if (move.askedBy !== undefined)
      return {
        kind: "told",
        line: AVALON_TASKS.asked(
          first({ _tag: "person", personId: move.askedBy }, move.askedByCodingAgent),
        ),
      };
    return null;
  }
  if (
    move.group === "needsYou" &&
    record.late &&
    holder._tag === "person" &&
    holder.personId !== names.me
  ) {
    const name = avalonWorkName(holder, names).split(/\s+/)[0] ?? "";
    return {
      kind: "nudge",
      line: move.said === undefined ? null : `${name}: “${move.said}”`,
      name,
      nudged: move.nudgedAt !== undefined,
      give: record.can?.give ?? false,
    };
  }
  return null;
}

/** One line of Tasks: a heading, the all-clear, a task, the Done row or the teammate's note. */
export type AvalonTasksItem<R extends AvalonRecord> =
  | {
      readonly type: "heading";
      readonly key: string;
      readonly title: string;
      /** The host's count of every match; null where the host gave none. */
      readonly count: number | null;
      /** Its client, beside a project heading. */
      readonly aside: string | null;
      /** A project heading opens the project. */
      readonly project: { readonly key: string; readonly title: string } | null;
      /** A heading that folds its rows away: Mine's tasks waiting on others. */
      readonly fold?: { readonly open: boolean };
    }
  | { readonly type: "clear"; readonly key: string }
  /** A deal or prospect that stopped moving, with the client page's answers to it. */
  | {
      readonly type: "fact";
      readonly key: string;
      readonly row: AvalonAttentionRow;
      readonly first: boolean;
      readonly last: boolean;
    }
  | {
      readonly type: "task";
      readonly key: string;
      readonly record: R;
      readonly move: AvalonWorkRowMove | null;
      /** Under its own project's heading, the row needn't name it. */
      readonly inProject: boolean;
      /** Where it sits in its group's card, for the card's rounded ends. */
      readonly first: boolean;
      readonly last: boolean;
      /** Ticked done just now and held in place, struck through (`avalonTasksWithTicked`). */
      readonly ticked?: true;
    }
  | { readonly type: "done"; readonly key: string; readonly count: number }
  | { readonly type: "foot"; readonly key: string; readonly text: string };

/** With the company's zone, urgent leads its whole due day; without, those due at one time. */
const lateOf = (record: AvalonRecord, zone?: string | null) => {
  const dueMs = record.dueAt === null ? null : Date.parse(record.dueAt);
  return {
    late: record.late,
    dueMs,
    createdMs: Date.parse(record.createdAt),
    key: record.key,
    urgent: record.urgent === true,
    ...(zone == null
      ? {}
      : {
          day:
            dueMs === null || Number.isNaN(dueMs)
              ? null
              : DateTime.formatIsoDate(DateTime.makeZonedUnsafe(dueMs, { timeZone: zone })),
        }),
  };
};
const byOrder = (a: AvalonRecord, b: AvalonRecord, zone?: string | null) =>
  avalonWorkMoveOrder(lateOf(a, zone), lateOf(b, zone));

/**
 * The projects the Filter narrows to: the reader's own choices, then any other project a task in
 * view is in, so a teammate can narrow to a project they see tasks of without being on it.
 */
export function avalonTaskFilterProjects(
  choices: ReadonlyArray<AvalonWorkRef>,
  records: ReadonlyArray<AvalonRecord>,
): ReadonlyArray<AvalonWorkRef> {
  const held = new Set(choices.map((choice) => choice.key));
  const more = new Map<string, AvalonWorkRef>();
  for (const { project } of records)
    if (project !== undefined && !held.has(project.key) && !more.has(project.key))
      more.set(project.key, { key: project.key, title: project.title });
  return more.size === 0
    ? choices
    : [...choices, ...[...more.values()].sort((a, b) => a.title.localeCompare(b.title))];
}

/** Whose move a row is, from the row alone, on a host that doesn't answer `byMove`. */
const moveOfRow = (record: AvalonRecord, names: AvalonWorkNames, ownerLevel: boolean) =>
  names.me === null
    ? null
    : avalonWorkMove(
        {
          state: record.state,
          owner: record.owner,
          waitingOn: record.waitingOn,
          late: record.late,
          confirmed: record.confirmed,
          askedBy: null,
          givenBy: record.givenBy ?? null,
          card: false,
          ...(record.alsoOn === undefined ? {} : { alsoOn: record.alsoOn }),
        },
        { personId: names.me, ownerLevel },
      );

function pushTasks<R extends AvalonRecord>(
  items: Array<AvalonTasksItem<R>>,
  rows: ReadonlyArray<{ readonly record: R; readonly move: AvalonWorkRowMove | null }>,
  inProject: boolean,
  /** Rows already lead this group's card. */
  after = false,
) {
  rows.forEach(({ record, move }, index) =>
    items.push({
      type: "task",
      key: record.key,
      record,
      move,
      inProject,
      first: index === 0 && !after,
      last: index === rows.length - 1,
    }),
  );
}

/**
 * The open deal, prospect and mailbox gap facts that are the reader's to answer: their own, and for
 * the owner and a co-owner also those that fall to the owner. From the pulse's read, as Clients
 * reads them. A fact that clears leaves it, so its row goes with it.
 */
/**
 * What the host saw on deals, entries or mail for this viewer.
 */

/**
 * Of the reader's facts, those a narrowed or searched Tasks still shows: about its client or
 * project, and with every word searched in what it is about. They wait on the reader, so a list of
 * someone else's tasks, closed ones, or one Only show view has none.
 */
function avalonTasksFactsMatching(
  facts: ReadonlyArray<AvalonPulseFact>,
  filter: AvalonWorkFilter,
  me: AvalonWorkNames["me"],
): ReadonlyArray<AvalonPulseFact> {
  if (filter.view !== "open") return [];
  if (filter.owner !== null && !(filter.owner._tag === "person" && filter.owner.personId === me))
    return [];
  const words = filter.text
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  return facts.filter((fact) => {
    if (filter.party !== null && fact.scope.clientKey !== filter.party.key) return false;
    if (filter.project !== null && fact.scope.projectKey !== filter.project.key) return false;
    const about = [
      fact.subject.title,
      fact.subject.key,
      fact.subject.number,
      fact.scope.clientTitle,
      fact.scope.projectTitle,
    ]
      .filter((part) => part !== undefined)
      .join(" ")
      .toLowerCase();
    return words.every((word) => about.includes(word));
  });
}

/** `avalonTasksDealFactsOf` as rows, with the client page's answers; narrowed to `filter` when given. */
export function avalonTasksDealFacts(input: {
  readonly ownerLevel: boolean;
  readonly names: AvalonWorkNames;
  readonly now: Date;
  readonly pulse?: AvalonPulseScreenRead | null | undefined;
  /** A narrowed or searched list's filter (`avalonTasksFactsMatching`). */
  readonly filter?: AvalonWorkFilter;
}): ReadonlyArray<AvalonAttentionRow> {
  const { names, ownerLevel } = input;
  const mine = avalonTasksDealFactsOf(input.pulse, { ownerLevel, me: names.me });
  const facts =
    input.filter === undefined ? mine : avalonTasksFactsMatching(mine, input.filter, names.me);
  const asOf = input.pulse?.asOf;
  if (facts.length === 0 || asOf === undefined) return [];
  return avalonAttention(
    { asOf, total: facts.length, facts },
    {
      scope: { type: "all" },
      names: new Map([...names.agents, ...names.people]),
      now: input.now,
    },
  ).open;
}

/** Mine puts the reader's own work first and what waits on others below it, folded. */
const MINE_PLACES: ReadonlyArray<AvalonWorkMovePlace> = [
  "needsYou",
  "comingUp",
  "noDate",
  "waiting",
];

/**
 * Tasks by whose move, each group in the host's order under its count, then Done and a teammate's
 * note. Mine puts the reader's own work first and folds Waiting on others below until opened (the
 * host moves one that needs the reader again into Needs you); Team adds the rest of the team.
 */
export function avalonTasksByMove<R extends AvalonRecord>(input: {
  readonly records: ReadonlyArray<R>;
  /** The host's `byMove` steps by key; empty from an older host, where the rows are placed here. */
  readonly moves: ReadonlyMap<string, AvalonWorkRowMove>;
  readonly counts: AvalonWorkMoveCounts | null;
  /** The Needs you number the badge shows too (`avalonNeedsYouCount`). */
  readonly needsYou: number | null;
  readonly ownerLevel: boolean;
  readonly clientsOn?: boolean;
  readonly names: AvalonWorkNames;
  /** Deal and prospect facts (`avalonTasksDealFacts`), first under Needs you. */
  readonly facts?: ReadonlyArray<AvalonAttentionRow>;
  /** Tasks were read for this filter; until then no group is drawn, so none says all clear. */
  readonly read: boolean;
  /** Keep the insertion point for a completed row until its Undo goes away. */
  readonly held?: ReadonlyArray<AvalonTaskTicked<R>>;
  /** Mine leaves the rest of the team's tasks to Team. */
  readonly mine?: boolean;
  /** Mine's Waiting on others is unfolded. */
  readonly delegatedOpen?: boolean;
}): ReadonlyArray<AvalonTasksItem<R>> {
  const { records, moves, counts, names, ownerLevel } = input;
  if (!input.read) return [];
  const facts = input.facts ?? [];
  const fromHost = moves.size > 0 || counts !== null;
  const placed = new Map<AvalonWorkMovePlace, Array<{ record: R; move: AvalonWorkRowMove | null }>>(
    AVALON_WORK_MOVE_PLACES.map((place) => [place, []]),
  );
  for (const record of records) {
    const move = moves.get(record.key) ?? null;
    const place = fromHost ? (move?.under ?? move?.group) : moveOfRow(record, names, ownerLevel);
    if (place === undefined || place === null) continue;
    placed.get(place)!.push({ record, move });
  }
  if (!fromHost)
    for (const rows of placed.values())
      rows.sort((a, b) => byOrder(a.record, b.record, names.zone));
  const title = (place: AvalonWorkMovePlace) =>
    place === "noDate"
      ? AVALON_TASKS.noDateGroup
      : place === "comingUp"
        ? AVALON_TASKS.comingUp
        : place === "rest" && !ownerLevel && input.clientsOn !== false
          ? AVALON_TASKS.yourProjects
          : AVALON_TASKS.groups[place];
  const items: Array<AvalonTasksItem<R>> = [];
  const visiblePlaces = input.mine === true ? MINE_PLACES : AVALON_WORK_MOVE_PLACES;
  const folded = (place: AvalonWorkMovePlace) =>
    input.mine === true && place === "waiting" && input.delegatedOpen !== true;
  const allClear =
    facts.length === 0 && (counts?.needsYou ?? 0) === 0 && (input.needsYou ?? 0) === 0;
  const anchors = new Set(input.held?.map((held) => held.after));
  const hasTasks = visiblePlaces.some(
    (place) => !folded(place) && (placed.get(place)!.length > 0 || anchors.has(`group:${place}`)),
  );
  for (const place of visiblePlaces) {
    const rows = placed.get(place)!;
    const count = place === "needsYou" ? input.needsYou : (counts?.[place] ?? null);
    if (input.mine === true && place === "waiting") {
      // Folded or open, the heading stays while anything waits, so the way back is in view.
      if (rows.length === 0 && (count ?? 0) === 0 && !anchors.has(`group:${place}`)) continue;
      items.push({
        type: "heading",
        key: `group:${place}`,
        title: title(place),
        count: fromHost ? count : rows.length,
        aside: null,
        project: null,
        fold: { open: !folded(place) },
      });
      if (!folded(place)) pushTasks(items, rows, false);
      continue;
    }
    // A group counted but not on the pages read yet waits for Show more rather than heading nothing.
    if (
      rows.length === 0 &&
      !anchors.has(`group:${place}`) &&
      (place !== "needsYou" || (allClear && hasTasks))
    )
      continue;
    items.push({
      type: "heading",
      key: `group:${place}`,
      title: title(place),
      count: fromHost || place === "needsYou" ? count : null,
      aside: null,
      project: null,
    });
    if (place === "needsYou") {
      facts.forEach((row, index) =>
        items.push({
          type: "fact",
          key: row.factKey,
          row,
          first: index === 0,
          last: index === facts.length - 1 && rows.length === 0,
        }),
      );
      if (rows.length === 0) {
        if (allClear && !hasTasks) items.push({ type: "clear", key: "clear" });
        continue;
      }
      pushTasks(items, rows, false, facts.length > 0);
      continue;
    }
    pushTasks(items, rows, false);
  }
  if (counts !== null && counts.doneRecently > 0)
    items.push({ type: "done", key: "done", count: counts.doneRecently });
  if (!ownerLevel)
    items.push({
      type: "foot",
      key: "foot",
      text:
        input.clientsOn === false
          ? AVALON_TASKS.teammateFootWithoutClients
          : AVALON_TASKS.teammateFoot,
    });
  return items;
}

/**
 * A narrowed or searched list with the reader's matching decisions above its tasks, under Needs
 * you's heading, so a client with no tasks still shows what waits on the reader there.
 */
export function avalonTasksWithFacts<R extends AvalonRecord>(
  items: ReadonlyArray<AvalonTasksItem<R>>,
  facts: ReadonlyArray<AvalonAttentionRow>,
): ReadonlyArray<AvalonTasksItem<R>> {
  if (facts.length === 0) return items;
  const head: Array<AvalonTasksItem<R>> = [
    {
      type: "heading",
      key: "group:needsYou",
      title: AVALON_TASKS.groups.needsYou,
      count: facts.length,
      aside: null,
      project: null,
    },
    ...facts.map((row, index) => ({
      type: "fact" as const,
      key: row.factKey,
      row,
      first: index === 0,
      last: index === facts.length - 1,
    })),
  ];
  if (items.length === 0) return head;
  return items[0]?.type === "heading"
    ? [...head, ...items]
    : [
        ...head,
        {
          type: "heading",
          key: "tasks",
          title: AVALON_PERSON_TASKS.title,
          count: null,
          aside: null,
          project: null,
        },
        ...items,
      ];
}

type Bucket = {
  readonly key: string;
  readonly title: string;
  readonly rank: number;
  readonly count: number | null;
  readonly aside: string | null;
  readonly project: { readonly key: string; readonly title: string } | null;
};

const DUE_BUCKETS = ["Late", "Due today", "This week", "Later", "No date"] as const;
const STATUS_BUCKETS = ["In progress", "Waiting", "Not started"] as const;

/**
 * Tasks grouped by one of their own fields, each group in the fixed order. Counts are the host's
 * summary where it has one for that group, and absent where it has none.
 */
export function avalonTasksGroupedBy<R extends AvalonRecord>(input: {
  readonly records: ReadonlyArray<R>;
  readonly groupBy: Exclude<AvalonTaskGroupBy, "me">;
  readonly summary: AvalonWorkSummary | null;
  readonly names: AvalonWorkNames;
  readonly now: Date;
  /** Exclude tasks owned by the current reader (used on unnarrowed Team view). */
  readonly excludeMine?: boolean;
}): ReadonlyArray<AvalonTasksItem<R>> {
  const { groupBy, summary, names, now, excludeMine } = input;
  const bucketOf = (record: R): Bucket => {
    switch (groupBy) {
      case "project": {
        const project = record.project;
        if (project === undefined)
          return {
            key: "",
            title: AVALON_TASKS.notInProject,
            rank: 1,
            count: null,
            aside: null,
            project: null,
          };
        return {
          key: project.key,
          title: project.title,
          rank: 0,
          count:
            excludeMine === true
              ? null
              : (summary?.projects?.find((one) => one.project.key === project.key)?.open ?? null),
          aside: record.party?.title ?? AVALON_TASKS.notForClient,
          project: { key: project.key, title: project.title },
        };
      }
      case "person": {
        const key = avalonWorkPrincipalKey(record.owner);
        const mine = record.owner._tag === "person" && record.owner.personId === names.me;
        return {
          key,
          title: avalonWorkName(record.owner, names),
          rank: mine ? 0 : 1,
          count:
            summary?.owners.find((one) => avalonWorkPrincipalKey(one.owner) === key)?.open ?? null,
          aside: null,
          project: null,
        };
      }
      case "due": {
        const days = avalonWorkDueDays(record, names, now);
        const index = days === null ? 4 : record.late ? 0 : days < 1 ? 1 : days < 7 ? 2 : 3;
        return {
          key: DUE_BUCKETS[index]!,
          title: DUE_BUCKETS[index]!,
          rank: index,
          count: excludeMine === true ? null : index === 0 ? (summary?.late ?? null) : null,
          aside: null,
          project: null,
        };
      }
      case "status": {
        const index = record.state === "doing" ? 0 : record.state === "waiting" ? 1 : 2;
        const counted =
          excludeMine === true || summary === null
            ? null
            : index === 0
              ? summary.doing
              : index === 1
                ? summary.waiting
                : Math.max(0, summary.open - summary.doing - summary.waiting);
        return {
          key: STATUS_BUCKETS[index],
          title: STATUS_BUCKETS[index],
          rank: index,
          count: counted,
          aside: null,
          project: null,
        };
      }
    }
  };
  const buckets = new Map<string, { bucket: Bucket; rows: Array<R> }>();
  for (const record of input.records) {
    if (avalonWorkClosed(record.state)) continue;
    if (
      excludeMine === true &&
      names.me !== null &&
      record.owner._tag === "person" &&
      record.owner.personId === names.me
    )
      continue;
    const bucket = bucketOf(record);
    const held = buckets.get(bucket.key);
    if (held === undefined) buckets.set(bucket.key, { bucket, rows: [record] });
    else held.rows.push(record);
  }
  const ordered = [...buckets.values()].sort(
    (a, b) => a.bucket.rank - b.bucket.rank || a.bucket.title.localeCompare(b.bucket.title),
  );
  const items: Array<AvalonTasksItem<R>> = [];
  for (const { bucket, rows } of ordered) {
    items.push({
      type: "heading",
      key: `${groupBy}:${bucket.key}`,
      title: bucket.title,
      count: bucket.count,
      aside: bucket.aside,
      project: bucket.project,
    });
    pushTasks(
      items,
      [...rows].sort((a, b) => byOrder(a, b, names.zone)).map((record) => ({ record, move: null })),
      groupBy === "project" && bucket.project !== null,
    );
  }
  return items;
}

type AvalonTaskItem<R extends AvalonRecord> = Extract<
  AvalonTasksItem<R>,
  { readonly type: "task" }
>;

/** A row ticked done, held where it stood (`avalonTasksWithTicked`). */
export interface AvalonTaskTicked<R extends AvalonRecord> {
  readonly item: AvalonTaskItem<R>;
  /** The line it sat under when ticked; null at the top. */
  readonly after: string | null;
}

/** `key`'s row as it stands in `items`, to hold there once it is ticked; null when not shown. */
function avalonTaskTicked<R extends AvalonRecord>(
  items: ReadonlyArray<AvalonTasksItem<R>>,
  key: string,
): AvalonTaskTicked<R> | null {
  const at = items.findIndex((item) => item.type === "task" && item.key === key);
  const item = items[at];
  if (item === undefined || item.type !== "task") return null;
  return { item, after: at === 0 ? null : (items[at - 1]?.key ?? null) };
}

const inCard = (item: AvalonTasksItem<AvalonRecord> | undefined) =>
  item !== undefined && (item.type === "task" || item.type === "fact");

/**
 * Rows ticked done stay in their place, struck through, while their Undo can still be reached,
 * so a second quick tap lands where the first did. Each goes back under the line it sat under;
 * one whose line has gone leaves. `latest` draws a held row as it is now.
 */
export function avalonTasksWithTicked<R extends AvalonRecord>(
  items: ReadonlyArray<AvalonTasksItem<R>>,
  ticked: ReadonlyArray<AvalonTaskTicked<R>>,
  latest: (record: R) => R,
): ReadonlyArray<AvalonTasksItem<R>> {
  if (ticked.length === 0) return items;
  const keys = new Set(ticked.map((held) => held.item.key));
  const out = [...items];
  for (const held of ticked) {
    if (out.some((item) => item.key === held.item.key)) continue;
    const at = held.after === null ? 0 : out.findIndex((item) => item.key === held.after) + 1;
    if (at > 0 || held.after === null)
      out.splice(at, 0, { ...held.item, record: latest(held.item.record) });
  }
  return out.map((item, index) =>
    item.type === "task" || item.type === "fact"
      ? {
          ...item,
          first: !inCard(out[index - 1]),
          last: !inCard(out[index + 1]),
          ...(item.type === "task" && keys.has(item.key) && avalonWorkClosed(item.record.state)
            ? { ticked: true as const }
            : {}),
        }
      : item,
  );
}

/** The ticked rows still held: while a change to one saves, or the list's notice (its Undo) is up. */
export const avalonTasksTickedShown = <R extends AvalonRecord>(
  ticked: ReadonlyArray<AvalonTaskTicked<R>>,
  changes: Pick<AvalonWorkChangesState, "pending">,
  notice: AvalonWorkNotice | null,
): ReadonlyArray<AvalonTaskTicked<R>> =>
  notice !== null || ticked.some((held) => changes.pending[held.item.key] !== undefined)
    ? ticked
    : [];

/**
 * A row's tick: marking done holds the row where it stands (`held`, the rows still shown); a
 * tick back on the row whose Undo is up takes that Undo, so its waiting-on comes back too.
 */
export function avalonTasksTick<R extends AvalonRecord>(input: {
  readonly held: ReadonlyArray<AvalonTaskTicked<R>>;
  readonly items: ReadonlyArray<AvalonTasksItem<R>>;
  readonly key: string;
  readonly action: AvalonWorkAction;
  readonly notice: AvalonWorkNotice | null;
}): { readonly ticked: ReadonlyArray<AvalonTaskTicked<R>>; readonly undo: boolean } {
  const { held, key, action, notice } = input;
  if (action.type !== "state") return { ticked: held, undo: false };
  if (action.state !== "done")
    return {
      ticked: held,
      undo: !avalonWorkClosed(action.state) && notice?.key === key && notice.undo !== null,
    };
  const row = avalonTaskTicked(input.items, key);
  return {
    ticked: row === null ? held : [...held.filter((one) => one.item.key !== key), row],
    undo: false,
  };
}

/** A task row's long press: a change sent from the list, or Give to's own screen. */
export interface AvalonTaskRowMenuEntry {
  readonly id: string;
  readonly title: string;
  readonly image?: string;
  readonly pick?: AvalonWorkAction | "give";
  readonly subactions?: ReadonlyArray<AvalonTaskRowMenuEntry>;
}

/**
 * What a task row's long press offers, each only where the host says this reader may (`can`):
 * a due day, Give to, and the urgent mark. A closed task, or one from a host that doesn't say,
 * offers nothing; its own page still has every control.
 */
export function avalonTaskRowMenu(input: {
  readonly record: AvalonRecord;
  readonly now: Date;
  readonly zone: string | null;
  /** `avalon.work.update` for this session; defaults to true. */
  readonly edit?: boolean;
  /** `avalon.work.assign` for this session. */
  readonly give: boolean;
  /** Precomputed quick due choices for this render, avoiding recomputation per row. */
  readonly dueChoices?: ReadonlyArray<{ readonly day: string; readonly label: string }>;
}): ReadonlyArray<AvalonTaskRowMenuEntry> {
  const { record } = input;
  const can = record.can;
  if (can === undefined || avalonWorkClosed(record.state)) return [];
  const canEdit = (input.edit ?? true) && can.edit;
  const urgent = record.urgent === true;
  const dueChoices = canEdit
    ? (input.dueChoices ?? avalonWorkDueChoices(input.now, input.zone))
    : [];
  return [
    ...(canEdit
      ? [
          {
            id: "due",
            title: AVALON_TASK_RECORD.due,
            image: "clock",
            subactions: [
              ...dueChoices.map((choice) => ({
                id: `due:${choice.day}`,
                title: choice.label,
                pick: { type: "due" as const, day: choice.day },
              })),
              ...(record.dueAt === null
                ? []
                : [
                    {
                      id: "due:none",
                      title: AVALON_WORK_COPY.noDate,
                      pick: { type: "due" as const, day: null },
                    },
                  ]),
            ],
          },
        ]
      : []),
    ...(can.give && input.give
      ? [
          {
            id: "give",
            title: AVALON_TASKS.giveTo,
            image: "person.crop.circle",
            pick: "give" as const,
          },
        ]
      : []),
    ...(canEdit
      ? [
          {
            id: "urgent",
            title: urgent ? AVALON_WORK_URGENT.unmark : AVALON_WORK_URGENT.mark,
            image: "flag",
            pick: { type: "urgent" as const, urgent: !urgent },
          },
        ]
      : []),
  ];
}

/** The pick behind a menu id, at any depth. */
export const avalonTaskRowMenuPick = (
  entries: ReadonlyArray<AvalonTaskRowMenuEntry>,
  id: string,
): AvalonWorkAction | "give" | null => {
  for (const entry of entries) {
    if (entry.id === id) return entry.pick ?? null;
    const inner = avalonTaskRowMenuPick(entry.subactions ?? [], id);
    if (inner !== null) return inner;
  }
  return null;
};
