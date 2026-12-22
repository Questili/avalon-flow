// oxlint-disable effecttsgo/global-date -- Pure view helpers format host ISO times for React render, outside an Effect runtime.
import {
  KIN_BILL_BATCH_CARD,
  KIN_DOC_CARD,
  KIN_HOST_TROUBLE_CARD,
  KIN_MAIL_RULE_CARD_TYPE,
  KinMailRuleCardState,
  KIN_MEMORY_CHANGES_CARD,
  KIN_MONEY_IN_CHECK_CARD,
  KIN_STATEMENT_PASSWORD_CARD,
  KIN_SECRET_REQUEST_CARD,
  KinSecretRequestCardState,
  KIN_STATEMENT_REVIEW_CARD,
  KinOwnerCheckCard,
  KinReminderCard,
  KinRoutineCard,
  KinScheduledTaskCard,
  KinTaskCardState,
  kinTaskCardActive,
  KinUiRef,
  KinVisualCardState,
  type EnvironmentId,
  type KinMessage,
  type KinOrgId,
  type KinPersonId,
  type KinRoutineSection,
  type KinStatementReviewCard,
  type KinWidget,
  kinWhenFormat,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { mSource, msg, part, plural, type M } from "gt-i18n";

import { kinHeldLine } from "./kinAgentRetire.ts";
import { kinBillBatchCardView, type KinBillBatchCardView } from "./kinBills.ts";
import { kinChartCardView, type KinChartView } from "./kinChart.ts";
import { kinDocCardView, type KinDocCardView } from "./kinDocs.ts";
import {
  KIN_HOST_COPY,
  kinHostTroubleCardView,
  type KinHostTroubleCardView,
} from "./kinHostCare.ts";
import { kinLinkLabel, kinSafeWebUrl } from "./kinLinks.ts";
import { kinMailRuleCardView } from "./kinMailRules.ts";
import { kinMoneyInCheckView, type KinMoneyInCheckView } from "./kinMoneyInCheck.ts";
import { kinSentences } from "./kinScreenState.ts";
import { scheduledText } from "./scheduledText.ts";
import { kinZoneLabel } from "./kinTimeZone.ts";
import {
  kinChoiceCardView,
  type KinChoiceCardView,
  type KinReviewStatusTone,
} from "./kinChoicePresentation.ts";
import {
  KIN_COUNTRY_ASK,
  kinCountryCardView,
  type KinCountryCardView,
} from "./kinCompanyProfile.ts";
import {
  formatKinDeferralTime,
  KIN_DEFERRAL_ACTIONS,
  kinAskedByLine,
  kinDeferralCardView,
  kinDeferralIsBookkeeping,
  kinSnoozeTomorrowAction,
  kinTitleAfterKind,
  type KinDeferralCardView,
} from "./kinDeferralPresentation.ts";
import {
  kinStatementPasswordView,
  kinStatementReviewView,
  type KinStatementPasswordView,
  type KinStatementReviewView,
} from "./kinStatementPresentation.ts";
import {
  kinMemoryChangesView,
  type KinMemoryChangesCardView,
} from "./kinMemoryChangesPresentation.ts";

export const KIN_MISSING_CARD_TEXT = "This card hasn't loaded yet.";
/** A card this build can't read: newer than the app, so never drawn empty. */
export const KIN_UPDATE_CARD_TEXT = msg("Update Avalon Flow to see this card.");

type TaskStatus = KinTaskCardState["status"];

export type KinTaskTone = "active" | "attention" | "done" | "muted";

/** One line of words under a task's title: `note` is the provider's own, smaller than `detail`. */
export interface KinTaskLine {
  readonly role: "detail" | "note";
  readonly text: string;
}

export interface KinTaskCardView {
  readonly orgId: KinOrgId;
  readonly workKey: string | null;
  readonly workRecordId: string | null;
  readonly progress: string | null;
  readonly controlId: KinWidget["widgetId"] | null;
  readonly title: string;
  readonly status: TaskStatus;
  readonly statusLabel: string;
  readonly tone: KinTaskTone;
  /** True only while the task runs; drives the static working bar. */
  readonly working: boolean;
  /** The words every task card and row shows under its title, in order. */
  readonly lines: ReadonlyArray<KinTaskLine>;
  readonly model: string | null;
  /** Null when there is no thread, or this phone doesn't know its environment. */
  readonly open: { readonly environmentId: string; readonly threadId: string } | null;
  readonly unknownEnvironment: boolean;
  readonly pullRequests: ReadonlyArray<{ readonly url: string; readonly label: string }>;
  readonly accessibilityLabel: string;
}

export type KinCardView =
  | { readonly kind: "task"; readonly task: KinTaskCardView }
  | { readonly kind: "deferral"; readonly deferral: KinDeferralCardView }
  | { readonly kind: "choice"; readonly choice: KinChoiceCardView }
  | { readonly kind: "country"; readonly country: KinCountryCardView }
  | { readonly kind: "chart"; readonly chart: KinChartView }
  | { readonly kind: "ui"; readonly ref: KinUiRef; readonly widget: KinWidget }
  | { readonly kind: "visual"; readonly orgId: KinOrgId; readonly visual: KinVisualCardState }
  | { readonly kind: "digest"; readonly digest: KinDigestCardView }
  | { readonly kind: "memory_changes"; readonly changes: KinMemoryChangesCardView }
  | { readonly kind: "doc"; readonly doc: KinDocCardView }
  | { readonly kind: "statement_review"; readonly review: KinStatementReviewView }
  | { readonly kind: "statement_password"; readonly password: KinStatementPasswordView }
  /** T3's own secret request, drawn by T3's card: what it asks and where it stands, no value. */
  | { readonly kind: "secret_request"; readonly item: KinSecretRequestCardState }
  | { readonly kind: "bill_batch"; readonly bills: KinBillBatchCardView }
  | { readonly kind: "money_in_check"; readonly check: KinMoneyInCheckView }
  /** Drawn with the reader's clock (`kinHostTroubleCardView`), so it carries the widget. */
  | { readonly kind: "host_trouble"; readonly widget: KinWidget }
  /** Drawn with the reader's clock and level (`kinMailRuleCardView`), so it carries the widget. */
  | { readonly kind: "mail_rule"; readonly widget: KinWidget }
  | { readonly kind: "owner_check"; readonly ownerCheck: KinOwnerCheckCardView }
  | { readonly kind: "missing" }
  /** A card this build can't draw: its own plain words, or nothing when it has none. */
  | { readonly kind: "unknown"; readonly text: string };

const STATUS: Record<TaskStatus, { readonly label: string; readonly tone: KinTaskTone }> = {
  working: { label: "Working", tone: "active" },
  waiting: { label: "Waiting", tone: "muted" },
  needs_decision: { label: "Needs your decision", tone: "attention" },
  blocked: { label: "Blocked", tone: "attention" },
  done: { label: "Done", tone: "done" },
  failed: { label: "Failed", tone: "attention" },
  cancelled: { label: "Cancelled", tone: "muted" },
};

const decodeTaskState = Schema.decodeUnknownOption(KinTaskCardState);
const decodeRoutine = Schema.decodeUnknownOption(KinRoutineCard);
const decodeUi = Schema.decodeUnknownOption(KinUiRef);
const decodeVisual = Schema.decodeUnknownOption(KinVisualCardState);
const decodeSecretRequest = Schema.decodeUnknownOption(KinSecretRequestCardState);
const decodeReminder = Schema.decodeUnknownOption(KinReminderCard);
const decodeScheduledTask = Schema.decodeUnknownOption(KinScheduledTaskCard);
const decodeOwnerCheck = Schema.decodeUnknownOption(KinOwnerCheckCard);

export interface KinOwnerCheckItemView {
  readonly itemId: string;
  readonly title: string;
  readonly reason: string;
  readonly handled: "keep" | "update" | "drop" | null;
}

export interface KinOwnerCheckCardView {
  readonly widgetId: KinWidget["widgetId"];
  readonly revision: number;
  readonly closed: boolean;
  readonly canAct: boolean;
  readonly items: ReadonlyArray<KinOwnerCheckItemView>;
}

const OWNER_CHECK_REASONS = {
  past_review: msg("Past review date"),
  misleading: msg("Needs a check"),
  old_low_trust: msg("Older note"),
  no_evidence: msg("No supporting link"),
} as const;

export const KIN_OWNER_CHECK_COPY = {
  title: msg("Memory to review"),
  reviewed: msg("Memory reviewed"),
} as const;

/** Memory items queued for the owner to keep, update, or drop. */
function kinOwnerCheckCardView(
  widget: KinWidget,
  ownerLevel?: boolean,
  resolve: M = mSource,
): KinOwnerCheckCardView | null {
  const decoded = decodeOwnerCheck(widget.state);
  if (Option.isNone(decoded)) return null;
  const closed =
    widget.closedAt !== null || decoded.value.items.every((item) => item.handled !== undefined);
  return {
    widgetId: widget.widgetId,
    revision: widget.revision,
    closed,
    canAct: !closed && ownerLevel !== false,
    items: decoded.value.items.map((item) => ({
      itemId: item.itemId,
      title: clamp(item.title, 200) || resolve(msg("Memory note")),
      reason: resolve(OWNER_CHECK_REASONS[item.reason]),
      handled: item.handled ?? null,
    })),
  };
}

// Agents write widget state, so every string is clamped and shown as plain text.
const clamp = (text: string, max: number) => {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
};

const OPENS_THREAD = "Opens the thread";

/** A failed task's line, by the cause the server told; `stopped` leads anything else. */
const KIN_TASK_FAILURE_COPY = {
  model_not_offered:
    "This server's AI provider doesn't offer the model this task asked for. Ask the agent to start it again on its own model.",
  signed_out:
    "This server's AI provider is signed out. Sign it in again in Settings, then ask the agent to start the task again.",
  unreachable:
    "This server couldn't reach its AI provider. Ask the agent to start the task again in a few minutes.",
  usage_limit:
    "The AI provider's usage limit is reached. Ask the agent to start the task again once it resets.",
  stopped: "The helper stopped with an error.",
} as const;

/** A model id as Settings names it (`kinListedModelName`); null shows no model at all. */
export type KinModelName = (model: string) => string | null;

/** The task card in an app with no coding threads: nothing to open, and nothing said of one. */
export function kinTaskCardWithoutThread(task: KinTaskCardView): KinTaskCardView {
  return {
    ...task,
    open: null,
    unknownEnvironment: false,
    accessibilityLabel: task.accessibilityLabel.replace(` ${OPENS_THREAD}.`, ""),
  };
}

function kinTaskCardView(
  widget: KinWidget,
  state: KinTaskCardState,
  /** The environment hosting this chat. A local card must name it; only remote cards go elsewhere. */
  hostEnvironmentId: EnvironmentId,
  isKnownEnvironment: (environmentId: EnvironmentId) => boolean,
  modelName: KinModelName,
): KinTaskCardView {
  const { label, tone } = STATUS[state.status];
  const title = clamp(state.title, 200);
  const named = state.model === null ? null : modelName(state.model);
  const model = named === null ? null : clamp(named, 60) || null;
  const raw = state.lastError === null ? null : clamp(state.lastError, 280) || null;
  const cause = state.status === "failed" ? (state.failure ?? null) : null;
  const detail = state.status !== "failed" ? raw : KIN_TASK_FAILURE_COPY[cause ?? "stopped"];
  const detailNote = state.status === "failed" && cause === null ? raw : null;
  const environmentId = state.remoteEnvironmentId ?? state.environmentId;
  const known =
    (state.remoteEnvironmentId !== null || state.environmentId === hostEnvironmentId) &&
    isKnownEnvironment(environmentId);
  const open =
    state.threadId !== null && known ? { environmentId, threadId: state.threadId } : null;
  const pullRequests = state.pullRequests.flatMap((pr) => {
    const url = kinSafeWebUrl(pr.url);
    // Any host other than GitHub is named, so a look-alike link can't pass as a GitHub PR.
    return url === null
      ? []
      : [{ url: url.toString(), label: kinLinkLabel(`PR ${pr.number}`, url) }];
  });
  const active = widget.closedAt === null && kinTaskCardActive(state.status);
  const progress = active ? (state.progress ?? null) : null;
  const parts = [
    `Task: ${title}`,
    state.workKey ?? null,
    label,
    progress,
    detail,
    detailNote,
    model,
    ...pullRequests.map((pr) => pr.label),
    open === null ? null : OPENS_THREAD,
  ];
  return {
    orgId: widget.orgId,
    workKey: state.workKey ?? null,
    workRecordId: state.workRecordId ?? null,
    progress,
    controlId:
      active && open !== null && state.remoteEnvironmentId === null ? widget.widgetId : null,
    title,
    status: state.status,
    statusLabel: label,
    tone,
    working: state.status === "working",
    lines: [
      ...(detail === null ? [] : [{ role: "detail" as const, text: detail }]),
      ...(detailNote === null ? [] : [{ role: "note" as const, text: detailNote }]),
    ],
    model,
    open,
    unknownEnvironment: state.threadId !== null && !known,
    pullRequests,
    accessibilityLabel: kinSentences(parts),
  };
}

export interface KinDigestRow {
  readonly key: string;
  /** The section this row starts, such as "Overdue"; null while the section continues. */
  readonly heading: string | null;
  readonly text: string;
  readonly note: string | null;
  readonly link: {
    readonly url: string;
    /** The row's text plus the real host, for the card's accessibility action. */
    readonly label: string;
    readonly chipLabel: string;
  } | null;
}

/** A server-drawn list card (morning brief, evening summary), as plain text. */
export interface KinDigestCardView {
  readonly eyebrow: string;
  readonly title: string;
  readonly rows: ReadonlyArray<KinDigestRow>;
  readonly more: string | null;
  readonly accessibilityLabel: string;
}

const ROUTINE_SECTIONS: Record<KinRoutineSection, string> = {
  due_today: "Due today",
  due_this_week: "Due this week",
  overdue: "Overdue",
  waiting: "Waiting",
  review_requested: "Review requested",
  ci_red: "CI failing",
  objective_at_risk: "Objective at risk",
  worker: "Stuck tasks",
  past_review: "Overdue for a check",
  done: "Done",
  slipped: "Slipped",
  promised: "Promised",
  due_tomorrow: "Due tomorrow",
};

// `day` is the owner's local date; built from its parts so no timezone shifts it.
const dayFormat = kinWhenFormat("longDay");
const formatDay = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);
  return dayFormat.format(new Date(year!, month! - 1, date));
};

