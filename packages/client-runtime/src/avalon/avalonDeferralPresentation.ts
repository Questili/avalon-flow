import { mSource, msg } from "gt-i18n";
import { avalonFailureText } from "./avalonAnswers.ts";
import {
  AVALON_AGENT_PAUSED_REFUSAL_END,
  AVALON_ASKER_ONLY_REFUSAL,
  AVALON_SETTER_LEFT_REFUSAL,
  AVALON_START_AGAIN_REACH_REFUSAL,
  AVALON_START_AGAIN_REFUSAL,
  AVALON_DEFERRAL_CARD_ACTIONS,
  type AvalonCardAsker,
  AvalonChatError,
  AvalonDeferralCard,
  type AvalonDeferralCardAction,
  type AvalonPersonId,
  type AvalonReminderCardAction,
  type AvalonScheduledTaskCardAction,
  type AvalonWidget,
  type AvalonWidgetsActInput,
  avalonWhenFormat,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { avalonSentences } from "./avalonScreenState.ts";

export const AVALON_STALE_CARD_TEXT = "This card changed. Check it again.";
export const AVALON_SENT_CARD_TEXT = "Sent. Your agent will update this card.";
export const AVALON_CHANGE_SENT_TEXT = "Sent. Your agent will ask what to change.";
export const AVALON_SEND_FAILED_TEXT = "Couldn't send that.";
const AVALON_UNDONE_TEXT = "Undone. Avalon Flow won't act on this.";
export const AVALON_UNDO_TOO_LATE_TEXT = "Too late to undo: Avalon Flow already acted on this.";
/** Start now hands the work to an agent whose turn may still wait (on the day's budget, say). */
const avalonAskedToStart = (agent: string | null | undefined) =>
  `Asked ${agent ?? "your agent"} to start it.`;

/** The ids a deferral card's taps post (`AVALON_DEFERRAL_CARD_ACTIONS`), and its avalon cards'. */
export type AvalonDeferralActionId =
  | "undo"
  | "change"
  | "remind"
  | "start_now"
  | "monday"
  | "cancel"
  | "start_again"
  | AvalonReminderCardAction
  | AvalonScheduledTaskCardAction;
export type AvalonDeferralPhase =
  | "confirmed"
  | "heads_up"
  | "asked"
  | "started"
  | "closed"
  | "reminder"
  | "scheduled";

export interface AvalonDeferralAction {
  readonly id: AvalonDeferralActionId;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly tone: "secondary";
}

export interface AvalonDeferralCardView {
  readonly widgetId: AvalonWidget["widgetId"];
  readonly revision: number;
  readonly itemId: string;
  readonly phase: AvalonDeferralPhase;
  /** The small line above the title. */
  readonly eyebrow: string;
  readonly title: string;
  /** A settled deferral's one muted line, "Cancelled · <title>", drawn instead of its title. */
  readonly summary?: string;
  readonly lines: ReadonlyArray<string>;
  /** What the countdown runs to; null when nothing is pending. */
  readonly countdown: { readonly to: number; readonly kind: AvalonCountdownKind } | null;
  readonly actions: ReadonlyArray<AvalonDeferralAction>;
  /** The agent a decision card's Start now asks, by name; null when the card doesn't say. */
  readonly agent: string | null;
  /** The card's label without the countdown, which reads from its own line. */
  readonly accessibilityLabel: string;
}

const then: Record<AvalonDeferralCard["onDue"], string> = {
  start: "I'll ask you to start it then.",
  remind: "I'll remind you then.",
  ask: "I'll ask you then.",
  chase: "I'll chase it then.",
};

export const AVALON_DEFERRAL_ACTIONS: Record<AvalonDeferralActionId, AvalonDeferralAction> = {
  undo: {
    id: "undo",
    label: "Undo",
    accessibilityLabel: "Undo this",
    tone: "secondary",
  },
  change: {
    id: "change",
    label: "Change",
    accessibilityLabel: "Change this with your agent",
    tone: "secondary",
  },
  remind: {
    id: "remind",
    label: "Just remind me",
    accessibilityLabel: "Just remind me, don't start it",
    tone: "secondary",
  },
  start_now: {
    id: "start_now",
    label: "Start now",
    accessibilityLabel: "Start this now",
    tone: "secondary",
  },
  monday: {
    id: "monday",
    label: "Monday",
    accessibilityLabel: "Move this to Monday at 9:00",
    tone: "secondary",
  },
  cancel: {
    id: "cancel",
    label: "Cancel",
    accessibilityLabel: "Cancel this",
    tone: "secondary",
  },
  start_again: {
    id: "start_again",
    // Getters: GT refuses to resolve text while this file loads, before the app sets it up.
    get label() {
      return mSource(msg("Start again"));
    },
    get accessibilityLabel() {
      return mSource(msg("Start this follow-up again"));
    },
    tone: "secondary",
  },
  done: {
    id: "done",
    label: "Done",
    accessibilityLabel: "Mark this reminder done",
    tone: "secondary",
  },
  snooze_10m: {
    id: "snooze_10m",
    label: "Snooze 10 min",
    accessibilityLabel: "Snooze this reminder for 10 minutes",
    tone: "secondary",
  },
  snooze_1h: {
    id: "snooze_1h",
    label: "Snooze 1 hour",
    accessibilityLabel: "Snooze this reminder for an hour",
    tone: "secondary",
  },
  snooze_tomorrow: {
    id: "snooze_tomorrow",
    label: "Tomorrow 9:00",
    accessibilityLabel: "Snooze this reminder to tomorrow at 9:00",
    tone: "secondary",
  },
  run_now: {
    id: "run_now",
    label: "Run now",
    accessibilityLabel: "Run this scheduled task now",
    tone: "secondary",
  },
  pause: {
    id: "pause",
    label: "Pause",
    accessibilityLabel: "Pause this scheduled task",
    tone: "secondary",
  },
  resume: {
    id: "resume",
    label: "Resume",
    accessibilityLabel: "Resume this scheduled task",
    tone: "secondary",
  },
  edit: {
    id: "edit",
    label: "Edit",
    accessibilityLabel: "Edit this scheduled task with your agent",
    tone: "secondary",
  },
  delete: {
    id: "delete",
    label: "Delete",
    accessibilityLabel: "Delete this scheduled task",
    tone: "secondary",
  },
};

const DEFERRAL_ACTIONS: ReadonlySet<string> = new Set(AVALON_DEFERRAL_CARD_ACTIONS);

/**
 * The taps the host says it takes on this card. A card written before it said so offers Undo
 * when confirmed and nothing after. Only an owner-level viewer is offered more than Undo; the
 * card's asker sees a shared chat's own card, whose only tap is Undo.
 */
function hostActions(
  card: AvalonDeferralCard,
  ownerLevel: boolean | undefined,
  viewer: AvalonPersonId | null,
): ReadonlyArray<AvalonDeferralAction> {
  const ids = card.actions ?? (card.phase === undefined ? ["undo"] : []);
  const canUndo =
    ownerLevel !== false ||
    card.askedBy === undefined ||
    (viewer !== null && card.askedBy.personId === viewer);
  return ids
    .filter((id): id is AvalonDeferralCardAction => DEFERRAL_ACTIONS.has(id))
    .filter((id) => (id === "undo" ? canUndo : ownerLevel !== false))
    .map((id) => AVALON_DEFERRAL_ACTIONS[id]);
}

// Whole formatted strings only: Hermes leaves out `hour` and `minute` from `formatToParts`.
const formatters = new Map<string, { date: Intl.DateTimeFormat; time: Intl.DateTimeFormat }>();
function formattersFor(timeZone: string | undefined) {
  // Keyed by the resolved zone, so a device that changes timezone gets fresh formatters.
  const zone = timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
  let held = formatters.get(zone);
  if (held === undefined) {
    held = {
      date: avalonWhenFormat("day", { zone }),
      time: avalonWhenFormat("time", { zone }),
    };
    formatters.set(zone, held);
  }
  return held;
}

/** "9:00" in the device timezone, or `timeZone` when given. */
export function formatAvalonDeferralClock(ms: number, timeZone?: string): string {
  return formattersFor(timeZone)
    .time.format(ms)
    .replace(/^0(?=\d)/, "");
}

/** Tomorrow's snooze on the device's clock: "Tomorrow 9 AM", or "Tomorrow 9:00" on a 24-hour one. */
export function avalonSnoozeTomorrowAction(): AvalonDeferralAction {
  const clock = formatAvalonDeferralClock(Date.UTC(2026, 0, 1, 9), "UTC");
  const nine = /[^\d:\s]/.test(clock) ? clock.replace(":00", "") : clock;
  return {
    ...AVALON_DEFERRAL_ACTIONS.snooze_tomorrow,
    label: `Tomorrow ${nine}`,
    accessibilityLabel: `Snooze this reminder to tomorrow at ${nine}`,
  };
}

/**
 * A card's taps as a two-column grid, then its quiet ones: on a reminder, Change sits under Done
 * and the three snoozes, so four equal buttons never wrap into a ragged fifth.
 */
export function avalonDeferralActionRows(actions: ReadonlyArray<AvalonDeferralAction>): {
  readonly grid: ReadonlyArray<AvalonDeferralAction>;
  readonly quiet: ReadonlyArray<AvalonDeferralAction>;
} {
  const snoozes = actions.some((action) => action.id.startsWith("snooze_"));
  return snoozes
    ? {
        grid: actions.filter((action) => action.id !== "change"),
        quiet: actions.filter((action) => action.id === "change"),
      }
    : { grid: actions, quiet: [] };
}

const FOLDED_TITLE_CHARS = 80;

/** A folded card's title, cut at a word with an ellipsis rather than mid-word by the line cap. */
export function avalonFoldedTitle(title: string): string {
  const flat = title.trim().replace(/\s+/g, " ");
  if (flat.length <= FOLDED_TITLE_CHARS) return flat;
  const cut = flat.slice(0, FOLDED_TITLE_CHARS);
  const edge = cut.lastIndexOf(" ");
  return `${(edge > 0 ? cut.slice(0, edge) : cut).replace(/[\s.,;:]+$/, "")}…`;
}

/** "Fri 13 Nov, 9:00" in the device timezone, or `timeZone` when given. */
export function formatAvalonDeferralTime(ms: number, timeZone?: string): string {
  return `${formattersFor(timeZone).date.format(ms)}, ${formatAvalonDeferralClock(ms, timeZone)}`;
}

const MINUTE = 60_000;
function span(ms: number): string {
  const minutes = Math.ceil(ms / MINUTE);
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) {
    const rest = minutes % 60;
    return rest === 0
      ? `${Math.floor(minutes / 60)} h`
      : `${Math.floor(minutes / 60)} h ${rest} min`;
  }
  const days = Math.floor(minutes / (24 * 60));
  return days === 1 ? "1 day" : `${days} days`;
}

