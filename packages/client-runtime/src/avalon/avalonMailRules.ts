import {
  avalonOwnerLevel,
  type AvalonPersonId,
  type AvalonWidget,
  type AvalonWidgetsActInput,
} from "@t3tools/contracts/avalonChat";
import { avalonHandoverHeld } from "@t3tools/contracts/avalonHandovers";
import { avalonMailGapText } from "@t3tools/contracts/avalonMailGap";
import {
  AVALON_MAIL_RULE_CARD_ACTIONS,
  AvalonMailRuleCardState,
  AVALON_MAIL_RULE_CLASS_NAMES,
  avalonMailRuleHasRetiredClass,
  avalonMailRuleMatchLine,
  avalonMailRuleSenderWords,
  type AvalonMailRule,
  type AvalonMailRuleHistory,
  type AvalonMailRuleHoldReason,
  type AvalonMailRulePreview,
  type AvalonMailRuleRunNow,
  type AvalonMailRuleSetLimitInput,
  type AvalonMailRulesList,
  type AvalonMailRulesListInput,
} from "@t3tools/contracts/avalonMailRules";
import type { AvalonAccessMeResult } from "@t3tools/contracts/avalonPeople";
import { formatAvalonWhen, avalonWhenParts } from "@t3tools/contracts/avalonWhen";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { mSource, msg, type M } from "gt-i18n";

import type { AvalonPermission } from "./avalonAccess.ts";
import { AVALON_CHECK_CONNECTION, avalonFailure } from "./avalonAnswers.ts";
import { avalonChoiceFailureNotice } from "./avalonChoicePresentation.ts";
import { avalonListSend } from "./avalonLists.ts";
import type { AtomCommandResult } from "../state/runtime.ts";
import { createAvalonCardActions, type AvalonCardStatus } from "./avalonDeferralPresentation.ts";
import { avalonHostLacksCall } from "./avalonHost.ts";
import { avalonLimitsOn } from "./avalonLimitsOff.ts";
import { avalonSentences } from "./avalonScreenState.ts";

export { AVALON_MAIL_RULE_METHODS } from "./avalonMailRulesRpc.ts";

/**
 * Mail rules under a company mailbox in Settings → Connections, said once for web and phone.
 * A rule is made from a lead's card in chat, or from Settings' New rule (`avalonMailRuleDraft.ts`).
 */

type AvalonMailRuleState = AvalonMailRule["state"];
type AvalonMailRuleEntry = AvalonMailRuleHistory["entries"][number];

/** Where a rule's times are read: the reader's zone and locale; the device's own when left out. */
export interface AvalonMailRuleWords {
  readonly zone?: string | undefined;
  readonly locale?: string | undefined;
}

/** A lead a rule may name, as `avalon.leads.list` (with retired ones) sends it. */
export interface AvalonMailRuleLead {
  readonly agentId: string;
  readonly name: string;
  /** Present, or true, for a retired one. */
  readonly retired?: unknown;
}