function digestView(card: Omit<KinDigestCardView, "accessibilityLabel">): KinDigestCardView {
  const parts = [
    card.eyebrow,
    card.title,
    ...card.rows.flatMap((row) => [row.heading, row.text, row.note]),
    card.more,
  ];
  return { ...card, accessibilityLabel: kinSentences(parts) };
}

// Hosts write some notes with a raw timestamp ("review by 2026-11-09T16:09:12.531Z").
const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})/g;
const readableTimes = (text: string) =>
  text.replace(ISO_TIME, (iso) => {
    const ms = Date.parse(iso);
    return Number.isNaN(ms) ? iso : formatKinDeferralTime(ms);
  });

function kinRoutineView(card: KinRoutineCard): KinDigestCardView {
  return digestView({
    eyebrow: card.routine === "morning_brief" ? "Morning brief" : "Evening summary",
    title: formatDay(card.day),
    rows: card.rows.map((row, index) => {
      const text = clamp(row.title, 280);
      const url = row.link === undefined ? null : kinSafeWebUrl(row.link);
      return {
        // Rows are fixed per revision, so their position identifies them.
        key: `${row.section}:${index}`,
        heading:
          index > 0 && card.rows[index - 1]!.section === row.section
            ? null
            : ROUTINE_SECTIONS[row.section],
        text,
        note: row.note === undefined ? null : clamp(readableTimes(row.note), 280) || null,
        link:
          url === null
            ? null
            : {
                url: url.href,
                label: kinLinkLabel(text || "Link", url),
                chipLabel: kinLinkLabel("Open", url),
              },
      };
    }),
    more: null,
  });
}