/** "due" counts down to the due time; "start" to when a heads-up card starts the work; "run" to a scheduled task's next run. */
export type AvalonCountdownKind = "due" | "start" | "run";

/** The countdown line. `nowMs` comes from the minute tick, so this changes at most once a minute. */
export function avalonDeferralCountdown(
  targetMs: number,
  nowMs: number,
  kind: AvalonCountdownKind = "due",
): string {
  const remaining = targetMs - nowMs;
  if (kind === "run") return remaining <= 0 ? "Running soon" : `Next run in ${span(remaining)}`;
  const verb = kind === "due" ? "Due" : "Starting";
  return remaining <= 0 ? `${verb} now` : `${verb} in ${span(remaining)}`;
}

// Code writes this card, but its title comes from a memory item, so it is clamped as plain text.
const clamp = (text: string, max: number) => {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
};

/**
 * A card's title under an eyebrow that already names its kind: "Reminder: call Sam" reads "call
 * Sam" under "Reminder", so the card doesn't say Reminder twice. Empty when it named nothing else.
 */
export function avalonTitleAfterKind(title: string, kind: string): string {
  const prefix = new RegExp(`^${kind}\\s*[:\\u2013\\u2014-]\\s*`, "i");
  return title.toLowerCase() === kind.toLowerCase() ? "" : title.replace(prefix, "");
}