export const AVALON_MAIL_RULES = {
  title: "Rules",
  description: "Rules tell an agent what to do when certain mail arrives here.",
  loading: "Loading mail rules",
  loadFailed: "Couldn't load mail rules.",
  emptyTitle: "No rules yet",
  empty: "Ask an agent in chat for one. It turns on when you tap its card.",
  /** The phone's list of every mailbox's rules, and its row in Settings. */
  allTitle: "Mail rules",
  allDescription: "What your agents do when certain mail arrives in a company mailbox.",
  open: "Open rule",
  pause: "Pause",
  resume: "Resume",
  remove: "Remove",
  pauseFailed: "Couldn't pause it.",
  resumeFailed: "Couldn't resume it.",
  removeFailed: "Couldn't remove it.",
  removeTitle: "Remove this mail rule?",
  removeDetail: "It won't run again. To have it back, ask an agent in chat to set it up again.",
  removeConfirm: "Remove rule",
  resumeTitle: "Resume this mail rule?",
  resumeChoose:
    "Choose the agent that runs it from now on. Its runs post in your chat with that agent.",
  resumeNoLeads: "There's no active agent to run it. Add or restore one first.",
  leadLabel: "Agent",
  leadChoose: "Choose an agent",
  changedTitle: "Changed outside Avalon Flow",
  pageWhat: "What the agent is asked to do",
  facts: {
    mailbox: "Mailbox",
    from: "From",
    subjectHas: "Subject has",
    withFile: "With a file",
    kinds: "Kinds of mail",
    lead: "Agent",
    setBy: "Set by",
    created: "Created",
    limit: "Monthly limit",
  },
  anyone: "Anyone",
  anySubject: "Any subject",
  fileNeeded: "Yes",
  fileNotNeeded: "Not needed",
  anyKind: "Any kind",
  goneLead: "An agent no longer here",
  goneSetter: "Someone no longer on the team",
  retired: (name: string) => `${name} (retired)`,
  capLine: (cap: number) =>
    cap === 1 ? "Runs at most once a month" : `Runs at most ${cap} times a month`,
  /** Past its limit: more runs were allowed this month, or the limit was lowered. */
  limitLine: (cap: number, fired: number) =>
    `${AVALON_MAIL_RULES.capLine(cap)} · ${fired} this month${fired > cap ? ", past its limit" : ""}`,
  counts: (fired: number, cap: number) =>
    fired > cap ? `${fired} this month, past its limit of ${cap}` : `${fired} of ${cap} this month`,
  firedThisMonth: (fired: number) => `${fired} this month`,
  lastRan: (when: string) => `last ran ${when}`,
  neverRan: "hasn't run yet",
  states: {
    on: "On",
    atLimit: "At its limit",
    paused: "Paused",
    changed: "Won't run",
    held: "Held",
    proposed: "Not on yet",
    removed: "Removed",
  },
  heldUntil: (day: string) => `Held until ${day}: its monthly limit.`,
  setterDemoted: (setter: string) =>
    setter === ""
      ? "Held: the person who set it up can no longer read this mailbox."
      : `Held: ${setter} set it up and can no longer read this mailbox.`,
  editorDemoted: "Held: the person who last changed it can no longer read this mailbox.",
  pausedWhy: {
    person: "Paused by someone on the team.",
    left: (setter: string) =>
      setter === ""
        ? "Paused because the person who set it up left the team."
        : `Paused because ${setter} left the team.`,
    mailbox: "Paused because this mailbox was disconnected.",
    agent: (lead: string | null) =>
      `Paused because ${lead ?? "its agent"} was retired. Choose an agent to resume it.`,
    agentBack: (lead: string) => `Paused because ${lead} was retired. ${lead} is back now.`,
    agentTheirs: (lead: string | null, setter: string) =>
      `Paused because ${lead ?? "its agent"} was retired. Only ${setter || "the person who set it up"} can choose another agent for it.`,
    unknown: "Paused.",
  },
  changed:
    "This mail rule was changed outside Avalon Flow, so it won't run. Remove it and set it up again.",
  unrunnableLabel: msg("This rule can't run"),
  unrunnableDetail: msg("Edit this rule to choose another condition, or remove it."),
  proposed: "It waits for a tap on Turn on in chat.",
  historyTitle: "Runs in the last 30 days",
  historyEmpty: "No mail has matched this rule in the last 30 days.",
  historyFailed: "Couldn't load its runs.",
  historyShowAll: (count: number) => `Show all ${count}`,
  unknownSender: "Unknown sender",
  happened: {
    running: "Running",
    ran: "Ran",
    draft: "Drafted a reply; the card waits for you",
    task: (key: string | null) => (key === null ? "Made a task" : `Made task ${key}`),
    filed: (key: string | null) => (key === null ? "Filed it" : `Filed ${key}`),
    nothing: "Nothing needed doing",
    batched: "Joined a run with other mail",
    held_cap: "Held: limit reached",
    held_unverified: "Held: sender not verified",
    held_paused: "Held: paused",
  },
  /** Why a matched mail didn't run, one sentence per reason the host records. */
  heldBecause: {
    paused: "Held: the rule was paused",
    removed: "Held: the rule was removed",
    setter_left: "Held: the person who set it up left the team",
    setter_demoted: "Held: the person who set it up couldn't read this mailbox",
    mailbox_unavailable: "Held: the mailbox was no longer connected",
    destination_unavailable: "Held: its agent or chat was no longer available",
    wording_changed: "Held: the rule was changed outside Avalon Flow",
    monthly_limit: "Held: limit reached",
    sender_unverified: "Held: sender not verified",
  } satisfies Record<AvalonMailRuleHoldReason, string>,
  heldRetired: "Held: its condition isn't supported anymore",
  heldRuleChanged: "Held: limit reached, then the rule was changed",
  countedOnly: "In a long run: the agent was told how many, not which",
  /** What a run did, from what Avalon saw it post. */
  ranAnd: {
    posted_message: "Ran: the agent answered in the rule's chat",
    raised_card: "Ran: a card waits for a tap",
    nothing: "Nothing needed doing",
  },
  /** A gap from a host that doesn't name the mailbox. */
  gapMailbox: "this mailbox",
  previewTitle: "What would have matched in the last 30 days",
  previewDescription: "Checks recent mail against this rule. Nothing runs and nothing is sent.",
  preview: "Preview",
  previewing: "Checking recent mail",
  previewFailed: "Couldn't check recent mail.",
  previewEmpty: "No mail in the last 30 days would have matched.",
  previewChecked: "Subject words checked on the latest 200.",
  previewPartial: "Subject words checked on the latest 200. Some mail may be missing.",
  wouldHave: {
    match: "Would have run",
    held_cap: "Would have waited: monthly limit",
    held_unverified: "Would have been held: sender not verified",
  },
  runNowTitle: "Run now",
  runNowDescription: "Runs it once on the newest mail it matches, even past its monthly limit.",
  runNowDescriptionLimitsOff: "Runs it once on the newest mail it matches.",
  runNow: "Run now",
  running: "Looking for mail",
  runNowFailed: "Couldn't run it.",
  runNowDone: "Queued. The agent answers in the chat where this rule's runs post.",
  runNowNothing: "Nothing ran.",
  actionsTitle: "Pause or remove",
  pageTitle: "Mail rule",
  matchesTitle: "What it matches",
  gone: "Avalon Flow can't find that mail rule. It may have been removed.",
  backToMailbox: "Back to the mailbox",
  previewIdle: "Preview shows which mail would have matched.",
  pauseRow:
    "Stops it until it's resumed. Runs already waiting show as held; mail that arrives meanwhile isn't picked up.",
  resumeRow: "Turns it on again. From then on it runs for you.",
  resumeRowTheirs: (setter: string) =>
    `Turns it on again. It keeps running for ${setter || "the person who set it up"}.`,
  removeRow: "Stops it for good.",
  goneMailbox: "A mailbox no longer connected",
  /** A mailbox's removed rules, kept 30 days so their runs can still be read; read when shown. */
  removedShow: "Show removed rules",
  removedHide: "Hide removed rules",
  removedTitle: "Removed",
  removedLoading: "Loading removed rules",
  removedFailed: "Couldn't load removed rules.",
  removedEmpty: "No rules removed in the last 30 days.",
  removedOn: (day: string) => `Removed ${day}`,
  removedNote: (day: string) => `Removed ${day}. Its runs stay here for 30 days after removal.`,
  limitChange: "Change limit",
  limitTitle: "Change the monthly limit",
  limitField: "Runs a month, at most",
  limitHint: "From 1 to 1000. Mail already held waits for next month.",
  limitSave: "Save",
  limitSaving: "Saving",
  limitCancel: "Cancel",
  limitInvalid: "Enter a whole number from 1 to 1000.",
  limitFailed: "Couldn't change the limit.",
  notHere: "Mail rules aren't available here.",
} as const;

const MAX_WHAT_ON_LIST = 140;

/** "a", "a or b", "a, b or c". */
const orList = (items: ReadonlyArray<string>) =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const quoted = (phrases: ReadonlyArray<string>) => orList(phrases.map((phrase) => `“${phrase}”`));

/** The list's shortened words, cut at a word edge; a rule's page shows them whole. */
export function avalonMailRuleWhatShort(what: string): string {
  const flat = what.trim().replace(/\s+/g, " ");
  if (flat.length <= MAX_WHAT_ON_LIST) return flat;
  const cut = flat.slice(0, MAX_WHAT_ON_LIST);
  const edge = cut.lastIndexOf(" ");
  return `${(edge > 0 ? cut.slice(0, edge) : cut).trimEnd()}…`;
}

const zoneOf = (words: AvalonMailRuleWords) =>
  words.zone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
const when = (at: number, words: AvalonMailRuleWords) =>
  formatAvalonWhen(at, "dateTime", { zone: zoneOf(words), locale: words.locale });