const actions = KIN_DEFERRAL_ACTIONS;

/** A reminder the lead wrote (or Kin, as a fallback), drawn like a deferral with its own taps. */
export function kinReminderCardView(
  widget: KinWidget,
  timeZone?: string,
  /** False for a teammate: only taps the host takes from them are offered. Unknown offers all. */
  ownerLevel?: boolean,
  viewer: KinPersonId | null = null,
): KinDeferralCardView | null {
  const decoded = decodeReminder(widget.state);
  if (Option.isNone(decoded)) return null;
  const card = decoded.value;
  const title = kinTitleAfterKind(clamp(card.title, 200), "Reminder") || "This reminder";
  const open = widget.closedAt === null && card.status !== "done";
  const lines: Array<string> =
    widget.closedAt !== null
      ? ["Closed."]
      : card.status === "done"
        ? ["Done."]
        : card.status === "snoozed" && card.snoozedUntil !== undefined
          ? [`Snoozed until ${formatKinDeferralTime(Date.parse(card.snoozedUntil), timeZone)}.`]
          : [`Due ${formatKinDeferralTime(Date.parse(card.dueAt), timeZone)}.`];
  const asked = kinAskedByLine(card.askedBy, viewer);
  if (asked !== null) lines.push(asked);
  return {
    widgetId: widget.widgetId,
    revision: widget.revision,
    itemId: card.itemId,
    phase: open ? "reminder" : "closed",
    eyebrow: "Reminder",
    title,
    agent: null,
    lines,
    countdown: null,
    actions: open ? reminderActions(card, ownerLevel, viewer) : [],
    accessibilityLabel: kinSentences([`Reminder: ${title}`, ...lines]),
  };
}