const decodeDeferral = Schema.decodeUnknownOption(AvalonDeferralCard);
const isAvalonChatError = Schema.is(AvalonChatError);

/**
 * Who asked for a shared chat's own reminder or routine, under its title; null on any other, and
 * to the asker. An unknown viewer is shown the line.
 */
export function avalonAskedByLine(
  askedBy: AvalonCardAsker | undefined,
  viewer: AvalonPersonId | null = null,
): string | null {
  if (askedBy === undefined || askedBy.personId === viewer) return null;
  return askedBy.left === true
    ? "Asked by someone who has left."
    : `Asked by ${clamp(askedBy.name, 80) || "someone"}.`;
}

type CardBody = Pick<AvalonDeferralCardView, "phase" | "lines" | "countdown" | "actions">;

function cardBody(
  card: AvalonDeferralCard,
  timeZone: string | undefined,
  ownerLevel: boolean | undefined,
  viewer: AvalonPersonId | null,
): CardBody {
  const actions = hostActions(card, ownerLevel, viewer);
  const dueMs = Date.parse(card.dueAt);
  // The host writes `text` in the owner's zone; show it only when it adds to the local lines.
  const text = clamp(card.text, 280);
  // Older hosts wrote "Deferred to …" as the text, which the local line already says.
  const withText = (lines: ReadonlyArray<string>) =>
    text === "" || lines.includes(text) || text.startsWith("Deferred to ")
      ? lines
      : [...lines, text];
  switch (card.phase) {
    case undefined:
      return {
        phase: "confirmed",
        lines: withText([
          `Set for ${formatAvalonDeferralTime(dueMs, timeZone)}. ${
            card.askedBy !== undefined && card.onDue === "remind"
              ? "I'll remind this chat then."
              : then[card.onDue]
          }`,
        ]),
        countdown: { to: dueMs, kind: "due" },
        actions,
      };
    case "heads_up": {
      // The host's text repeats the start time in the owner's zone, so the local lines replace it.
      const graceMs = card.graceEndsAt === undefined ? null : Date.parse(card.graceEndsAt);
      const startMs = graceMs ?? dueMs;
      const starting = `Starting at ${formatAvalonDeferralClock(startMs, timeZone)}.`;
      return {
        phase: "heads_up",
        lines:
          graceMs === null
            ? [starting]
            : [`This was due at ${formatAvalonDeferralClock(dueMs, timeZone)}.`, starting],
        countdown: { to: startMs, kind: "start" },
        actions,
      };
    }
    case "asked":
      // The host's text names what changed: why it won't start on its own, or that it's late.
      // Its note is that text without the company-clock time, which this line writes locally.
      return {
        phase: "asked",
        lines:
          card.note !== undefined
            ? [
                `${card.lateSince === undefined ? "Due at" : "This was due at"} ${formatAvalonDeferralTime(
                  Date.parse(card.lateSince ?? card.dueAt),
                  timeZone,
                )}. ${clamp(card.note, 280)}`,
              ]
            : text === ""
              ? [
                  `Due at ${formatAvalonDeferralTime(dueMs, timeZone)}. Start it, move it to Monday, or cancel it?`,
                ]
              : [text],
        countdown: null,
        actions,
      };
    case "started":
      return { phase: "started", lines: [], countdown: null, actions: [] };
  }
}