const day = (at: number, now: number, words: AvalonMailRuleWords) => {
  const zone = zoneOf(words);
  const style =
    avalonWhenParts(at, zone).year === avalonWhenParts(now, zone).year ? "date" : "dateYear";
  return formatAvalonWhen(at, style, { zone, locale: words.locale });
};
/** "1 Dec": the first of the month after a rule's `YYYY-MM`. */
const firstOfNextMonth = (month: string, words: AvalonMailRuleWords) => {
  const [year, number] = month.split("-").map((part) => Number.parseInt(part, 10));
  return formatAvalonWhen(Date.UTC(year ?? 1970, number ?? 1, 1, 12), "date", {
    zone: "UTC",
    locale: words.locale,
  });
};

/** A rule's mailbox, as the reader's connections name it, else as the host does on its rules. */
export function avalonMailRuleMailboxName(
  connectionId: string,
  connections: ReadonlyArray<{
    readonly connectionId: string;
    readonly accountLabel: string | null;
    readonly label: string;
  }>,
  rules: ReadonlyArray<Pick<AvalonMailRule, "connectionId" | "mailboxLabel">>,
): string {
  const found = connections.find((one) => one.connectionId === connectionId);
  if (found !== undefined) return found.accountLabel ?? found.label;
  return (
    rules.find((rule) => rule.connectionId === connectionId)?.mailboxLabel ??
    AVALON_MAIL_RULES.goneMailbox
  );
}

/** The rule's lead from the reader's leads, else as the host names it: a teammate reads no leads. */
export const avalonMailRuleLeadOf = (
  leads: ReadonlyArray<AvalonMailRuleLead>,
  rule: Pick<AvalonMailRule, "agentId" | "lead">,
): AvalonMailRuleLead | null =>
  leads.find((lead) => lead.agentId === rule.agentId) ??
  (rule.lead === undefined ? null : { agentId: rule.agentId, ...rule.lead });
const isRetired = (lead: AvalonMailRuleLead) =>
  lead.retired !== undefined && lead.retired !== false;

/** Someone else's rule that stays theirs when the viewer resumes it, as the host keeps it. */
const staysTheirs = (rule: AvalonMailRule, viewer: AvalonPersonId | null | undefined) =>
  rule.setterReads === true && viewer != null && rule.saidBy !== viewer;

/** What Resume does, beside its button: whose the rule is from then on. */
export const avalonMailRuleResumeLine = (
  rule: AvalonMailRule,
  viewer: AvalonPersonId | null | undefined,
): string =>
  staysTheirs(rule, viewer)
    ? AVALON_MAIL_RULES.resumeRowTheirs(rule.setterName.trim())
    : AVALON_MAIL_RULES.resumeRow;

const leadGone = (lead: AvalonMailRuleLead | null) => lead === null || isRetired(lead);
/** By the host's own word on the rule, so the reason and the button never disagree. */
const ownLeadGone = (rule: AvalonMailRule) => leadGone(avalonMailRuleLeadOf([], rule));

export interface AvalonMailRuleStateView {
  readonly label: string;
  /** `ok` says nothing beside the row; the others are its badge or quiet text. */
  readonly tone: "ok" | "quiet" | "attention" | "error";
  readonly detail: string | null;
  /** Resume must ask which lead: its own retired, or is gone. */
  readonly needsLead: boolean;
}

/** A rule's state in words: on, held at its limit, paused and why, or changed outside Avalon. */
export function avalonMailRuleState(
  rule: AvalonMailRule,
  options: {
    readonly leads: ReadonlyArray<AvalonMailRuleLead>;
    readonly words?: AvalonMailRuleWords | undefined;
    readonly resolve?: M | undefined;
    readonly viewer?: AvalonPersonId | null | undefined;
  },
): AvalonMailRuleStateView {
  const copy = AVALON_MAIL_RULES;
  const resolve = options.resolve ?? mSource;
  if (rule.wordingChanged || rule.match === null)
    return { label: copy.states.changed, tone: "error", detail: copy.changed, needsLead: false };
  const state: AvalonMailRuleState = rule.state;
  if (state === "removed")
    return { label: copy.states.removed, tone: "quiet", detail: null, needsLead: false };
  if (avalonMailRuleHasRetiredClass(rule.match))
    return {
      label: resolve(copy.unrunnableLabel),
      tone: "error",
      detail: resolve(copy.unrunnableDetail),
      needsLead: false,
    };
  if (state === "proposed")
    return { label: copy.states.proposed, tone: "quiet", detail: copy.proposed, needsLead: false };
  if (state === "on") {
    if (rule.setterDemoted === true)
      return {
        label: copy.states.held,
        tone: "attention",
        detail: copy.setterDemoted(rule.setterName.trim()),
        needsLead: false,
      };
    if (rule.editorDemoted === true)
      return {
        label: copy.states.held,
        tone: "attention",
        detail: copy.editorDemoted,
        needsLead: false,
      };
    if (!rule.atLimit) return { label: copy.states.on, tone: "ok", detail: null, needsLead: false };
    return {
      label: copy.states.atLimit,
      tone: "attention",
      detail: copy.heldUntil(firstOfNextMonth(rule.month, options.words ?? {})),
      needsLead: false,
    };
  }
  const lead = avalonMailRuleLeadOf(options.leads, rule);
  const theirs = staysTheirs(rule, options.viewer);
  const needsLead = theirs ? ownLeadGone(rule) : leadGone(lead) || rule.pausedWhy === "agent";
  const why = copy.pausedWhy;
  const detail =
    theirs && needsLead
      ? why.agentTheirs(lead?.name ?? null, rule.setterName.trim())
      : rule.pausedWhy === "person"
        ? why.person
        : rule.pausedWhy === "left"
          ? why.left(rule.setterName.trim())
          : rule.pausedWhy === "mailbox"
            ? why.mailbox
            : rule.pausedWhy !== "agent"
              ? why.unknown
              : needsLead || lead === null
                ? why.agent(lead?.name ?? null)
                : why.agentBack(lead.name);
  return { label: copy.states.paused, tone: "quiet", detail, needsLead };
}

const leadName = (
  leads: ReadonlyArray<AvalonMailRuleLead>,
  rule: Pick<AvalonMailRule, "agentId" | "lead">,
) => avalonMailRuleLeadOf(leads, rule)?.name ?? AVALON_MAIL_RULES.goneLead;