/**
 * A teammate taps a reminder only in their own chat with an agent (`theirs` is set there), and
 * moves it only when they set it themselves: their turn may replace nothing else.
 */
function reminderActions(
  card: KinReminderCard,
  ownerLevel: boolean | undefined,
  viewer: KinPersonId | null,
) {
  const finish = [actions.done, actions.snooze_10m, actions.snooze_1h, kinSnoozeTomorrowAction()];
  if (card.askedBy !== undefined) {
    const canAct = ownerLevel !== false || viewer === null || card.askedBy.personId === viewer;
    return canAct ? finish : [];
  }
  if (ownerLevel !== false || card.theirs === true) return [...finish, actions.change];
  return card.theirs === false ? finish : [];
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

// Asia/Kolkata and Asia/Calcutta are one zone; the same offset now and in six months is too.
const sameZone = (a: string, b: string) => {
  if (a === b) return true;
  try {
    const offsets = (zone: string) =>
      [0, 182].map(
        (days) =>
          new Intl.DateTimeFormat("en-GB", { timeZone: zone, timeZoneName: "longOffset" })
            .formatToParts(Date.UTC(2026, 0, 1) + days * 86_400_000)
            .find((part) => part.type === "timeZoneName")?.value,
      );
    return offsets(a).join() === offsets(b).join();
  } catch {
    return false;
  }
};

/** "Weekdays at 8:00", read in the owner's zone, which is named when this device is elsewhere. */
function scheduleLine(
  every: KinScheduledTaskCard["every"],
  ownerZone: string,
  timeZone?: string,
  around = false,
) {
  const days = [...new Set(every.days)].sort((a, b) => a - b);
  const key = days.join("");
  const when =
    key === "0123456"
      ? "Every day"
      : key === "12345"
        ? "Weekdays"
        : key === "06"
          ? "Weekends"
          : days.map((day) => WEEKDAYS[day]).join(", ");
  const [hour, minute] = every.at.split(":");
  const deviceZone = timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zone = sameZone(deviceZone, ownerZone) ? "" : ` (${kinZoneLabel(ownerZone)})`;
  return `${when} ${around ? "around" : "at"} ${Number(hour)}:${minute}${zone}.`;
}

function lastRunLine(
  run: NonNullable<KinScheduledTaskCard["lastRun"]>,
  timeZone: string | undefined,
  resolve: M,
) {
  const at = formatKinDeferralTime(Date.parse(run.at), timeZone);
  const note = run.note === undefined ? "" : clamp(run.note, 280);
  switch (run.status) {
    case "running":
      // Held by a trouble on Kin's computer: the note is why, as the trouble's own card says it.
      return note === "" ? "Running now." : `Waiting to run: ${note.replace(/\.$/, "")}.`;
    case "posted":
      return note === "" ? `Last run ${at}.` : `Last run ${at}: ${note}`;
    case "failed":
      return `The run at ${at} didn't finish.`;
    case "skipped":
      if (note === scheduledText.nothingNew || note === "nothing to report.")
        return resolve(msg`Nothing new to report at ${{ at }}.`);
      return note === "" ? `Skipped ${at}.` : `Skipped ${at}: ${note}`;
  }
}

/** A scheduled task's standing card: when it runs, how the last run went, and its controls. */
export function kinScheduledTaskCardView(
  widget: KinWidget,
  timeZone?: string,
  resolve: M = mSource,
  ownerLevel?: boolean,
  viewer: KinPersonId | null = null,
): KinDeferralCardView | null {
  const decoded = decodeScheduledTask(widget.state);
  if (Option.isNone(decoded)) return null;
  const card = decoded.value;
  const title = clamp(card.title, 200) || "This scheduled task";
  const open = widget.closedAt === null && card.status !== "deleted";
  // A loose one fires somewhere in a window: its stored next run is only the window's start.
  const nextMs =
    card.nextRunAt === null || card.around === true ? null : Date.parse(card.nextRunAt);
  const lines = !open
    ? ["Deleted."]
    : [
        scheduleLine(card.every, card.timeZone, timeZone, card.around),
        ...(card.status === "paused" ? [card.pauseNote ?? "Paused."] : []),
        ...(card.status === "active" && nextMs !== null
          ? [`Next run ${formatKinDeferralTime(nextMs, timeZone)}.`]
          : []),
        ...(card.lastRun === null ? [] : [lastRunLine(card.lastRun, timeZone, resolve)]),
        ...((card.overlapSkipped ?? 0) > 1
          ? [`Skipped ${card.overlapSkipped} runs in a row.`]
          : []),
        ...[kinAskedByLine(card.askedBy, viewer)].filter((line) => line !== null),
      ];
  const running = card.lastRun?.status === "running";
  const canAct =
    open && (ownerLevel !== false || (viewer !== null && card.askedBy?.personId === viewer));
  return {
    widgetId: widget.widgetId,
    revision: widget.revision,
    itemId: card.itemId,
    phase: open ? "scheduled" : "closed",
    eyebrow: "Scheduled task",
    title,
    agent: null,
    lines,
    countdown:
      open && card.status === "active" && nextMs !== null ? { to: nextMs, kind: "run" } : null,
    actions: canAct
      ? [
          ...(running ? [] : [actions.run_now]),
          card.status === "paused" ? actions.resume : actions.pause,
          actions.edit,
          actions.delete,
        ]
      : [],
    accessibilityLabel: kinSentences([`Scheduled task: ${title}`, ...lines]),
  };
}

const BOOKKEEPING_TEXT = /^(?:(?:Remembered|Forgot|Updated|Replaced|Memory): |Deferred to )/;

/**
 * Kin's own notes from older hosts: a memory change, or a reminder it set. Bookkeeping is silent,
 * so no feed draws these rows. Never a failure notice, nor a card the owner acts on or reads.
 */
export function kinIsBookkeeping(
  message: Pick<KinMessage, "author" | "status" | "widgetId" | "body">,
  widget: KinWidget | undefined,
): boolean {
  if (message.author._tag !== "system" || message.status === "deleted") return false;
  if (message.widgetId === null) return BOOKKEEPING_TEXT.test(message.body);
  if (widget === undefined || widget.widgetClass !== "native") return false;
  if (widget.type === "deferral") return kinDeferralIsBookkeeping(widget);
  return widget.type === KIN_MEMORY_CHANGES_CARD && kinMemoryChangesView(widget) !== null;
}

/** The messages a feed draws: everything but Kin's bookkeeping. */
export const kinFeedMessages = (
  messages: ReadonlyArray<KinMessage>,
  widgets: ReadonlyMap<string, KinWidget>,
): ReadonlyArray<KinMessage> =>
  messages.filter(
    (message) =>
      !kinIsBookkeeping(
        message,
        message.widgetId === null ? undefined : widgets.get(message.widgetId),
      ),
  );

const PLAIN_FIELDS = ["title", "text", "summary", "body"] as const;

/**
 * A card this build can't read says what it would have: the first plain words its state carries.
 * With none (a send card from a newer host has none), it says to update, never drawing empty.
 */
function unknown(widget: KinWidget, resolve: M): KinCardView {
  const state: unknown = widget.state;
  if (typeof state !== "object" || state === null)
    return { kind: "unknown", text: resolve(KIN_UPDATE_CARD_TEXT) };
  const fields = widget.type === "ui" ? ["fallback", ...PLAIN_FIELDS] : PLAIN_FIELDS;
  for (const field of fields) {
    const value: unknown = Reflect.get(state, field);
    const text = typeof value === "string" ? clamp(value, 280) : "";
    if (text !== "") return { kind: "unknown", text };
  }
  return { kind: "unknown", text: resolve(KIN_UPDATE_CARD_TEXT) };
}

/**
 * Whether a message's card draws anything. A card this build can't read draws when the message
 * has no text of its own to stand for it, so it is never an empty bubble.
 */
export function kinCardDraws(
  widget: KinWidget | undefined,
  hostEnvironmentId: EnvironmentId,
  hasBody: boolean,
): boolean {
  const view = kinCardView(widget, hostEnvironmentId, () => true);
  return view.kind !== "unknown" || !hasBody;
}

/** What a message's card draws. Anything this build can't read falls back to plain text. */
export function kinCardView(
  widget: KinWidget | undefined,
  hostEnvironmentId: EnvironmentId,
  isKnownEnvironment: (environmentId: EnvironmentId) => boolean,
  /** The card's agent by name when it is retired: its reminders and schedules are on hold. */
  heldFor: string | null = null,
  /** Whether the viewer is owner-level; unknown offers every tap. */
  ownerLevel?: boolean,
  modelName: KinModelName = () => null,
  /** The signed-in person, so a card they asked for doesn't tell them so. */
  viewer: KinPersonId | null = null,
  resolve: M = mSource,
): KinCardView {
  const view = kinLiveCardView(
    widget,
    hostEnvironmentId,
    isKnownEnvironment,
    ownerLevel,
    modelName,
    viewer,
    resolve,
  );
  if (heldFor === null || view.kind !== "deferral" || !HELD_TYPES.has(widget?.type ?? ""))
    return view;
  const { deferral } = view;
  if (deferral.phase === "closed" || deferral.actions.length === 0) return view;
  // Nothing fires while its agent is retired, so no countdown and nothing to tap.
  const lines = [
    ...deferral.lines.filter((line) => !/^(Next run|Paused)\b/.test(line)),
    kinHeldLine(heldFor),
  ];
  return {
    kind: "deferral",
    deferral: {
      ...deferral,
      lines,
      countdown: null,
      actions: [],
      accessibilityLabel: kinSentences([`${deferral.eyebrow}: ${deferral.title}`, ...lines]),
    },
  };
}

const HELD_TYPES: ReadonlySet<string> = new Set(["deferral", "reminder", "scheduled_task"]);

function kinLiveCardView(
  widget: KinWidget | undefined,
  hostEnvironmentId: EnvironmentId,
  isKnownEnvironment: (environmentId: EnvironmentId) => boolean,
  ownerLevel: boolean | undefined,
  modelName: KinModelName,
  viewer: KinPersonId | null,
  resolve: M,
): KinCardView {
  if (widget === undefined) return { kind: "missing" };
  if (widget.widgetClass !== "native") return unknown(widget, resolve);
  switch (widget.type) {
    case "task": {
      const state = decodeTaskState(widget.state);
      return Option.isSome(state)
        ? {
            kind: "task",
            task: kinTaskCardView(
              widget,
              state.value,
              hostEnvironmentId,
              isKnownEnvironment,
              modelName,
            ),
          }
        : unknown(widget, resolve);
    }
    case "deferral": {
      const deferral = kinDeferralCardView(widget, undefined, ownerLevel, viewer);
      return deferral === null ? unknown(widget, resolve) : { kind: "deferral", deferral };
    }
    case "reminder": {
      const deferral = kinReminderCardView(widget, undefined, ownerLevel, viewer);
      return deferral === null ? unknown(widget, resolve) : { kind: "deferral", deferral };
    }
    case "scheduled_task": {
      const deferral = kinScheduledTaskCardView(widget, undefined, resolve, ownerLevel, viewer);
      return deferral === null ? unknown(widget, resolve) : { kind: "deferral", deferral };
    }
    case "choice": {
      const choice = kinChoiceCardView(widget, undefined, resolve);
      return choice === null ? unknown(widget, resolve) : { kind: "choice", choice };
    }
    case "country": {
      const country = kinCountryCardView(widget);
      return country === null ? unknown(widget, resolve) : { kind: "country", country };
    }
    case "chart": {
      const chart = kinChartCardView(widget);
      return chart === null ? unknown(widget, resolve) : { kind: "chart", chart };
    }
    case "ui": {
      const ref = decodeUi(widget.state);
      return Option.isSome(ref) ? { kind: "ui", ref: ref.value, widget } : unknown(widget, resolve);
    }
    case "visual": {
      const visual = decodeVisual(widget.state);
      return Option.isSome(visual)
        ? { kind: "visual", orgId: widget.orgId, visual: visual.value }
        : unknown(widget, resolve);
    }
    case "routine": {
      const card = decodeRoutine(widget.state);
      return Option.isSome(card)
        ? { kind: "digest", digest: kinRoutineView(card.value) }
        : unknown(widget, resolve);
    }
    case KIN_DOC_CARD: {
      const doc = kinDocCardView(widget);
      return doc === null ? unknown(widget, resolve) : { kind: "doc", doc };
    }
    case KIN_STATEMENT_REVIEW_CARD: {
      const review = kinStatementReviewView(widget);
      return review === null ? unknown(widget, resolve) : { kind: "statement_review", review };
    }
    case KIN_STATEMENT_PASSWORD_CARD: {
      const password = kinStatementPasswordView(widget);
      return password === null
        ? unknown(widget, resolve)
        : { kind: "statement_password", password };
    }
    case KIN_SECRET_REQUEST_CARD: {
      const item = decodeSecretRequest(widget.state);
      return Option.isSome(item)
        ? { kind: "secret_request", item: item.value }
        : unknown(widget, resolve);
    }
    case KIN_BILL_BATCH_CARD: {
      const bills = kinBillBatchCardView(widget);
      return bills === null ? unknown(widget, resolve) : { kind: "bill_batch", bills };
    }
    case KIN_MONEY_IN_CHECK_CARD: {
      const check = kinMoneyInCheckView(widget);
      return check === null ? unknown(widget, resolve) : { kind: "money_in_check", check };
    }
    case KIN_MEMORY_CHANGES_CARD: {
      const changes = kinMemoryChangesView(widget);
      return changes === null ? unknown(widget, resolve) : { kind: "memory_changes", changes };
    }
    case KIN_HOST_TROUBLE_CARD:
      return kinHostTroubleCardView(widget, String) === null
        ? unknown(widget, resolve)
        : { kind: "host_trouble", widget };
    case KIN_MAIL_RULE_CARD_TYPE:
      return kinMailRuleCardView(widget, { nowMs: 0 }) === null
        ? unknown(widget, resolve)
        : { kind: "mail_rule", widget };
    case "owner_check": {
      const ownerCheck = kinOwnerCheckCardView(widget, ownerLevel, resolve);
      return ownerCheck === null ? unknown(widget, resolve) : { kind: "owner_check", ownerCheck };
    }
    default:
      return unknown(widget, resolve);
  }
}

/** Words on chat cards: pictures, decisions and visuals. */
export const KIN_CARD_COPY = {
  choicePicture: "The picture this question is about",
  asksToLoadFrom: "This visual asks to load from",
  allowHostTitle: "Allow this host for every visual?",
  allowHostDetail:
    "The visual asked for this itself; nobody checked the host. Once allowed, every visual in this workspace can load from it and send it anything a visual shows. Allow only a host you trust. You can remove it later under Team.",
  saveFileFailed: "Couldn't save this file",
  svgUnsafe: (error: string) => `Avalon Flow couldn't save this SVG safely: ${error}.`,
  visualFailed: "Couldn't load this visual.",
  visualGone: "This visual is no longer available.",
  visualAllowAll: "Allow for every visual",
  pictureFailed: "The picture couldn't load. Open the chat to see the file.",
} as const;

// Settled cards: one receipt line each, in one grammar on web and the phone.

/** How a settled card reads: done, turned down, failed, or quietly gone (replaced, lapsed). */
export type KinCardReceiptTone = "done" | "declined" | "failed" | "muted";

/** A settled card folded to one line: what became of it, and what it was. */
export interface KinCardReceipt {
  readonly tone: KinCardReceiptTone;
  readonly status: string;
  readonly summary: string | null;
}

export const KIN_CARD_RECEIPT_COPY = {
  turnedOn: msg({ context: "a mail rule a card proposed is now on" })`Turned on`,
  removed: msg({ context: "a mail rule that was on has been removed" })`Removed`,
  notTurnedOn: msg({ context: "a proposed mail rule someone said no to" })`Not turned on`,
  replaced: msg({ context: "a card a newer one took the place of" })`Replaced`,
  expired: msg({ context: "a card nobody answered in time" })`Expired`,
  closed: msg({ context: "a card that closed without an answer" })`Closed`,
  recorded: msg({ context: "a bank statement's rows were recorded" })`Recorded`,
  billsDone: msg({ context: "every bill in a batch is read and kept" })`Bills done`,
  newerCheck: msg({ context: "a money-in check a newer check replaced" })`Newer check below`,
  countrySet: msg({ context: "the company's country was chosen" })`Country set`,
  memoryUpdated: msg("Memory updated"),
  memoryChanges: (count: number) =>
    msg`${plural({ count }, { one: part`${{ count }} change`, other: part`${{ count }} changes` })}`,
  undone: msg({ context: "a change that was taken back" })`Undone`,
  changedSince: msg({ context: "a memory note changed again after this card" })`Changed since`,
  undo: msg({ context: "verb, takes a change back" })`Undo`,
  undoItem: (line: string) => msg`Undo: ${{ line }}`,
} as const;

/** A review card's settled line, as a receipt tone: a warning on its answer reads as failed. */
export function kinReviewReceiptTone(
  tone: KinReviewStatusTone,
  warned: boolean,
): KinCardReceiptTone {
  if (warned || tone === "failed") return "failed";
  return tone === "done" || tone === "declined" ? tone : "muted";
}

// The first word a settled deferral, reminder or schedule says (`CLOSED_WORD` and the closed lines
// in kinDeferralPresentation): what was turned down reads declined, never as done.
const DEFERRAL_TONES: Record<string, KinCardReceiptTone> = {
  Done: "done",
  Started: "done",
  Cancelled: "declined",
  Undone: "declined",
  Deleted: "declined",
  Closed: "muted",
};

/** A settled deferral, reminder or scheduled task's line; null while it still waits. */
export function kinDeferralReceipt(deferral: KinDeferralCardView): KinCardReceipt | null {
  if (deferral.phase !== "closed" && deferral.summary === undefined) return null;
  if (deferral.summary !== undefined) {
    const [status = "", ...rest] = deferral.summary.split(" · ");
    return {
      tone: DEFERRAL_TONES[status] ?? "muted",
      status,
      summary: rest.length === 0 ? null : rest.join(" · "),
    };
  }
  const how = deferral.lines.join(" ").replace(/\.$/, "");
  return {
    tone: DEFERRAL_TONES[(deferral.lines[0] ?? "").replace(/\.$/, "")] ?? "muted",
    status: `${deferral.eyebrow} · ${how}`,
    summary: deferral.title,
  };
}

/** A closed memory review: every note kept, updated or dropped. */
export function kinOwnerCheckReceipt(
  view: KinOwnerCheckCardView,
  resolve: M = mSource,
): KinCardReceipt | null {
  return view.closed
    ? { tone: "done", status: resolve(KIN_OWNER_CHECK_COPY.reviewed), summary: null }
    : null;
}

const decodeMailRuleState = Schema.decodeUnknownOption(KinMailRuleCardState);

/**
 * A mail rule card once it is decided, replaced or past its time. A reader who may not answer it
 * still sees an open card whole: not being allowed to answer doesn't settle it.
 */
export function kinMailRuleReceipt(
  widget: Pick<KinWidget, "state" | "closedAt">,
  title: string,
  nowMs: number,
  resolve: M = mSource,
): KinCardReceipt | null {
  const decoded = decodeMailRuleState(widget.state);
  if (Option.isNone(decoded)) return null;
  const { decision, expiresAt } = decoded.value;
  const copy = KIN_CARD_RECEIPT_COPY;
  const receipt = (
    tone: KinCardReceiptTone,
    status: typeof KIN_CARD_RECEIPT_COPY.closed,
  ): KinCardReceipt => ({
    tone,
    status: resolve(status),
    summary: title,
  });
  switch (decision.status) {
    case "on":
      return decision.removedAt === undefined
        ? receipt("done", copy.turnedOn)
        : receipt("muted", copy.removed);
    case "dismissed":
      return receipt("declined", copy.notTurnedOn);
    case "replaced":
      return receipt("muted", copy.replaced);
    case "proposed":
      if (widget.closedAt !== null) return receipt("muted", copy.closed);
      return nowMs < expiresAt ? null : receipt("muted", copy.expired);
  }
}

/** An applied or replaced statement; an undone one stays open to confirm again. */
export function kinStatementReceipt(
  card: Pick<KinStatementReviewCard, "status" | "title">,
  resolve: M = mSource,
): KinCardReceipt | null {
  switch (card.status) {
    case "applied":
      return {
        tone: "done",
        status: resolve(KIN_CARD_RECEIPT_COPY.recorded),
        summary: card.title,
      };
    case "replaced":
      return {
        tone: "muted",
        status: resolve(KIN_CARD_RECEIPT_COPY.replaced),
        summary: card.title,
      };
    case "open":
    case "undone":
      return null;
  }
}

/**
 * A bill batch with nothing left for anyone: read to the end, no bill needing a person, and no
 * clean set left to keep. An older host that draws no clean set never folds, as it can't say.
 */
export function kinBillBatchReceipt(
  bills: KinBillBatchCardView,
  resolve: M = mSource,
): KinCardReceipt | null {
  const outstanding =
    bills.reading ||
    bills.keepable === null ||
    bills.keepable.count > 0 ||
    bills.needs.length > 0 ||
    bills.needsMore !== null;
  return outstanding
    ? null
    : { tone: "done", status: resolve(KIN_CARD_RECEIPT_COPY.billsDone), summary: bills.text };
}

/** A money-in check a newer one replaced; the current check stays whole, gaps and all. */
export function kinMoneyInReceipt(
  check: KinMoneyInCheckView,
  resolve: M = mSource,
): KinCardReceipt | null {
  return check.superseded
    ? { tone: "muted", status: resolve(KIN_CARD_RECEIPT_COPY.newerCheck), summary: check.title }
    : null;
}

// "<who> said not now…" in either of its forms, matched on the words around the name.
const saidNotNow = (line: string) =>
  [KIN_COUNTRY_ASK.notNowAgain, KIN_COUNTRY_ASK.notNowDone].some((words) => {
    const [before = "", after = ""] = words("\u0000").split("\u0000");
    return line.startsWith(before) && line.endsWith(after);
  });

/** The country question once answered or closed. */
export function kinCountryReceipt(
  country: KinCountryCardView,
  resolve: M = mSource,
): KinCardReceipt | null {
  if (country.open) return null;
  if (country.closed === null)
    return {
      tone: "muted",
      status: resolve(KIN_CARD_RECEIPT_COPY.closed),
      summary: country.question,
    };
  return saidNotNow(country.closed)
    ? { tone: "declined", status: KIN_COUNTRY_ASK.notNow, summary: country.closed }
    : {
        tone: "done",
        status: resolve(KIN_CARD_RECEIPT_COPY.countrySet),
        summary: country.closed,
      };
}

/**
 * A memory change card is a record of changes already made: it reads as one line, and each
 * change's Undo stays one tap away. Every change undone reads declined.
 */
export function kinMemoryChangesReceipt(
  changes: KinMemoryChangesCardView,
  resolve: M = mSource,
): KinCardReceipt {
  const [only] = changes.items;
  const allUndone = changes.items.every((item) => item.undo === "undone");
  return {
    tone: allUndone ? "declined" : "done",
    status: resolve(allUndone ? KIN_CARD_RECEIPT_COPY.undone : KIN_CARD_RECEIPT_COPY.memoryUpdated),
    summary:
      changes.items.length === 1 && changes.more === null && only !== undefined
        ? only.line
        : resolve(KIN_CARD_RECEIPT_COPY.memoryChanges(changes.items.length)),
  };
}

/** A trouble once fixed; while it lasts, its card stays whole with its taps. */
export function kinHostTroubleReceipt(view: KinHostTroubleCardView): KinCardReceipt | null {
  if (!view.closed) return null;
  const suffix = ` · ${KIN_HOST_COPY.fixed}`;
  return {
    tone: "done",
    status: KIN_HOST_COPY.fixed,
    summary: view.title.endsWith(suffix) ? view.title.slice(0, -suffix.length) : view.title,
  };
}