const CLOSED_WORD: Record<NonNullable<AvalonDeferralCard["closed"]>, string> = {
  cancelled: "Cancelled",
  undone: "Undone",
  started: "Started",
  done: "Done",
};

export function avalonDeferralCardView(
  widget: AvalonWidget,
  /** The device timezone when omitted; tests pass one. */
  timeZone?: string,
  /** False for a teammate: they are offered Undo only. Unknown offers what the host says. */
  ownerLevel?: boolean,
  viewer: AvalonPersonId | null = null,
): AvalonDeferralCardView | null {
  const decoded = decodeDeferral(widget.state);
  if (Option.isNone(decoded)) return null;
  const card = decoded.value;
  // "Deferral" is Avalon's word, not the owner's: they asked for a reminder or for work to wait.
  const kind = card.onDue === "remind" ? "Reminder" : "Scheduled";
  const title =
    avalonTitleAfterKind(clamp(card.title, 200), kind) ||
    (card.onDue === "remind" ? "This reminder" : "Scheduled work");
  // A started card that closed later without a reason was still started, as an older host's is.
  const closed = card.closed ?? (card.phase === "started" ? "started" : undefined);
  const shown: CardBody =
    widget.closedAt === null
      ? cardBody(card, timeZone, ownerLevel, viewer)
      : {
          phase: "closed",
          lines: [],
          countdown: null,
          // The host lists Start again only on a card whose run is stopped, not on one that ended,
          // and it is the setter's or the owner level's (the host's `startAgain`); not a teammate's.
          actions:
            card.actions?.includes("start_again") === true &&
            card.askedBy?.left !== true &&
            (ownerLevel !== false || (viewer !== null && card.askedBy?.personId === viewer))
              ? [AVALON_DEFERRAL_ACTIONS.start_again]
              : [],
        };
  // Start now's turn may still wait, so a started card says who was asked, not that it ran.
  const how =
    closed === "started"
      ? clamp(card.text, 280) || avalonAskedToStart(card.agent)
      : closed === undefined
        ? "Closed"
        : CLOSED_WORD[closed];
  const settled = shown.phase === "closed" || shown.phase === "started";
  const summary =
    closed === "started" ? `${CLOSED_WORD.started} · ${title} · ${how}` : `${how} · ${title}`;
  const asked = avalonAskedByLine(card.askedBy, viewer);
  const body = asked === null ? shown : { ...shown, lines: [...shown.lines, asked] };
  const eyebrow = body.phase === "asked" ? "Needs your decision" : kind;
  return {
    widgetId: widget.widgetId,
    revision: widget.revision,
    itemId: card.itemId,
    eyebrow,
    title,
    agent: card.agent ?? null,
    ...body,
    ...(settled ? { summary } : {}),
    accessibilityLabel: avalonSentences([
      `${kind}: ${title}`,
      ...(!settled ? [] : closed === "started" ? [CLOSED_WORD.started, how] : [how]),
      ...body.lines,
    ]),
  };
}