export interface AvalonMailRuleRowView {
  readonly ruleId: string;
  /** What it matches. */
  readonly title: string;
  /** Which lead, and what it is asked to do, shortened at a word edge. */
  readonly does: string;
  readonly counts: string;
  /** Whose rule it is, when that isn't the viewer: an owner reads everyone's. */
  readonly by: string | null;
  readonly state: AvalonMailRuleStateView;
}

/** One line per rule under its mailbox. */
export function avalonMailRuleRowView(
  rule: AvalonMailRule,
  options: {
    readonly leads: ReadonlyArray<AvalonMailRuleLead>;
    readonly now: number;
    readonly words?: AvalonMailRuleWords | undefined;
    /** False while the host switches limits off: the count stands alone. */
    readonly limitsOn?: boolean | undefined;
    readonly resolve?: M | undefined;
    /** The reader: a rule someone else set says whose it is. */
    readonly viewer?: AvalonPersonId | null | undefined;
  },
): AvalonMailRuleRowView {
  const words = options.words ?? {};
  const copy = AVALON_MAIL_RULES;
  const state = avalonMailRuleState(rule, {
    leads: options.leads,
    words,
    resolve: options.resolve,
    viewer: options.viewer,
  });
  const removed = rule.state === "removed";
  // Not lastWakeAt: a wake that was held, or still waits, never ran.
  const ranAt = rule.lastRanAt === undefined ? null : Date.parse(rule.lastRanAt);
  return {
    ruleId: rule.ruleId,
    title: avalonMailRuleMatchLine(rule.match),
    does: `${leadName(options.leads, rule)}: ${avalonMailRuleWhatShort(rule.what)}`,
    counts: removed
      ? copy.removedOn(day(rule.updatedAt, options.now, words))
      : `${options.limitsOn === false ? copy.firedThisMonth(rule.fired) : copy.counts(rule.fired, rule.monthlyCap)} · ${
          ranAt === null ? copy.neverRan : copy.lastRan(when(ranAt, words))
        }`,
    by:
      options.viewer == null || rule.saidBy === options.viewer
        ? null
        : `${copy.facts.setBy}: ${rule.setterName.trim() || copy.goneSetter}`,
    // Under the Removed group the date says it; a second "Removed" beside it says nothing.
    state: removed ? { ...state, tone: "ok" } : state,
  };
}

/** Every company mailbox's rules as one list: what waits for you, then the rest, each with its switch. */
export const AVALON_MAIL_RULE_LIST = {
  waiting: "Waiting for you",
  rules: "Rules",
  search: "Search rules",
  /** A search box only once the list is long enough to need one. */
  searchFrom: 10,
  noMatch: (query: string) => `No rule matches “${query}”.`,
  end: (count: number) =>
    count === 1 ? "1 rule. That's everything." : `${count} rules. That's everything.`,
  matched: (shown: number, count: number) => `${shown} of ${count} rules match.`,
} as const;

/**
 * The list split in two, keeping only rules with every typed word in what they match, what they
 * ask, their lead or their mailbox. A paused rule keeps its place, so its switch never moves it.
 */