/**
 * An older host's note that it set something for later: no phase and no tap listed. A card that
 * asked or offered a tap stays after the tap, started or closed, so the chat shows what happened.
 */
export function avalonDeferralIsBookkeeping(widget: AvalonWidget): boolean {
  const decoded = decodeDeferral(widget.state);
  if (Option.isNone(decoded)) return false;
  const { phase, actions, closed } = decoded.value;
  // A card closed with a reason says how it ended, taps or none.
  return phase === undefined && closed === undefined && (actions?.length ?? 0) === 0;
}

type AvalonCardTarget = Pick<AvalonDeferralCardView, "widgetId" | "revision" | "itemId">;

/** The one structured action a tap posts. Every action carries only the item id (TRIG-7, TRIG-8). */
export function avalonDeferralActInput(
  view: AvalonCardTarget,
  actionId: AvalonDeferralActionId,
  clientActionId: string,
): AvalonWidgetsActInput {
  return {
    widgetId: view.widgetId,
    revision: view.revision,
    actionId,
    value: view.itemId,
    clientActionId,
  };
}

export type AvalonCardNotice = {
  readonly kind: "sent" | "stale" | "error";
  readonly text: string;
};

/** What the card says when the host refuses an action or the send fails. */
export function avalonActionFailureNotice(
  cause: unknown,
  actionId?: AvalonDeferralActionId,
): AvalonCardNotice {
  if (!isAvalonChatError(cause))
    return { kind: "error", text: avalonFailureText(cause, AVALON_SEND_FAILED_TEXT) };
  if (actionId === "undo" && cause.reason === "invalid_state")
    return { kind: "stale", text: AVALON_UNDO_TOO_LATE_TEXT };
  switch (cause.reason) {
    case "widget_changed":
      return { kind: "stale", text: AVALON_STALE_CARD_TEXT };
    case "not_allowed":
      if (cause.message === AVALON_ASKER_ONLY_REFUSAL)
        return { kind: "error", text: AVALON_ASKER_ONLY_REFUSAL };
      if (cause.message === AVALON_START_AGAIN_REFUSAL)
        return {
          kind: "error",
          text: mSource(
            msg(
              "Only the person who set it or stopped it, or an owner in its chat, can start it again.",
            ),
          ),
        };
      if (cause.message === AVALON_SETTER_LEFT_REFUSAL)
        return {
          kind: "error",
          text: mSource(msg("The person who set this has left, so no one can start it again.")),
        };
      if (cause.message === AVALON_START_AGAIN_REACH_REFUSAL)
        return {
          kind: "error",
          text: mSource(
            msg("You can't start this again: it runs with an agent you don't work with."),
          ),
        };
      return {
        kind: "error",
        text: mSource(
          msg("Avalon Flow didn't take that answer. Tell your agent in the chat instead."),
        ),
      };
    case "invalid_state":
      return {
        kind: "error",
        text: cause.message.endsWith(AVALON_AGENT_PAUSED_REFUSAL_END)
          ? cause.message
          : mSource(msg("This card can't take that answer any more.")),
      };
    default:
      return { kind: "error", text: avalonFailureText(cause, AVALON_SEND_FAILED_TEXT) };
  }
}

export type AvalonActionOutcome =
  | { readonly status: "ignored" }
  | { readonly status: "sent" }
  | {
      readonly status: "failed";
      readonly notice: AvalonCardNotice;
      /** The host says the card on screen is behind it: read it again, never leave it answerable. */
      readonly behind?: true;
    };

/**
 * A refusal that means the card was settled or changed since this screen drew it. Any other refusal
 * leaves the card answerable: the person may try again.
 */
const avalonCardBehindHost = (cause: unknown) =>
  isAvalonChatError(cause) && cause.reason === "widget_changed";

/**
 * Posts card taps one at a time: a tap while another is in flight is ignored, so a double
 * tap posts once. Retrying the same action on the same revision after a transport failure
 * reuses its `clientActionId`, since the host may have taken the first send.
 */
export function createAvalonCardActions<
  Target extends Pick<AvalonWidgetsActInput, "widgetId" | "revision">,
  Action extends string,
>(options: {
  readonly post: (
    input: AvalonWidgetsActInput,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly cause: unknown }>;
  readonly newId: () => string;
  readonly toInput: (
    view: Target,
    actionId: Action,
    clientActionId: string,
  ) => AvalonWidgetsActInput;
  /** What a refusal says; the generic card text by default. */
  readonly failureNotice?: (cause: AvalonChatError, actionId: Action) => AvalonCardNotice;
}) {
  const failureNotice = options.failureNotice ?? ((cause) => avalonActionFailureNotice(cause));
  let busy = false;
  let unsettled: { readonly key: string; readonly clientActionId: string } | null = null;
  return async (
    view: Target,
    actionId: Action,
    /** Runs only for an accepted tap, before it posts. */
    onStart?: () => void,
  ): Promise<AvalonActionOutcome> => {
    if (busy) return { status: "ignored" };
    busy = true;
    const key = `${view.widgetId}\u0000${view.revision}\u0000${actionId}`;
    const clientActionId = unsettled?.key === key ? unsettled.clientActionId : options.newId();
    unsettled = null;
    const transportFailure = (): AvalonActionOutcome => {
      unsettled = { key, clientActionId };
      return { status: "failed", notice: avalonActionFailureNotice(undefined) };
    };
    try {
      onStart?.();
      const result = await options.post(options.toInput(view, actionId, clientActionId));
      if (result.ok) return { status: "sent" };
      if (!isAvalonChatError(result.cause)) return transportFailure();
      const notice = failureNotice(result.cause, actionId);
      return avalonCardBehindHost(result.cause)
        ? { status: "failed", notice, behind: true }
        : { status: "failed", notice };
    } catch {
      return transportFailure();
    } finally {
      busy = false;
    }
  };
}

/** What a card shows after a tap, tied to the revision it was raised on. */
export interface AvalonCardStatus {
  readonly revision: number;
  readonly notice: AvalonCardNotice | null;
  /** True while the buttons wait for the host's next revision. */
  readonly holding: boolean;
}

// Avalon finishes these taps itself, so the card says what happened rather than waiting on the lead.
const SERVER_DONE: Partial<Record<AvalonDeferralActionId, string>> = {
  done: "Done.",
  snooze_10m: "Snoozed.",
  snooze_1h: "Snoozed.",
  snooze_tomorrow: "Snoozed.",
  run_now: "Starting a run now.",
  monday: "Moved to Monday.",
  cancel: "Cancelled.",
  get start_again() {
    return mSource(msg("Started again."));
  },
  pause: "Paused.",
  resume: "Resumed.",
  delete: "Deleted.",
};

/**
 * Change and Edit write nothing on the host, so the card stays usable after them. Every other
 * action rewrites or closes the card, so the buttons hold until that new revision arrives.
 */
export function avalonCardStatusAfter(
  outcome: Exclude<AvalonActionOutcome, { readonly status: "ignored" }>,
  actionId: AvalonDeferralActionId,
  revision: number,
  /** The agent a Start now asks (`AvalonDeferralCardView.agent`). */
  agent: string | null = null,
): AvalonCardStatus {
  if (outcome.status === "failed") return { revision, notice: outcome.notice, holding: false };
  if (actionId === "change" || actionId === "edit")
    return { revision, notice: { kind: "sent", text: AVALON_CHANGE_SENT_TEXT }, holding: false };
  const text =
    actionId === "undo"
      ? AVALON_UNDONE_TEXT
      : actionId === "start_now"
        ? avalonAskedToStart(agent)
        : (SERVER_DONE[actionId] ?? AVALON_SENT_CARD_TEXT);
  return { revision, notice: { kind: "sent", text }, holding: true };
}

/**
 * A status raised on an older revision no longer describes the card, except a refusal: the person
 * who tapped is told it once, whatever the card shows by the time the answer arrives.
 */
export function visibleAvalonCardStatus<Status extends AvalonCardStatus>(
  status: Status | null,
  revision: number,
): Status | null {
  if (status === null) return null;
  if (status.revision === revision) return status;
  return status.notice !== null && status.notice.kind !== "sent" && !status.holding ? status : null;
}