export function avalonMailRuleList(
  rules: ReadonlyArray<AvalonMailRule>,
  options: {
    readonly query: string;
    readonly leads: ReadonlyArray<AvalonMailRuleLead>;
    readonly mailboxName: (connectionId: string) => string;
  },
): {
  readonly waiting: ReadonlyArray<AvalonMailRule>;
  readonly rules: ReadonlyArray<AvalonMailRule>;
  readonly shown: number;
} {
  const words = options.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const kept = rules.filter((rule) => {
    if (words.length === 0) return true;
    const text = [
      avalonMailRuleMatchLine(rule.match),
      rule.what,
      leadName(options.leads, rule),
      options.mailboxName(rule.connectionId),
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
  return {
    waiting: kept.filter((rule) => rule.state === "proposed"),
    rules: kept.filter((rule) => rule.state === "on" || rule.state === "paused"),
    shown: kept.filter((rule) => rule.state !== "removed").length,
  };
}

export interface AvalonMailRulePageView {
  readonly title: string;
  readonly facts: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  /** The instruction whole, as the setter's card had it. */
  readonly what: string;
  readonly state: AvalonMailRuleStateView;
  /** A removed rule's page is read-only: when it went, and how long its runs stay. */
  readonly removed: string | null;
}

/** One rule's own page: its filters, the lead, who set it and when, and its limit. */
export function avalonMailRulePageView(
  rule: AvalonMailRule,
  options: {
    readonly leads: ReadonlyArray<AvalonMailRuleLead>;
    /** The mailbox's address, as its row on Connections says it. */
    readonly mailbox: string;
    readonly now: number;
    readonly words?: AvalonMailRuleWords | undefined;
    /** False while the host switches limits off: a limit holds nothing, so none is said. */
    readonly limitsOn?: boolean | undefined;
    readonly resolve?: M | undefined;
    /** The reader: someone else's rule says what only they can do. */
    readonly viewer?: AvalonPersonId | null | undefined;
  },
): AvalonMailRulePageView {
  const copy = AVALON_MAIL_RULES;
  const words = options.words ?? {};
  const match = rule.wordingChanged ? null : rule.match;
  const lead = avalonMailRuleLeadOf(options.leads, rule);
  const facts = [
    { label: copy.facts.mailbox, value: options.mailbox },
    ...(match === null
      ? []
      : [
          {
            label: copy.facts.from,
            value:
              match.from.length === 0
                ? copy.anyone
                : orList(match.from.map((sender) => avalonMailRuleSenderWords(sender))),
          },
          {
            label: copy.facts.subjectHas,
            value: match.subjectHas.length === 0 ? copy.anySubject : quoted(match.subjectHas),
          },
          {
            label: copy.facts.withFile,
            value: match.withFile === true ? copy.fileNeeded : copy.fileNotNeeded,
          },
          {
            label: copy.facts.kinds,
            value:
              match.classes === null
                ? copy.anyKind
                : capitalize(orList(match.classes.map((one) => AVALON_MAIL_RULE_CLASS_NAMES[one]))),
          },
        ]),
    {
      label: copy.facts.lead,
      value: lead === null ? copy.goneLead : isRetired(lead) ? copy.retired(lead.name) : lead.name,
    },
    { label: copy.facts.setBy, value: rule.setterName.trim() || copy.goneSetter },
    { label: copy.facts.created, value: day(rule.createdAt, options.now, words) },
    ...(options.limitsOn === false
      ? []
      : [{ label: copy.facts.limit, value: copy.limitLine(rule.monthlyCap, rule.fired) }]),
  ];
  return {
    title: avalonMailRuleMatchLine(match),
    facts,
    what: rule.what,
    state: avalonMailRuleState(rule, {
      leads: options.leads,
      words,
      resolve: options.resolve,
      viewer: options.viewer,
    }),
    removed:
      rule.state === "removed" ? copy.removedNote(day(rule.updatedAt, options.now, words)) : null,
  };
}

type AvalonMailRuleViewer = Pick<AvalonAccessMeResult, "access" | "handovers"> &
  Partial<Pick<AvalonAccessMeResult, "personId">>;

export interface AvalonMailRulePermissions {
  /** False for a teammate: the block is not drawn at all. */
  readonly visible: boolean;
  /** The viewer's level is known and allows the list. */
  readonly ready: boolean;
  readonly create: boolean;
  readonly pause: boolean;
  readonly resume: boolean;
  readonly remove: boolean;
  readonly history: boolean;
  readonly preview: boolean;
  readonly runNow: boolean;
  readonly setLimit: boolean;
  readonly update: boolean;
  /** The viewer's level and handovers, so per-mailbox actions narrow to mailboxes they hold. */
  readonly viewer?: AvalonMailRuleViewer | null | undefined;
}

/** What the guarded commands' permission atoms allow; the host stays the authority. */
export function avalonMailRulePermissions(input: {
  readonly list: AvalonPermission;
  readonly create: boolean;
  readonly pause: boolean;
  readonly resume: boolean;
  readonly remove: boolean;
  readonly history: boolean;
  readonly preview: boolean;
  readonly runNow: boolean;
  readonly setLimit: boolean;
  readonly update: boolean;
  readonly viewer?: AvalonMailRuleViewer | null | undefined;
}): AvalonMailRulePermissions {
  const visible = input.list !== "refused";
  const ready = input.list === "granted";
  return {
    visible,
    ready,
    create: ready && input.create,
    pause: ready && input.pause,
    resume: ready && input.resume,
    remove: ready && input.remove,
    history: ready && input.history,
    preview: ready && input.preview,
    runNow: ready && input.runNow,
    setLimit: ready && input.setLimit,
    update: ready && input.update,
    ...(input.viewer === undefined ? {} : { viewer: input.viewer }),
  };
}

export interface AvalonMailRuleActions {
  readonly open: boolean;
  readonly pause: boolean;
  readonly resume: boolean;
  readonly remove: boolean;
  readonly runNow: boolean;
  readonly preview: boolean;
  readonly history: boolean;
  readonly setLimit: boolean;
  readonly update: boolean;
}

/**
 * What one rule offers: what the viewer may do and what the host would accept for its state. A
 * rule changed outside Avalon can still be stopped, never run or looked into. A removed one is
 * read-only: its runs, nothing else.
 */
export function avalonMailRuleActions(
  rule: AvalonMailRule,
  can: AvalonMailRulePermissions,
  /** False while the host switches limits off: a limit would hold nothing, so none is offered. */
  limitsOn = true,
): AvalonMailRuleActions {
  const sound = !rule.wordingChanged && rule.match !== null;
  const retired = avalonMailRuleHasRetiredClass(rule.match);
  const canRun = sound && !retired;
  const holdsMailbox =
    can.viewer == null ||
    avalonOwnerLevel(can.viewer.access) ||
    avalonHandoverHeld(can.viewer.handovers, "mailbox", rule.connectionId);
  const mailboxReady = rule.mailboxUnavailable !== true;
  // The host runs nothing of a paused rule, Run now included.
  const runnable =
    rule.state === "on" && rule.setterDemoted !== true && rule.editorDemoted !== true;
  // Its own lead is gone, and only its setter may move it to another.
  const setterOnly = staysTheirs(rule, can.viewer?.personId) && ownLeadGone(rule);
  const removed = rule.state === "removed";
  return {
    open: can.ready,
    pause: can.pause && !retired && rule.state === "on",
    resume:
      can.resume &&
      holdsMailbox &&
      mailboxReady &&
      canRun &&
      !setterOnly &&
      rule.state === "paused",
    remove: can.remove && !removed,
    runNow: can.runNow && mailboxReady && canRun && runnable,
    preview: can.preview && mailboxReady && canRun && !removed,
    history: can.history && holdsMailbox && sound,
    setLimit:
      limitsOn && can.setLimit && canRun && (rule.state === "on" || rule.state === "paused"),
    update: can.update && sound && (rule.state === "on" || rule.state === "paused"),
  };
}

/** A rule's one switch on the list, or null where a tap couldn't turn it on or off. */
export const avalonMailRuleSwitch = (
  actions: Pick<AvalonMailRuleActions, "pause" | "resume">,
): { readonly on: boolean } | null =>
  actions.pause ? { on: true } : actions.resume ? { on: false } : null;

/** Why a rule isn't running, on the list: only what a person didn't just do themselves. */
export function avalonMailRuleRowNote(
  rule: Pick<AvalonMailRule, "state" | "pausedWhy">,
  state: AvalonMailRuleStateView,
  actions: Pick<AvalonMailRuleActions, "update" | "remove">,
): string | null {
  if (state.tone === "error") return actions.update || actions.remove ? state.detail : null;
  const said = rule.state === "paused" ? rule.pausedWhy === "person" : state.tone !== "attention";
  return said ? null : state.detail;
}

export type AvalonMailRulesBlock =
  /** A teammate, or a host that predates mail rules: nothing is drawn. */
  | { readonly _tag: "absent" }
  | { readonly _tag: "loading" }
  | { readonly _tag: "failed"; readonly text: string }
  | { readonly _tag: "empty" }
  | {
      readonly _tag: "ready";
      readonly rules: ReadonlyArray<AvalonMailRule>;
      /** False while the host switches limits off. */
      readonly limitsOn: boolean;
    };

/** The Rules block from its permission and its list read. */
export function avalonMailRulesRead(
  permission: AvalonPermission,
  result: AsyncResult.AsyncResult<AvalonMailRulesList, unknown>,
): AvalonMailRulesBlock {
  if (permission === "refused") return { _tag: "absent" };
  if (permission === "failed")
    return { _tag: "failed", text: `${AVALON_MAIL_RULES.loadFailed} ${AVALON_CHECK_CONNECTION}` };
  if (permission === "unknown" || result._tag === "Initial") return { _tag: "loading" };
  if (result._tag === "Success")
    return result.value.rules.length === 0
      ? { _tag: "empty" }
      : { _tag: "ready", rules: result.value.rules, limitsOn: avalonLimitsOn(result.value) };
  if (avalonHostLacksCall(result.cause)) return { _tag: "absent" };
  const failure = avalonFailure(result, AVALON_MAIL_RULES.loadFailed);
  return failure.kind === "refused" ? { _tag: "absent" } : { _tag: "failed", text: failure.text };
}

/** Shown with rules to list, or to a mailbox holder who could make one: never just an empty list. */
export const avalonMailRulesShown = (
  block: AvalonMailRulesBlock,
  can: AvalonMailRulePermissions,
): block is Exclude<AvalonMailRulesBlock, { readonly _tag: "absent" }> =>
  block._tag !== "absent" && (block._tag !== "empty" || can.resume);

export interface AvalonMailRuleLineView {
  readonly key: string;
  readonly title: string;
  readonly detail: string | null;
  readonly tone: "ok" | "attention";
}

const recordKey = (refs: unknown): string | null => {
  if (typeof refs !== "object" || refs === null || !("records" in refs)) return null;
  const records = refs.records;
  if (!Array.isArray(records)) return null;
  for (const record of records) {
    if (typeof record === "object" && record !== null && "key" in record) {
      const key = record.key;
      if (typeof key === "string" && key.trim() !== "") return key.trim();
    }
  }
  return null;
};

function happened(entry: Extract<AvalonMailRuleEntry, { kind: "mail" }>): string {
  const copy = AVALON_MAIL_RULES.happened;
  if (entry.conditionRetired === true) return AVALON_MAIL_RULES.heldRetired;
  if (entry.ruleChanged === true) return AVALON_MAIL_RULES.heldRuleChanged;
  if (entry.countedOnly === true) return AVALON_MAIL_RULES.countedOnly;
  if (entry.holdReason !== undefined && entry.holdReason !== null)
    return AVALON_MAIL_RULES.heldBecause[entry.holdReason];
  if (entry.state !== "woke") return copy[entry.state];
  if (entry.runOutcome !== undefined && entry.runOutcome !== null && entry.runOutcome !== "held")
    return AVALON_MAIL_RULES.ranAnd[entry.runOutcome];
  switch (entry.outcome) {
    case "draft":
      return copy.draft;
    case "task":
      return copy.task(recordKey(entry.refs));
    case "filed":
      return copy.filed(recordKey(entry.refs));
    case "nothing":
      return copy.nothing;
    default:
      return entry.settledAt === null ? copy.running : copy.ran;
  }
}

/** A rule's runs, newest first as the host sends them: what matched, when, and what happened. */
export function avalonMailRuleHistoryRows(
  entries: AvalonMailRuleHistory["entries"],
  options: { readonly now: number; readonly words?: AvalonMailRuleWords | undefined },
): ReadonlyArray<AvalonMailRuleLineView> {
  const words = options.words ?? {};
  return entries.map((entry): AvalonMailRuleLineView => {
    if (entry.kind === "gap")
      return {
        key: entry.arrivalId,
        title: avalonMailGapText(
          { ...entry, mailbox: entry.mailbox ?? AVALON_MAIL_RULES.gapMailbox },
          { zone: zoneOf(words), locale: words.locale },
        ),
        detail: null,
        tone: "attention",
      };
    return {
      // Run now runs a mail again, so one mail can have several rows.
      key: `${entry.arrivalId}:${entry.eventId ?? entry.state}`,
      title: entry.fromAddress ?? AVALON_MAIL_RULES.unknownSender,
      detail: [
        when(entry.receivedAt ?? entry.noticedAt, words),
        ...(entry.manual === true ? [AVALON_MAIL_RULES.runNow] : []),
        happened(entry),
      ].join(" · "),
      tone: entry.state.startsWith("held_") ? "attention" : "ok",
    };
  });
}

/** The 30-day preview: each mail that would have matched, and what would have happened. */
export function avalonMailRulePreviewView(
  preview: AvalonMailRulePreview,
  options: { readonly now: number; readonly words?: AvalonMailRuleWords | undefined },
): {
  readonly rows: ReadonlyArray<AvalonMailRuleLineView>;
  readonly empty: string | null;
  readonly note: string | null;
} {
  const words = options.words ?? {};
  const rows = preview.matches.map((one): AvalonMailRuleLineView => ({
    key: one.arrivalId,
    title: one.fromAddress ?? AVALON_MAIL_RULES.unknownSender,
    detail: [
      ...(one.receivedAt === null ? [] : [when(one.receivedAt, words)]),
      ...(one.subject === null || one.subject.trim() === "" ? [] : [one.subject.trim()]),
      AVALON_MAIL_RULES.wouldHave[one.state],
    ].join(" · "),
    tone: one.state === "match" ? "ok" : "attention",
  }));
  return {
    rows,
    empty: rows.length === 0 ? AVALON_MAIL_RULES.previewEmpty : null,
    note:
      preview.subjectCheckLimit === null
        ? null
        : preview.partial
          ? AVALON_MAIL_RULES.previewPartial
          : AVALON_MAIL_RULES.previewChecked,
  };
}

/**
 * What Run now answered, in the host's own sentence: "not yet" and "no match" ran nothing; any
 * other answer a later host gives means a run started.
 */
export function avalonMailRuleRunNowAnswer(result: AvalonMailRuleRunNow): {
  readonly text: string;
  readonly ran: boolean;
} {
  const status: string = result.status;
  const ran = status !== "no_match" && status !== "not_yet";
  const said = "message" in result ? (result.message ?? "").trim() : "";
  return {
    text: said !== "" ? said : ran ? AVALON_MAIL_RULES.runNowDone : AVALON_MAIL_RULES.runNowNothing,
    ran,
  };
}

/**
 * Where a line may break: after each `@`, and after each `.` inside a word, so an address or a
 * domain is never cut and never broken anywhere else. The pieces join back to the text.
 */
export function avalonMailRuleBreaks(text: string): ReadonlyArray<string> {
  return text.split(/(?<=@)|(?<=\.)(?=\S)/);
}

/** A typed monthly limit: a whole number from 1 to 1000, as the host takes it. */
export function avalonMailRuleLimitDraft(
  text: string,
): { readonly ok: true; readonly cap: number } | { readonly ok: false; readonly problem: string } {
  const flat = text.trim();
  const cap = /^\d{1,4}$/.test(flat) ? Number.parseInt(flat, 10) : Number.NaN;
  return cap >= 1 && cap <= 1000
    ? { ok: true, cap }
    : { ok: false, problem: AVALON_MAIL_RULES.limitInvalid };
}

/**
 * A new monthly limit: nothing is sent for a number out of range or the limit it has. The host's
 * answer is the rule as it now stands; a refusal leaves the old limit and says the host's reason.
 */
export async function avalonMailRuleSetLimitSend(input: {
  readonly rule: AvalonMailRule;
  readonly text: string;
  readonly online: () => boolean;
  readonly send: (
    input: AvalonMailRuleSetLimitInput,
  ) => Promise<AtomCommandResult<AvalonMailRule, unknown>>;
}): Promise<
  | { readonly ok: true; readonly rule: AvalonMailRule }
  | { readonly ok: false; readonly problem: string }
> {
  const draft = avalonMailRuleLimitDraft(input.text);
  if (!draft.ok) return draft;
  if (draft.cap === input.rule.monthlyCap) return { ok: true, rule: input.rule };
  const { orgId, ruleId } = input.rule;
  const sent = await avalonListSend({
    online: input.online,
    send: () => input.send({ orgId, ruleId, monthlyCap: draft.cap }),
  });
  return sent.ok
    ? { ok: true, rule: sent.value }
    : { ok: false, problem: sent.problem || AVALON_MAIL_RULES.limitFailed };
}

/**
 * Resume: the viewer's own direct chat with the lead (made the first time), then the rule turned
 * on with a fresh tap. The host makes whoever resumes it the setter and checks everything again.
 */
export async function avalonMailRuleResumeSend(input: {
  readonly rule: Pick<AvalonMailRule, "orgId" | "ruleId">;
  readonly agentId: AvalonMailRule["agentId"];
  readonly newId: () => string;
  readonly online: () => boolean;
  readonly openChat: (chat: {
    readonly orgId: AvalonMailRule["orgId"];
    readonly agentId: AvalonMailRule["agentId"];
  }) => Promise<AtomCommandResult<{ readonly chatId: AvalonMailRule["chatId"] }, unknown>>;
  readonly resume: (resume: {
    readonly orgId: AvalonMailRule["orgId"];
    readonly ruleId: string;
    readonly agentId: AvalonMailRule["agentId"];
    readonly chatId: AvalonMailRule["chatId"];
    readonly tapId: string;
  }) => Promise<AtomCommandResult<unknown, unknown>>;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly problem: string }> {
  const { orgId, ruleId } = input.rule;
  const chat = await avalonListSend({
    online: input.online,
    send: () => input.openChat({ orgId, agentId: input.agentId }),
  });
  if (!chat.ok) return { ok: false, problem: chat.problem || AVALON_MAIL_RULES.resumeFailed };
  const tapId = input.newId();
  const done = await avalonListSend({
    online: input.online,
    send: () =>
      input.resume({ orgId, ruleId, agentId: input.agentId, chatId: chat.value.chatId, tapId }),
  });
  return done.ok
    ? { ok: true }
    : { ok: false, problem: done.problem || AVALON_MAIL_RULES.resumeFailed };
}

/**
 * After a Pause, Resume, Remove or new limit: busy under `key` while it runs, then the list read
 * again (rules aren't pushed), and on failure the host's reason or `failed`. True when it was done.
 */
export async function avalonMailRuleSettle(input: {
  readonly key: string;
  readonly failed: string;
  readonly send: () => Promise<
    { readonly ok: true } | { readonly ok: false; readonly problem: string }
  >;
  readonly setBusy: (key: string | null) => void;
  readonly setProblem: (problem: string | null) => void;
  readonly reload: () => void;
}): Promise<boolean> {
  input.setBusy(input.key);
  input.setProblem(null);
  const outcome = await input.send();
  input.setBusy(null);
  input.reload();
  if (!outcome.ok) input.setProblem(outcome.problem || input.failed);
  return outcome.ok;
}

export type AvalonMailRuleCardAction = (typeof AVALON_MAIL_RULE_CARD_ACTIONS)[number];

const AVALON_MAIL_RULE_CARD = {
  eyebrow: "Mail rule",
  turnOn: "Turn on",
  notNow: "Not now",
  on: (at: string) => `Turned on ${at}.`,
  onBy: (who: string, at: string | null) =>
    at === null ? `Turned on by ${who}.` : `Turned on by ${who} ${at}.`,
  removed: (at: string | null) =>
    at === null ? "Removed, so it no longer runs." : `Removed ${at}, so it no longer runs.`,
  dismissed: (at: string) => `Not now was tapped ${at}, so nothing was turned on.`,
  expired: "This card expired, so nothing was turned on. Ask the agent for a new one.",
  closed: "This card closed, so nothing was turned on.",
  replaced: "A newer card replaced this one, so nothing was turned on.",
} as const;

/** A lead's proposed mail rule in chat, exactly as the host sealed it. */
export interface AvalonMailRuleCardView {
  readonly orgId: AvalonWidget["orgId"];
  readonly widgetId: AvalonWidget["widgetId"];
  readonly revision: number;
  readonly connectionId: string;
  readonly eyebrow: string;
  /** What it matches, with the host's ASCII spelling beside any sender that differs. */
  readonly title: string;
  readonly facts: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly whatLabel: string;
  /** The lead's instruction whole: never shortened, its line breaks kept. */
  readonly what: string;
  /** What became of it; null while it is open. */
  readonly status: string | null;
  /** Empty unless it is open and this viewer may answer it; the host decides in any case. */
  readonly actions: ReadonlyArray<{
    readonly id: AvalonMailRuleCardAction;
    readonly label: string;
    readonly kind: "yes" | "no";
  }>;
  readonly accessibilityLabel: string;
}

const decodeMailRuleCard = Schema.decodeUnknownOption(AvalonMailRuleCardState);

// A model or an outsider chose these words: a character that draws nothing, or turns the text
// around it, is shown by its code instead.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const visible = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(HIDDEN, (char) =>
      char === "\n" || char === "\t"
        ? char
        : `[U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}]`,
    );

/** The proposal card's view; null when its state can't be read. */
export function avalonMailRuleCardView(
  widget: AvalonWidget,
  options: {
    readonly nowMs: number;
    /** The viewer may only read this chat. The card is in its asker's own chat: the host decides. */
    readonly readOnly?: boolean | undefined;
    /** The reader, so a card they turned on reads "by you". */
    readonly viewerPersonId?: AvalonPersonId | null | undefined;
    readonly words?: AvalonMailRuleWords | undefined;
  },
): AvalonMailRuleCardView | null {
  const decoded = decodeMailRuleCard(widget.state);
  if (Option.isNone(decoded)) return null;
  const card = decoded.value;
  const copy = AVALON_MAIL_RULE_CARD;
  const words = options.words ?? {};
  const closedAt = widget.closedAt === null ? null : Date.parse(widget.closedAt);
  const settledAt = closedAt === null || Number.isNaN(closedAt) ? null : when(closedAt, words);
  const proposed = card.decision.status === "proposed";
  const open = proposed && closedAt === null && options.nowMs < card.expiresAt;
  const turnedOnBy =
    card.decision.status === "on" && card.decision.by !== undefined
      ? card.decision.by.personId === options.viewerPersonId
        ? "you"
        : visible(card.decision.by.name)
      : null;
  const removedAt =
    card.decision.status === "on" && card.decision.removedAt !== undefined
      ? Date.parse(card.decision.removedAt)
      : null;
  const turnedOn =
    turnedOnBy === null
      ? settledAt === null
        ? "Turned on."
        : copy.on(settledAt)
      : copy.onBy(turnedOnBy, settledAt);
  const status =
    card.decision.status === "on"
      ? removedAt === null
        ? turnedOn
        : `${turnedOn} ${copy.removed(Number.isNaN(removedAt) ? null : when(removedAt, words))}`
      : card.decision.status === "dismissed"
        ? settledAt === null
          ? "Not now was tapped, so nothing was turned on."
          : copy.dismissed(settledAt)
        : card.decision.status === "replaced"
          ? copy.replaced
          : closedAt !== null
            ? copy.closed
            : open
              ? null
              : copy.expired;
  const match = {
    ...card.match,
    from: card.match.from.map((sender) =>
      sender.address !== undefined
        ? { address: visible(sender.address) }
        : { domain: visible(sender.domain) },
    ),
    subjectHas: card.match.subjectHas.map(visible),
  };
  const title = avalonMailRuleMatchLine(match, card.fromAscii.map(visible));
  const labels = AVALON_MAIL_RULES.facts;
  const facts = [
    { label: labels.mailbox, value: visible(card.mailbox.label) },
    { label: labels.lead, value: visible(card.lead.name) },
    // A card proposed while the host switched limits off names no cap, since none would hold.
    ...(card.limitsOn === false
      ? []
      : [{ label: labels.limit, value: AVALON_MAIL_RULES.capLine(card.monthlyCap) }]),
  ];
  const what = visible(card.what);
  const answers = open && options.readOnly !== true;
  return {
    orgId: widget.orgId,
    widgetId: widget.widgetId,
    revision: widget.revision,
    connectionId: card.mailbox.connectionId,
    eyebrow: copy.eyebrow,
    title,
    facts,
    whatLabel: AVALON_MAIL_RULES.pageWhat,
    what,
    status,
    actions: answers
      ? [
          { id: "turn_on", label: copy.turnOn, kind: "yes" },
          { id: "not_now", label: copy.notNow, kind: "no" },
        ]
      : [],
    accessibilityLabel: avalonSentences([
      `${copy.eyebrow}: ${title}`,
      ...facts.map((fact) => `${fact.label}: ${fact.value}`),
      `${AVALON_MAIL_RULES.pageWhat}: ${what.replace(/\s+/g, " ")}`,
      status,
    ]),
  };
}

/** The Settings rule lists that show a rule this card turned on: its mailbox's, and the company's. */
export const avalonMailRuleListsAfterTurnOn = (
  card: Pick<AvalonMailRuleCardView, "orgId" | "connectionId">,
): ReadonlyArray<AvalonMailRulesListInput> => [
  { orgId: card.orgId, connectionId: card.connectionId },
  { orgId: card.orgId },
];

/**
 * The card's taps through the shared action queue: a double tap posts once, and a retry after a
 * dropped send reuses its id. A refusal shows the host's own sentence; one that says the card is
 * behind keeps the buttons held until its newer revision arrives.
 */
export function createAvalonMailRuleCardActions(options: {
  readonly post: (
    input: AvalonWidgetsActInput,
  ) => Promise<{ readonly ok: true } | { readonly ok: false; readonly cause: unknown }>;
  readonly newId: () => string;
  /** After Turn on is taken: read the Settings lists again (`avalonMailRuleListsAfterTurnOn`). */
  readonly onTurnedOn: () => void;
}) {
  const queue = createAvalonCardActions<
    Pick<AvalonMailRuleCardView, "widgetId" | "revision">,
    AvalonMailRuleCardAction
  >({
    post: options.post,
    newId: options.newId,
    toInput: (card, actionId, clientActionId) => ({
      widgetId: card.widgetId,
      revision: card.revision,
      actionId,
      clientActionId,
    }),
    failureNotice: avalonChoiceFailureNotice,
  });
  return async (
    card: Pick<AvalonMailRuleCardView, "widgetId" | "revision">,
    actionId: AvalonMailRuleCardAction,
    onStart?: () => void,
  ): Promise<AvalonCardStatus | null> => {
    const outcome = await queue(card, actionId, onStart);
    if (outcome.status === "ignored") return null;
    if (outcome.status === "failed")
      return { revision: card.revision, notice: outcome.notice, holding: outcome.behind === true };
    if (actionId === "turn_on") options.onTurnedOn();
    return { revision: card.revision, notice: null, holding: true };
  };
}

/** Stands in for a read the viewer may not make, so no request goes out. */
export const AVALON_MAIL_RULES_IDLE: Atom.Atom<
  AsyncResult.AsyncResult<{ readonly rules: ReadonlyArray<AvalonMailRule> }, unknown>
> = Atom.make(AsyncResult.initial());
export const AVALON_MAIL_RULE_HISTORY_IDLE: Atom.Atom<
  AsyncResult.AsyncResult<AvalonMailRuleHistory, unknown>
> = Atom.make(AsyncResult.initial());
