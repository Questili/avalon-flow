import { STORED_ID } from "./avalonStoredIds.ts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  MessageId,
  NodeId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";
import { avalonEntityId } from "./avalonSchemas.ts";
import { AVALON_BILLS_PER_TURN, AvalonBillBox } from "./avalonBills.ts";
import {
  AvalonAgentId,
  AvalonAskId,
  AvalonAuthor,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonReactionEmoji,
  AvalonRoleTags,
  AvalonStillRunning,
  AvalonWakeupId,
  AvalonWidgetId,
} from "./avalonChat.ts";
import { AvalonCountryCode } from "./avalonFinance.ts";
import { AvalonCurrency, AvalonDayShape, AvalonFourDigitDay } from "./avalonMoney.ts";
import { TimeOfDay, TimeZone } from "./avalonTime.ts";
import {
  AvalonRecordId,
  AvalonRecordKey,
  AvalonRecordState,
  AvalonWorkPrincipal,
} from "./avalonWork.ts";
import { ModelSelection } from "./modelSelection.ts";
import { ScheduledTaskWebhookDeliveryId } from "./scheduledTask.ts";

export const AvalonEventId = avalonEntityId("AvalonEventId");
export type AvalonEventId = typeof AvalonEventId.Type;
export const AvalonWorkerId = avalonEntityId("AvalonWorkerId");
export type AvalonWorkerId = typeof AvalonWorkerId.Type;
export const AvalonMemoryItemId = avalonEntityId("AvalonMemoryItemId");
export type AvalonMemoryItemId = typeof AvalonMemoryItemId.Type;

export const CanonicalUtcTimestamp = Schema.String.check(
  Schema.makeFilter(
    (value) => {
      return Option.exists(
        DateTime.make(value),
        (dateTime) => DateTime.formatIso(dateTime) === value,
      );
    },
    { expected: "a canonical UTC timestamp (YYYY-MM-DDTHH:mm:ss.sssZ)" },
  ),
).pipe(Schema.decodeTo(Schema.DateTimeUtcFromString));

export const AvalonLeadRoutine = Schema.Literals([
  "morning_brief",
  "evening_summary",
  "owner_check",
]);
export type AvalonLeadRoutine = typeof AvalonLeadRoutine.Type;

export const AvalonLevel = Schema.Literals(["L0", "L1", "L2", "L3"]);
export type AvalonLevel = typeof AvalonLevel.Type;
export const AvalonLead = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  name: TrimmedNonEmptyString,
  level: AvalonLevel,
  levelSince: CanonicalUtcTimestamp,
  threadId: Schema.NullOr(ThreadId),
  model: ModelSelection,
  workerProjects: Schema.Array(ProjectId),
  ownerChatId: AvalonChatId,
});
export type AvalonLead = typeof AvalonLead.Type;

/** A lead's domain as a short slug, such as `engineering`, `growth` or `chief-of-staff`. */
export const AvalonLeadDomain = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,39}$/));
export type AvalonLeadDomain = typeof AvalonLeadDomain.Type;
/** What the lead is for, in the owner's words; it is added to every wake-up's prompt. */
export const AvalonLeadCharter = Schema.String.check(Schema.isMaxLength(1_000));
export type AvalonLeadCharter = typeof AvalonLeadCharter.Type;

/** A domain that sells: its agent's prompt carries the sales rules, and it may keep What we sell. */
export const isAvalonSalesDomain = (domain: string) =>
  /^(growth|sales|business|marketing)/.test(domain);
/** The selling seats as owners name them, kept first so no company's keeper moves to another. */
const AVALON_SALES_DOMAINS: ReadonlyArray<string> = ["growth", "sales", "business-development"];
/**
 * The agent that keeps What we sell: a selling seat's, else the Chief of staff's, else any. By
 * id, so the host and every client pick the same one whatever order they hold leads in.
 */
export const avalonSalesLead = <L extends { readonly agentId: string; readonly domain: string }>(
  leads: ReadonlyArray<L>,
): L | undefined => {
  const byId = [...leads].sort((a, b) =>
    a.agentId < b.agentId ? -1 : a.agentId > b.agentId ? 1 : 0,
  );
  return (
    byId.find((lead) => AVALON_SALES_DOMAINS.includes(lead.domain)) ??
    byId.find((lead) => isAvalonSalesDomain(lead.domain)) ??
    byId.find((lead) => lead.domain === "chief-of-staff") ??
    byId[0]
  );
};

/** The areas Avalon has a ready-made character for; any other area starts on a plain one. */
export const AVALON_CHARACTER_SEATS = [
  "chief-of-staff",
  "engineering",
  "social",
  "finance",
  "growth",
] as const;
export type AvalonCharacterSeat = (typeof AVALON_CHARACTER_SEATS)[number];
const AVALON_CHARACTER_SEAT_ALIASES: Readonly<Record<string, AvalonCharacterSeat>> = {
  tech: "engineering",
  "tech-lead": "engineering",
  marketing: "growth",
  content: "social",
  sales: "growth",
  "sales-and-marketing": "growth",
  "business-development": "growth",
  chief: "chief-of-staff",
};
/** The ready-made seat an area takes, its own or the one people commonly mean by it; else null. */
export const avalonCharacterSeat = (domain: string): AvalonCharacterSeat | null =>
  AVALON_CHARACTER_SEATS.find((seat) => seat === domain) ??
  (Object.hasOwn(AVALON_CHARACTER_SEAT_ALIASES, domain)
    ? AVALON_CHARACTER_SEAT_ALIASES[domain]!
    : null);

/** What teammates see about a lead: a line or two the owner writes, shown to people it may talk to. */
export const AvalonLeadIntro = Schema.String.check(Schema.isMaxLength(200));
export type AvalonLeadIntro = typeof AvalonLeadIntro.Type;

export const AvalonLeadCreateInput = Schema.Struct({
  orgId: AvalonOrgId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  domain: AvalonLeadDomain,
  charter: AvalonLeadCharter,
  intro: Schema.optional(AvalonLeadIntro),
  // Omitted: the company default, else the org's first live lead's model.
  model: Schema.optional(ModelSelection),
  workerProjects: Schema.optional(Schema.Array(ProjectId)),
});
export type AvalonLeadCreateInput = typeof AvalonLeadCreateInput.Type;
export const AvalonLeadCreated = Schema.Struct({
  // `existing`: the creator already has a live lead with this name and domain; nothing changed.
  outcome: Schema.Literals(["created", "existing"]),
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  name: TrimmedNonEmptyString,
  domain: AvalonLeadDomain,
  level: AvalonLevel,
  ownerChatId: AvalonChatId,
  createdByPersonId: AvalonPersonId,
});
export type AvalonLeadCreated = typeof AvalonLeadCreated.Type;

/** Something a lead has in hand, in the owner's terms. Titles are text to show, never markup. */
export const AvalonLeadTracking = Schema.Struct({
  // work: an open Work entry the lead owns (key and state set), or a coding task running now. reminder: it will remind. follow_up: it will start, ask or
  // chase when due. scheduled: a recurring task.
  kind: Schema.Literals(["work", "reminder", "follow_up", "scheduled"]),
  title: Schema.String.check(Schema.isMaxLength(280)),
  // When it is due; absent for work under way and for scheduled tasks.
  dueAt: Schema.optional(Schema.toEncoded(CanonicalUtcTimestamp)),
  // A due day with no time: `dueAt` is that day's end where the owner is. Absent from older hosts.
  dueAllDay: Schema.optional(Schema.Boolean),
  chatId: Schema.NullOr(AvalonChatId),
  // Work entries only: the entry's key and state, so a row opens its entry.
  key: Schema.optional(AvalonRecordKey),
  state: Schema.optional(AvalonRecordState),
  // A waiting Work entry: who it waits on. Absent from older hosts.
  waitingOn: Schema.optional(AvalonWorkPrincipal),
});
export type AvalonLeadTracking = typeof AvalonLeadTracking.Type;
export const AVALON_LEAD_TRACKING_CAP = 20;

/** A lead as its owner sees it: who it is, what it is for and what it has in hand. */
export const AvalonLeadProfile = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  name: TrimmedNonEmptyString,
  domain: AvalonLeadDomain,
  charter: AvalonLeadCharter,
  // Absent from a host that predates it; empty when the owner wrote none.
  intro: Schema.optional(AvalonLeadIntro),
  // Absent from a host that predates them.
  roleTags: Schema.optional(AvalonRoleTags),
  // The model it thinks with, as the provider names it.
  model: TrimmedNonEmptyString,
  // The owner's direct chat with it.
  ownerChatId: AvalonChatId,
  // It is on a turn right now.
  working: Schema.Boolean,
  // Soonest first after work under way, at most AVALON_LEAD_TRACKING_CAP.
  tracking: Schema.Array(AvalonLeadTracking),
  // Present only while the owner has it paused: nothing new wakes it until resumed.
  paused: Schema.optional(Schema.Struct({ at: Schema.toEncoded(CanonicalUtcTimestamp) })),
  // Present only for a retired one: when, and who retired it (null for the host's command).
  retired: Schema.optional(
    Schema.Struct({
      at: Schema.toEncoded(CanonicalUtcTimestamp),
      byPersonId: Schema.NullOr(AvalonPersonId),
    }),
  ),
});
export type AvalonLeadProfile = typeof AvalonLeadProfile.Type;
// includeRetired: the owner's retired ones too, after the live ones. Teammates never get them.
export const AvalonLeadsListInput = Schema.Struct({
  orgId: AvalonOrgId,
  includeRetired: Schema.optional(Schema.Boolean),
});
export type AvalonLeadsListInput = typeof AvalonLeadsListInput.Type;
/**
 * Someone else's lead the viewer may message: who it is and what its owner says it does. Nothing
 * of its domain, charter, model or work.
 */
export const AvalonLeadContact = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  name: TrimmedNonEmptyString,
  intro: AvalonLeadIntro,
  // The viewer's own direct chat with it.
  chatId: AvalonChatId,
  // Who runs the workspace and so can see the chat. Older hosts leave it out.
  ownerName: Schema.optional(TrimmedNonEmptyString),
});
export type AvalonLeadContact = typeof AvalonLeadContact.Type;
/** A live agent the viewer may message, chat or not yet: what the new-chat picker lists. */
export const AvalonLeadMessageable = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  name: TrimmedNonEmptyString,
  intro: AvalonLeadIntro,
  // Who runs the workspace and so can see the viewer's chat with it.
  ownerName: TrimmedNonEmptyString,
});
export type AvalonLeadMessageable = typeof AvalonLeadMessageable.Type;
export const AvalonLeadsListResult = Schema.Struct({
  leads: Schema.Array(AvalonLeadProfile),
  contacts: Schema.optional(Schema.Array(AvalonLeadContact)),
  // Older hosts leave it out.
  messageable: Schema.optional(Schema.Array(AvalonLeadMessageable)),
  // The agent every teammate may message; null when off. Older hosts leave it out.
  teamAgentId: Schema.optional(Schema.NullOr(AvalonAgentId)),
  // The company chat while it is on, and who answers there by default. Older hosts leave it out.
  companyChat: Schema.optional(
    Schema.NullOr(
      Schema.Struct({ chatId: AvalonChatId, leadAgentId: Schema.NullOr(AvalonAgentId) }),
    ),
  ),
});
export type AvalonLeadsListResult = typeof AvalonLeadsListResult.Type;
/** Omitted fields stay as they are. */
export const AvalonLeadUpdateInput = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  name: Schema.optional(AvalonLeadCreateInput.fields.name),
  domain: Schema.optional(AvalonLeadDomain),
  charter: Schema.optional(AvalonLeadCharter),
  intro: Schema.optional(AvalonLeadIntro),
  roleTags: Schema.optional(AvalonRoleTags),
  // Claude only; the next turn runs on it.
  model: Schema.optional(ModelSelection),
});
export type AvalonLeadUpdateInput = typeof AvalonLeadUpdateInput.Type;

/**
 * One change an agent made to a record, as its history keeps it. `undo` is whether Avalon can put
 * back what it replaced now: never once a later change is in the way (`since`), nor for a change
 * Avalon can't reverse on its own (list details, amounts, a doc's text).
 */
export const AvalonAgentChange = Schema.Struct({
  seq: PositiveInt,
  at: IsoDateTime,
  key: AvalonRecordKey,
  title: Schema.String,
  registerId: Schema.String,
  kind: Schema.Literals(["created", "updated", "linked"]),
  fields: Schema.Array(
    Schema.Struct({
      field: Schema.String,
      from: Schema.NullOr(Schema.String),
      to: Schema.NullOr(Schema.String),
    }),
  ),
  undo: Schema.Boolean,
  /**
   * A later change, by anyone, stands in the way of Undo: one to the same field, or for an add any
   * change at all. Never for a link, which goes back on its own while it is there.
   */
  since: Schema.Boolean,
  /** The change after it put back what this one replaced; for a link, the link is gone. */
  undone: Schema.optional(Schema.Boolean),
  /** An entry linked to another: that other end, or null when this viewer can't see it. */
  linkedTo: Schema.optional(
    Schema.NullOr(Schema.Struct({ key: AvalonRecordKey, title: Schema.String })),
  ),
  /** An add whose only later changes are links. */
  linkedSince: Schema.optional(Schema.Boolean),
  /** The clients and projects its fields name by key, with titles: only those this viewer sees. */
  named: Schema.optional(
    Schema.Array(Schema.Struct({ key: AvalonRecordKey, title: Schema.String })),
  ),
});
export type AvalonAgentChange = typeof AvalonAgentChange.Type;
export const AvalonAgentPageInput = Schema.Struct({ orgId: AvalonOrgId, agentId: AvalonAgentId });
export type AvalonAgentPageInput = typeof AvalonAgentPageInput.Type;
/**
 * Everything owner-level people see about one agent on its page. Teammates never get it: theirs
 * is the contact card.
 */
export const AvalonAgentPage = Schema.Struct({
  profile: AvalonLeadProfile,
  // What the owner chose, and what its turns run on now; they differ when a choice is unavailable.
  model: ModelSelection,
  runsOn: ModelSelection,
  // Why it runs on something else, in the owner's words; null when it runs on its own choice.
  modelNote: Schema.NullOr(Schema.String),
  // Its whole character now, Avalon's part then the owner's; `key` is the owner's part's doc. Null
  // before Avalon has given it one.
  character: Schema.NullOr(Schema.Struct({ key: AvalonRecordKey, body: Schema.String })),
  // Avalon's part, as the running release ships it; null when the agent's area has none. Absent
  // from older hosts.
  avalonCharacter: Schema.optional(Schema.NullOr(Schema.String)),
  // The owner's own part, which wins where the two differ; "" when he has written none. Absent
  // from older hosts.
  ownCharacter: Schema.optional(Schema.String),
  teamAgent: Schema.Boolean,
  // This month's turns and tokens, by the owner's calendar.
  usedThisMonth: Schema.Struct({ turns: NonNegativeInt, tokens: NonNegativeInt }),
  // The quiet hours its unprompted messages wait out: the company's.
  quietHours: Schema.Struct({ from: TimeOfDay, to: TimeOfDay }),
  // Outside accounts its owner-only turns may use; every agent reaches the same ones.
  connections: Schema.Array(
    Schema.Struct({
      label: Schema.String,
      account: Schema.NullOr(Schema.String),
      paused: Schema.Boolean,
    }),
  ),
  // Live playbooks, which every agent follows.
  playbooks: Schema.Array(Schema.Struct({ key: AvalonRecordKey, title: Schema.String })),
  // Its last record changes, newest first; absent from older hosts.
  changed: Schema.optional(Schema.Array(AvalonAgentChange)),
});
export type AvalonAgentPage = typeof AvalonAgentPage.Type;
/** Puts back what one of the agent's changes replaced (`AvalonAgentChange.undo`). */
export const AvalonAgentUndoChangeInput = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  seq: PositiveInt,
});
export type AvalonAgentUndoChangeInput = typeof AvalonAgentUndoChangeInput.Type;
/**
 * The owner's part of one agent's character, written over the old as a version its history keeps;
 * empty clears it.
 */
export const AvalonAgentCharacterSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  body: TrimmedString.check(Schema.isMaxLength(20_000)),
});
export type AvalonAgentCharacterSetInput = typeof AvalonAgentCharacterSetInput.Type;
/** The longest a person's own instructions for one agent may be; the host says so in words. */
export const AVALON_AGENT_INSTRUCTIONS_MAX = 2000;
/**
 * One person's own instructions for one agent, on top of its character, read only in turns that
 * are theirs alone; "" when they have none. Only that person reads or writes them.
 */
export const AvalonAgentInstructions = Schema.Struct({
  agentId: AvalonAgentId,
  body: Schema.String,
});
export type AvalonAgentInstructions = typeof AvalonAgentInstructions.Type;
/** "" clears them. */
export const AvalonAgentInstructionsSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  body: TrimmedString.check(Schema.isMaxLength(20_000)),
});
export type AvalonAgentInstructionsSetInput = typeof AvalonAgentInstructionsSetInput.Type;
export const AvalonAgentInstructionsAppendLineInput = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  line: TrimmedString.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(AVALON_AGENT_INSTRUCTIONS_MAX),
    Schema.isPattern(/^[^\r\n]+$/),
  ),
});
export type AvalonAgentInstructionsAppendLineInput =
  typeof AvalonAgentInstructionsAppendLineInput.Type;
export const AvalonAgentDefaultsInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonAgentDefaultsInput = typeof AvalonAgentDefaultsInput.Type;
/**
 * The model new agents start on: the owner's choice, else the first live agent's (`chosen` false);
 * null when there is neither.
 */
export const AvalonAgentDefaults = Schema.Struct({
  orgId: AvalonOrgId,
  model: Schema.NullOr(ModelSelection),
  chosen: Schema.Boolean,
});
export type AvalonAgentDefaults = typeof AvalonAgentDefaults.Type;
export const AvalonAgentDefaultsSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  model: ModelSelection,
});
export type AvalonAgentDefaultsSetInput = typeof AvalonAgentDefaultsSetInput.Type;
/** Retire or restore one agent. Both are idempotent and answer with its profile. */
export const AvalonLeadRetireInput = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  // Retiring the team agent: the active agent teammates talk to instead. Restore ignores it.
  nextTeamAgentId: Schema.optional(AvalonAgentId),
});
export type AvalonLeadRetireInput = typeof AvalonLeadRetireInput.Type;

/** Who besides its owner may message a lead. Only the lead's owner reads or changes it. */
export const AvalonLeadAccessInput = Schema.Struct({ orgId: AvalonOrgId, agentId: AvalonAgentId });
export type AvalonLeadAccessInput = typeof AvalonLeadAccessInput.Type;
export const AvalonLeadAccessChangeInput = Schema.Struct({
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  personId: AvalonPersonId,
});
export type AvalonLeadAccessChangeInput = typeof AvalonLeadAccessChangeInput.Type;
export const AvalonLeadAccessResult = Schema.Struct({
  /** The team agent: everyone in the company may message it, whoever `people` names. */
  everyone: Schema.optional(Schema.Boolean),
  people: Schema.Array(
    Schema.Struct({
      personId: AvalonPersonId,
      displayName: TrimmedNonEmptyString,
      since: Schema.toEncoded(CanonicalUtcTimestamp),
      /** Owners: they message every agent, row or not. An older server leaves it out. */
      ownerLevel: Schema.optional(Schema.Boolean),
    }),
  ),
});
export type AvalonLeadAccessResult = typeof AvalonLeadAccessResult.Type;

/** Either side of a pair the owner may restrict: a person, or an agent paired with a person. */
export const AvalonReachParty = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("person"), personId: AvalonPersonId }),
  Schema.Struct({ kind: Schema.Literal("agent"), agentId: AvalonAgentId }),
]);
export type AvalonReachParty = typeof AvalonReachParty.Type;
/** Everyone may message everyone but the pairs listed. Owners and co-owners read and set them. */
export const AvalonReachListInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonReachListInput = typeof AvalonReachListInput.Type;
export const AvalonReachListResult = Schema.Struct({
  limits: Schema.Array(
    Schema.Struct({
      one: AvalonReachParty,
      other: AvalonReachParty,
      setBy: AvalonPersonId,
      setAt: Schema.toEncoded(CanonicalUtcTimestamp),
      /** Groups both are in: a restriction doesn't take either out of one. An older server leaves it out. */
      groups: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
    }),
  ),
  /** The people still in the company who aren't owners or co-owners: who can be restricted. */
  restrictable: Schema.Array(AvalonPersonId),
});
export type AvalonReachListResult = typeof AvalonReachListResult.Type;
/** Restricts a pair both ways, or lifts it. Owners and co-owners are never restricted. */
export const AvalonReachSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  a: AvalonReachParty,
  b: AvalonReachParty,
  restricted: Schema.Boolean,
});
export type AvalonReachSetInput = typeof AvalonReachSetInput.Type;

export const MemoryItemKind = Schema.Literals([
  "objective",
  "commitment",
  "deferral",
  "decision",
  "person",
  "claim",
  // One client's lasting nature and dynamic with us, linked `client:<key>`.
  "relationship",
]);
export type MemoryItemKind = typeof MemoryItemKind.Type;
export const MemoryTrust = Schema.Literals(["owner", "member", "external", "agent"]);
export type MemoryTrust = typeof MemoryTrust.Type;
export const GithubRepoSlug = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/),
);
/** A memory item's GitHub condition, such as "when this PR merges". */
export const MemoryItemCondition = Schema.Struct({
  event: TrimmedNonEmptyString,
  action: TrimmedNonEmptyString,
  merged: Schema.optional(Schema.Boolean),
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  repo: Schema.optional(GithubRepoSlug),
});
export type MemoryItemCondition = typeof MemoryItemCondition.Type;
/** A scheduled task's repeat: an owner-local time on the listed weekdays (0 is Sunday). */
export const MemoryItemEvery = Schema.Struct({
  at: TimeOfDay,
  days: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(7),
  ),
});
export type MemoryItemEvery = typeof MemoryItemEvery.Type;
const MemoryItemSharedBy = Schema.Struct({ person: AvalonPersonId, at: Schema.String });
const MemoryItemSharedFrom = Schema.Struct({
  person: AvalonPersonId,
  chat: AvalonChatId,
  // The person's and the chat's names when it was said, for the owner's index.
  name: Schema.String,
  chat_name: Schema.String,
});
export const MemoryItemFrontMatter = Schema.Struct({
  id: AvalonMemoryItemId,
  kind: MemoryItemKind,
  title: Schema.String,
  status: Schema.Literals(["open", "done", "cancelled", "superseded"]),
  due: Schema.NullOr(Schema.String),
  what: Schema.optional(Schema.String),
  chat: Schema.optional(AvalonChatId),
  source_event: Schema.optional(AvalonEventId),
  on_due: Schema.optional(Schema.Literals(["remind", "start", "ask", "chase"])),
  on: Schema.optional(MemoryItemCondition),
  // Set on a deferral that repeats: a scheduled task, written only by avalon_schedule.
  every: Schema.optional(MemoryItemEvery),
  owner: Schema.optional(TrimmedNonEmptyString),
  tz: Schema.optional(
    Schema.UndefinedOr(TimeZone).pipe(Schema.catchDecoding(() => Effect.succeedSome(undefined))),
  ),
  quiet_hours: Schema.optional(
    Schema.UndefinedOr(Schema.Struct({ from: TimeOfDay, to: TimeOfDay })).pipe(
      Schema.catchDecoding(() => Effect.succeedSome(undefined)),
    ),
  ),
  recorded_at: Schema.String,
  valid_from: Schema.String,
  invalid_at: Schema.NullOr(Schema.String),
  superseded_by: Schema.NullOr(AvalonMemoryItemId),
  review_by: Schema.NullOr(Schema.String),
  source: Schema.String,
  said_by: TrimmedNonEmptyString,
  trust: MemoryTrust,
  // The person's exact words, checked to be in the cited message when written; nothing checks
  // that they bear the item out. Server-written; absent before quotes and on unworded events.
  quote: Schema.optional(Schema.String),
  links: Schema.Array(Schema.String),
  sender_mail_voice: Schema.optional(Schema.Boolean),
  // Whether only the owner's own turns may see the item. Absent on an item nobody has labelled
  // yet, which reads as sensitive.
  sensitive: Schema.optional(Schema.Boolean),
  // Who let the team know a once-sensitive item, and when. Server-written.
  shared_by: Schema.optional(MemoryItemSharedBy),
  // Set on an item saved in a chat other people read: who said it and where. Server-written.
  shared_from: Schema.optional(MemoryItemSharedFrom),
  // A reminder set for the chat it was asked in (not someone's own): it fires there. Server-written.
  for_chat: Schema.optional(Schema.Literal(true)),
  // Saved in a turn that read this person's own mailbox: only a turn that is theirs alone sees
  // it, never the owner's memory, index or the team. Server-written.
  private_to: Schema.optional(AvalonPersonId),
});
export type MemoryItemFrontMatter = typeof MemoryItemFrontMatter.Type;

export const MemoryItemHead = Schema.Struct({
  ...MemoryItemFrontMatter.fields,
  orgId: AvalonOrgId,
  path: TrimmedNonEmptyString,
});
export type MemoryItemHead = typeof MemoryItemHead.Type;

/**
 * Who asked for a shared chat's own reminder or routine: set only on those, which fire back into
 * the chat. `left` once they left the company. Only they, the owner and co-owners change it.
 */
export const AvalonCardAsker = Schema.Struct({
  personId: AvalonPersonId,
  name: Schema.String,
  left: Schema.optional(Schema.Literal(true)),
});
export type AvalonCardAsker = typeof AvalonCardAsker.Type;
/** What a deferral card's [Start now] is refused with while the agent it asks is paused. */
export const AVALON_AGENT_PAUSED_REFUSAL_END = " is paused. Resume it, then start this.";
export const avalonAgentPausedRefusal = (agent: string) =>
  `${agent}${AVALON_AGENT_PAUSED_REFUSAL_END}`;
/** What a tap on a shared chat's reminder or routine by anyone else is refused with. */
export const AVALON_ASKER_ONLY_REFUSAL =
  "Only the person who asked for it or an owner can change this.";
/** The host's refusal of Start again to anyone but its setter, its stopper, or the owner level in its chat. */
export const AVALON_START_AGAIN_REFUSAL =
  "Only the person who set it or stopped it, or an owner in its chat, can start it again.";
/** Start again refused because its setter has left the company: it can't run for them. */
export const AVALON_SETTER_LEFT_REFUSAL =
  "The person who set this has left, so no one can start it again.";
/** Start again refused to someone who doesn't work with the agent it runs with. */
export const AVALON_START_AGAIN_REACH_REFUSAL =
  "You can't start this again: it runs with an agent you don't work with.";

export const AvalonDeferralCard = Schema.Struct({
  itemId: AvalonMemoryItemId,
  title: Schema.String,
  dueAt: Schema.toEncoded(CanonicalUtcTimestamp),
  onDue: Schema.Literals(["remind", "start", "ask", "chase"]),
  text: Schema.String,
  note: Schema.optional(Schema.String),
  lateSince: Schema.optional(Schema.toEncoded(CanonicalUtcTimestamp)),
  closed: Schema.optional(Schema.Literals(["cancelled", "undone", "started", "done"])),
  // Absent on the confirm card; heads_up and asked are decisions; started is done.
  phase: Schema.optional(Schema.Literals(["heads_up", "asked", "started"])),
  graceEndsAt: Schema.optional(Schema.toEncoded(CanonicalUtcTimestamp)),
  askedBy: Schema.optional(AvalonCardAsker),
  /**
   * The taps the host takes on this card now (`AVALON_DEFERRAL_CARD_ACTIONS` ids), for whoever may
   * act on it. Plain strings, so a later action never fails an older client's decode.
   */
  actions: Schema.optional(Schema.Array(Schema.String)),
  /** The agent a decision card's [Start now] asks to start it, by name. */
  agent: Schema.optional(Schema.String),
});
export type AvalonDeferralCard = typeof AvalonDeferralCard.Type;

/** What a deferral card's buttons post as `actionId`, each with the item id as `value`. */
export const AVALON_DEFERRAL_CARD_ACTIONS = [
  "undo",
  "change",
  "remind",
  "start_now",
  "monday",
  "cancel",
  "start_again",
] as const;
export type AvalonDeferralCardAction = (typeof AVALON_DEFERRAL_CARD_ACTIONS)[number];

export const avalonDeferralWidgetId = (orgId: string, itemId: string) =>
  `deferral:${orgId}:${itemId}`;

/** The item a deferral card's widget id names, or null for any other widget. */
export function avalonDeferralItemIdFromWidgetId(orgId: string, widgetId: string): string | null {
  const prefix = avalonDeferralWidgetId(orgId, "");
  return widgetId.startsWith(prefix) && widgetId.length > prefix.length
    ? widgetId.slice(prefix.length)
    : null;
}

/** The card on a reminder: the lead's message carries it, or Avalon's own line when it couldn't. */
export const AvalonReminderCard = Schema.Struct({
  itemId: AvalonMemoryItemId,
  title: Schema.String,
  // The instant this reminder came due: the deferral's due time, or the end of a snooze.
  dueAt: Schema.toEncoded(CanonicalUtcTimestamp),
  // A snooze can return several cards for one run. Start again changes the run, not those cards.
  runDueAt: Schema.optional(Schema.toEncoded(CanonicalUtcTimestamp)),
  status: Schema.Literals(["due", "snoozed", "done"]),
  snoozedUntil: Schema.optional(Schema.toEncoded(CanonicalUtcTimestamp)),
  // Avalon posted the reminder itself because the lead couldn't write it.
  fallback: Schema.optional(Schema.Boolean),
  // Set only in someone's own chat with an agent: whether they set it, so may Change it there.
  theirs: Schema.optional(Schema.Boolean),
  askedBy: Schema.optional(AvalonCardAsker),
});
export type AvalonReminderCard = typeof AvalonReminderCard.Type;
export const AVALON_REMINDER_CARD_ACTIONS = [
  "done",
  "snooze_10m",
  "snooze_1h",
  "snooze_tomorrow",
  "change",
] as const;
export type AvalonReminderCardAction = (typeof AVALON_REMINDER_CARD_ACTIONS)[number];
export const avalonReminderWidgetId = (orgId: string, itemId: string, dueAtMs: number) =>
  `reminder:${orgId}:${itemId}:${dueAtMs}`;

/** A scheduled task's standing card: what runs when, and how its last run went. */
export const AvalonScheduledTaskCard = Schema.Struct({
  itemId: AvalonMemoryItemId,
  title: Schema.String,
  every: MemoryItemEvery,
  timeZone: TimeZone,
  status: Schema.Literals(["active", "paused", "deleted"]),
  pauseNote: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(240))),
  nextRunAt: Schema.NullOr(Schema.toEncoded(CanonicalUtcTimestamp)),
  /** Fires somewhere around `every.at`: clients say "around" and never show an exact next run. */
  around: Schema.optional(Schema.Boolean),
  lastRun: Schema.NullOr(
    Schema.Struct({
      at: Schema.toEncoded(CanonicalUtcTimestamp),
      status: Schema.Literals(["running", "posted", "failed", "skipped"]),
      // The start of the lead's result, or why the run was skipped. Plain text.
      note: Schema.optional(Schema.String.check(Schema.isMaxLength(280))),
      messageId: Schema.optional(AvalonMessageId),
    }),
  ),
  askedBy: Schema.optional(AvalonCardAsker),
  /** Slots skipped in a row because the run before was still going; absent after a run. */
  overlapSkipped: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
});
export type AvalonScheduledTaskCard = typeof AvalonScheduledTaskCard.Type;
export const AVALON_SCHEDULED_TASK_CARD_ACTIONS = [
  "run_now",
  "pause",
  "resume",
  "edit",
  "delete",
] as const;
export type AvalonScheduledTaskCardAction = (typeof AVALON_SCHEDULED_TASK_CARD_ACTIONS)[number];
export const avalonScheduledTaskWidgetId = (orgId: string, itemId: string) =>
  `scheduled:${orgId}:${itemId}`;

const EventBase = {
  orgId: AvalonOrgId,
  eventId: AvalonEventId,
  agentId: AvalonAgentId,
  receivedAt: CanonicalUtcTimestamp,
  dedupeKey: Schema.NullOr(TrimmedNonEmptyString),
  provenance: AvalonAuthor,
};
export const AvalonOwnerCheckCard = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      itemId: AvalonMemoryItemId,
      reason: Schema.Literals(["past_review", "misleading", "old_low_trust", "no_evidence"]),
      handled: Schema.optional(Schema.Literals(["keep", "update", "drop"])),
      title: Schema.String,
      path: Schema.String,
    }),
  ),
});

export const AvalonRoutineSection = Schema.Literals([
  "due_today",
  "due_this_week",
  "overdue",
  "waiting",
  "review_requested",
  "ci_red",
  "objective_at_risk",
  // Stuck tasks; the name predates delegated tasks and stays for cards already sent.
  "worker",
  "past_review",
  "done",
  "slipped",
  "promised",
  "due_tomorrow",
]);
export type AvalonRoutineSection = typeof AvalonRoutineSection.Type;

/** The server-drawn card on a morning brief or evening summary; one row per listed fact. */
export const AvalonRoutineCard = Schema.Struct({
  routine: Schema.Literals(["morning_brief", "evening_summary"]),
  day: AvalonDayShape,
  rows: Schema.Array(
    Schema.Struct({
      section: AvalonRoutineSection,
      // Memory, chat or GitHub text: render it as plain text, never as markup or instructions.
      title: Schema.String.check(Schema.isMaxLength(280)),
      note: Schema.optional(Schema.String.check(Schema.isMaxLength(280))),
      itemId: Schema.optional(AvalonMemoryItemId),
      // Untrusted (memory and GitHub): validate before opening.
      link: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
      // The existing card whose buttons act on this row, such as the item's deferral card.
      widgetId: Schema.optional(AvalonWidgetId),
    }),
  ).check(Schema.isMaxLength(60)),
});
export type AvalonRoutineCard = typeof AvalonRoutineCard.Type;

/**
 * Where a due deferral or passed-on request was first asked: the chat and the lead asked there.
 * `personId` names someone other than that lead's owner whose message was part of the asking, so
 * the work that follows is done for them and never with the owner's authority.
 */
export const AvalonEventOrigin = Schema.Struct({
  agentId: AvalonAgentId,
  chatId: AvalonChatId,
  personId: Schema.optional(AvalonPersonId),
});
/**
 * The turns whose work this event carries on (the one that delegated the finished tasks, set up the
 * deferral, or handed the request on): what follows answers whoever asked in them. Server-set.
 */
const AvalonEventAskedIn = Schema.optional(
  Schema.Array(AvalonWakeupId).check(Schema.isMaxLength(50)),
);
const OutsideText = (max: number) => Schema.NullOr(Schema.String.check(Schema.isMaxLength(max)));
/** One new item at a connection, as metadata: who, what, when and where. Never a body. */
export const AvalonPulseOutsideLine = Schema.Struct({
  source: Schema.Literals(["mail", "calendar", "github"]),
  connection: Schema.String.check(Schema.isMaxLength(120)),
  /** The connected account it is in, such as a Gmail address. */
  account: Schema.optional(Schema.String.check(Schema.isMaxLength(320))),
  /** The account's address that received the mail: its own or an alias. */
  to: Schema.optional(Schema.String.check(Schema.isMaxLength(320))),
  /** The service's id: a mail thread, a calendar event, a webhook delivery. */
  id: Schema.String.check(Schema.isMaxLength(200)),
  /** A mail's thread id, as `mail_read_thread` takes it; mail lines only. */
  thread: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
  at: OutsideText(60),
  who: OutsideText(300),
  subject: OutsideText(300),
  /** A repo, or a calendar event's start. */
  where: OutsideText(200),
  /** What it matched that Avalon knows, such as "contact CT-2 of client C-1 Lumen". */
  matched: Schema.optional(Schema.String.check(Schema.isMaxLength(300))),
  /** Set when the mail server did not confirm the sender: "failed" or "not checked (<why>)". */
  senderCheck: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
});
export type AvalonPulseOutsideLine = typeof AvalonPulseOutsideLine.Type;

/**
 * What on GitHub starts an agent's work, decided by Avalon's code from GitHub's own data: a PR to
 * review, a call in a comment or body, a wake label, a review asked of the owner, or failing
 * checks on a PR an agent opened. `inside` tracks write access, not shell authority.
 */
export const AvalonGithubTrigger = Schema.Struct({
  key: TrimmedNonEmptyString,
  kind: Schema.Literals([
    "review",
    "call",
    "label",
    "review_request",
    "checks",
    "triage",
    "triage_reply",
  ]),
  item: Schema.Literals(["issue", "pull"]),
  number: Schema.Int,
  url: Schema.String,
  title: Schema.String,
  /** Whose text caused it, which need not be the GitHub actor. */
  author: Schema.String,
  association: Schema.String,
  inside: Schema.Boolean,
  /** The watch could attribute the actor and the issue's shown text to the connected owner login. */
  ownerAuthored: Schema.optional(Schema.Literal(true)),
  /** The words that called the agent, or the PR's body; clipped. */
  text: Schema.String,
  /** A line comment's place on the PR. */
  path: Schema.optional(Schema.String),
  line: Schema.optional(Schema.Int),
  /** A PR's size and branch, so the turn needn't fetch them again. */
  pull: Schema.optional(
    Schema.Struct({
      files: Schema.Int,
      additions: Schema.Int,
      deletions: Schema.Int,
      headRef: Schema.String,
      baseRef: Schema.String,
      /** The head branch is in another repo (a fork): the agent may not be able to push there. */
      fork: Schema.Boolean,
      /** The owner's own account opened it: GitHub allows only a comment review. */
      ownersOwn: Schema.Boolean,
      /** The head commit Avalon read; a review someone asked for is posted against it. */
      headSha: Schema.optional(Schema.String),
      /** The base commit when Avalon read it: the diff is read from it, so every read is the same. */
      baseSha: Schema.optional(Schema.String),
      /** For a review without a shell: the diff as the server read it, clipped. */
      diff: Schema.optional(Schema.String),
      /**
       * A re-review after new commits: the head Avalon last reviewed, and whether `diff` is the whole
       * PR's at `headSha` because GitHub didn't give what changed since `from`.
       */
      reReview: Schema.optional(Schema.Struct({ from: Schema.String, whole: Schema.Boolean })),
    }),
  ),
  related: Schema.optional(
    Schema.Array(
      Schema.Struct({
        number: Schema.Int,
        title: Schema.String,
        kind: Schema.Literals(["issue", "pull"]),
        state: Schema.String,
        /** How its text begins, so a report in other words can be seen as the same. */
        opening: Schema.optional(Schema.String),
      }),
    ),
  ),
  conversation: Schema.optional(
    Schema.Array(
      Schema.Struct({
        author: Schema.String,
        avalon: Schema.Boolean,
        text: Schema.String,
      }),
    ),
  ),
  /** Failing check names, for `checks`. */
  failing: Schema.optional(Schema.Array(Schema.String)),
});
export type AvalonGithubTrigger = typeof AvalonGithubTrigger.Type;

/** Anyone who can write may push to a pull request's branch, so no pull request wake has a shell. */
export const githubWakeHasShell = (
  trigger: Pick<AvalonGithubTrigger, "inside" | "ownerAuthored" | "item">,
  askedBy?: string,
) =>
  trigger.inside &&
  trigger.ownerAuthored === true &&
  trigger.item === "issue" &&
  askedBy === undefined;

export const AvalonEvent = Schema.Union([
  Schema.TaggedStruct("chat.message", {
    ...EventBase,
    chatId: AvalonChatId,
    messageId: AvalonMessageId,
    // Set when another lead passed the request on: the chat it was first asked in and the lead
    // asked there. The server sets it; the wake-up works at no more than that chat's level.
    origin: Schema.optional(AvalonEventOrigin),
    // Set on another lead's answer coming back to the lead that asked it.
    askedIn: AvalonEventAskedIn,
  }),
  Schema.TaggedStruct("widget.action", {
    ...EventBase,
    chatId: AvalonChatId,
    messageId: AvalonMessageId,
    actionId: TrimmedNonEmptyString,
  }),
  // The owner's 👍/👎-style reaction on the lead's latest message: a soft reply, never authority.
  // `changedFrom` marks a changed answer; `withdrawn` a yes taken back, `emoji` being that yes.
  Schema.TaggedStruct("chat.reaction", {
    ...EventBase,
    chatId: AvalonChatId,
    messageId: AvalonMessageId,
    emoji: AvalonReactionEmoji,
    changedFrom: Schema.optional(AvalonReactionEmoji),
    withdrawn: Schema.optional(Schema.Boolean),
  }),
  Schema.TaggedStruct("github", {
    ...EventBase,
    deliveryId: TrimmedNonEmptyString,
    eventName: TrimmedNonEmptyString,
    repo: TrimmedNonEmptyString,
    summary: Schema.String,
    /** The App webhook's delivery; absent on what the owner's own GitHub poll found. */
    scheduledTaskId: Schema.optional(ScheduledTaskId),
    webhookDeliveryId: Schema.optional(ScheduledTaskWebhookDeliveryId),
    trigger: Schema.optional(AvalonGithubTrigger),
    /** The person who asked for this review in Avalon (`avalon_github_review_ask`); told its outcome. */
    askedBy: Schema.optional(AvalonPersonId),
    /** With `askedBy`: their direct chat with the agent, where the review's result is told. */
    chatId: Schema.optional(AvalonChatId),
    askedIn: AvalonEventAskedIn,
  }),
  Schema.TaggedStruct("deferral.due", {
    ...EventBase,
    subject: Schema.Union([
      Schema.Struct({
        type: Schema.Literal("deferral"),
        itemId: AvalonMemoryItemId,
        phase: Schema.Literals(["heads_up", "due"]),
      }),
      Schema.Struct({ type: Schema.Literal("reminder"), itemId: AvalonMemoryItemId }),
      Schema.Struct({
        type: Schema.Literal("followup"),
        itemId: AvalonMemoryItemId,
        person: AvalonPersonId,
      }),
      // An agent's open question reached its day unanswered: the asker takes its default.
      // `undone`: the person put that back; with `words`, the answer taken from their words.
      // `answered`: the person asked for another chat answered, and the turn carries it on; with
      // `approved`, the owner approved a teammate's sent-up draft, and the turn is his own.
      Schema.Struct({
        type: Schema.Literal("question"),
        questionId: TrimmedNonEmptyString,
        undone: Schema.optional(Schema.Literal(true)),
        words: Schema.optional(Schema.Literal(true)),
        answered: Schema.optional(Schema.Literal(true)),
        approved: Schema.optional(Schema.Literal(true)),
        // Asked for another chat, it lapsed unanswered: the turn there carries on without it.
        lapsed: Schema.optional(Schema.Literal(true)),
      }),
      Schema.Struct({
        type: Schema.Literal("ask"),
        askId: AvalonAskId,
        ending: Schema.Literals([
          "answered",
          "withdrawn",
          "replaced",
          "expired",
          "moot",
          "due",
          // A tap whose record changed before it ran: nothing was done.
          "stale",
        ]),
        receipt: Schema.optionalKey(Schema.Literal(true)),
      }),
      // One run of a scheduled task; `runId` names the fire or Run now tap that started it.
      Schema.Struct({
        type: Schema.Literal("scheduled_task"),
        itemId: AvalonMemoryItemId,
        runId: TrimmedNonEmptyString,
        triggerId: Schema.optionalKey(TrimmedNonEmptyString),
      }),
      // A new company's country was chosen after a write of this agent's was refused for want of
      // it (`companyProfile.ts`): the turn answers in the chat that write was asked in.
      Schema.Struct({
        type: Schema.Literal("country"),
        country: AvalonCountryCode,
        currency: AvalonCurrency,
      }),
    ]),
    lateByMs: NonNegativeInt,
    // The chat the deferral was asked from, when it isn't the running lead's owner chat. The
    // server derives it from the item's source event; the wake-up works at no more than its level.
    origin: Schema.optional(AvalonEventOrigin),
    // The chat its turn answers in, else the owner chat: set only on an answer to a question
    // asked for another chat, which is that chat.
    chatId: Schema.optional(AvalonChatId),
    askedIn: AvalonEventAskedIn,
  }),
  Schema.TaggedStruct("routine", {
    ...EventBase,
    routine: AvalonLeadRoutine,
    // A morning brief that is also the week's: its prompt adds goals and the week (`weekly.ts`).
    weekly: Schema.optional(Schema.Literal(true)),
    dueAt: Schema.optional(CanonicalUtcTimestamp),
    lateByMs: Schema.optional(NonNegativeInt),
    foldedRoutines: Schema.optional(
      Schema.Array(
        Schema.Struct({
          routine: AvalonLeadRoutine,
          dueAt: CanonicalUtcTimestamp,
        }),
      ),
    ),
    ownerCheckItems: Schema.optional(
      Schema.Array(
        Schema.Struct({
          itemId: AvalonMemoryItemId,
          reason: Schema.Literals(["past_review", "misleading", "old_low_trust", "no_evidence"]),
        }),
      ),
    ),
  }),
  Schema.TaggedStruct("watchdog", {
    ...EventBase,
    finding: Schema.String,
    itemIds: Schema.Array(AvalonMemoryItemId),
  }),
  // Code enqueues one per new pulse fact that matters now, per check-in with something new, and
  // per outside item a playbook watch matched; the prompt reads the facts at turn time.
  Schema.TaggedStruct("pulse", {
    ...EventBase,
    factKeys: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(300))).check(
      Schema.isMaxLength(50),
    ),
    checkIn: Schema.optional(
      Schema.Struct({
        scheduleId: AvalonMemoryItemId,
        title: Schema.String.check(Schema.isMaxLength(200)),
        // The schedule's instruction, the owner's words: what this check-in is for.
        what: Schema.String.check(Schema.isMaxLength(2000)),
        slot: Schema.String.check(Schema.isMaxLength(200)),
        // The week's figures go on this page: the weekly brief, or the morning one on its day.
        figures: Schema.optional(Schema.Literal(true)),
        // A scheduled brief's day in the company's zone ("2026-11-19"); `slot` is the host's.
        day: Schema.optional(Schema.String.check(Schema.isMaxLength(10))),
      }),
    ),
    // Metadata the server read from connections the owner marked Read: still outside text.
    outside: Schema.optional(Schema.Array(AvalonPulseOutsideLine).check(Schema.isMaxLength(200))),
    // How many more outside items a check-in read than `outside` lists: the cap cut them.
    outsideNotListed: Schema.optional(PositiveInt),
    // The one mail that woke it, as `avalon_arrivals` keeps it (`arrivals/ArrivalStore.ts`).
    arrivalId: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
    // The hour's ordinary mail as a small model summed it up (`arrivals/mailDigest.ts`), one line
    // a mail, alongside its `outside` lines: outside text too.
    mailDigest: Schema.optional(Schema.String.check(Schema.isMaxLength(200_000))),
    rule: Schema.optional(
      Schema.Struct({
        ruleId: Schema.String.check(Schema.isMaxLength(128)),
        manual: Schema.optional(Schema.Literal(true)),
        activation: Schema.optional(PositiveInt),
        subjectHas: Schema.optional(Schema.Array(Schema.String)),
      }),
    ),
    // A wake for one person's own follow-up (`pulse/draftWake.ts`): it answers in their direct
    // chat with this agent, `origin` naming them, so the turn is theirs alone. From stored rows.
    chatId: Schema.optional(AvalonChatId),
    origin: Schema.optional(AvalonEventOrigin),
  }),
  // An entry given to this lead (`assigned`), closed or taken back (`withdrawn`), come back
  // (`handed_back`), commented on (`commented`, `note` their words), or someone else's it is put on
  // to help (`joined`). Its provenance is the human whose authority the entry carries, the only
  // authority the turn has; the entry's text is data.
  Schema.TaggedStruct("record.changed", {
    ...EventBase,
    recordId: AvalonRecordId,
    key: AvalonRecordKey,
    seq: NonNegativeInt,
    reason: Schema.Literals(["assigned", "withdrawn", "handed_back", "commented", "joined"]),
    note: Schema.optional(Schema.String.check(Schema.isMaxLength(280))),
    // Given by a teammate: their direct chat with the lead, where it reports, and `origin` naming
    // them, so the turn is theirs and never the owner's. From stored rows.
    chatId: Schema.optional(AvalonChatId),
    origin: Schema.optional(AvalonEventOrigin),
  }),
  // T3's notice on a lead's thread that tasks it delegated ended (`TaskWake.ts`). The wake-up
  // takes over the run T3 started for it, so the reply lands once in `chatId`.
  Schema.TaggedStruct("task.finished", {
    ...EventBase,
    threadId: ThreadId,
    messageId: MessageId,
    taskIds: Schema.Array(NodeId).check(Schema.isMaxLength(50)),
    chatId: AvalonChatId,
    askedIn: AvalonEventAskedIn,
  }),
  Schema.TaggedStruct("action.resolved", {
    ...EventBase,
    pendingActionId: TrimmedNonEmptyString,
    outcome: Schema.Literals(["executed", "rejected", "expired", "failed"]),
  }),
  // A few of the bills a person added at once (`avalonBills.ts`), for the reading agent to read in a
  // quiet turn that answers each with `bill_read` and posts nothing. `chatId` holds the batch's card.
  Schema.TaggedStruct("bills.read", {
    ...EventBase,
    chatId: AvalonChatId,
    batchId: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
    photosPrepared: Schema.optionalKey(Schema.Literal(true)),
    whole: Schema.optionalKey(Schema.Literal(true)),
    note: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(300))),
    keptBoxes: Schema.optionalKey(Schema.Array(AvalonBillBox)),
    dismissedBoxes: Schema.optionalKey(Schema.Array(AvalonBillBox)),
    bills: Schema.Array(Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(AVALON_BILLS_PER_TURN),
    ),
  }),
]);
export type AvalonEvent = typeof AvalonEvent.Type;

const AvalonBudgetUnits = Schema.Finite.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0));
/**
 * Daily limits in budget units; null is no limit. `workerUnits` (older wire name) caps delegated
 * tasks. Owner-asked turns spend `leadUnits` less what the owner's own turns used; a teammate's
 * turns spend `teammateUnits` when set, else what `leadUnits` has left after every turn.
 */
export const AvalonBudgetLimits = Schema.Struct({
  leadUnits: Schema.NullOr(AvalonBudgetUnits),
  workerUnits: Schema.NullOr(AvalonBudgetUnits),
  teammateUnits: Schema.optional(Schema.NullOr(AvalonBudgetUnits)),
});
export type AvalonBudgetLimits = typeof AvalonBudgetLimits.Type;
export const formatAvalonBudgetUnits = (n: number) =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`
    : n >= 1_000
      ? `${Math.round(n / 1_000)}k`
      : `${Math.round(n)}`;

/** The daily limits Settings offers, smallest first, as multiples of the host's usual one. */
export const AVALON_DAILY_LIMIT_STEPS = [
  { times: 0.5, label: "Half the usual" },
  { times: 1, label: "The usual" },
  { times: 2, label: "Twice the usual" },
  { times: 5, label: "Five times the usual" },
] as const;
export const AvalonBudget = Schema.Struct({
  orgId: AvalonOrgId,
  day: AvalonFourDigitDay,
  leadUnits: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  workerUnits: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
  /** The owner's view: today's lead units on turns the owner asked for, within `leadUnits`. */
  ownerUnits: Schema.optional(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  /** The owner's view: today's lead units on turns a teammate asked for, within `leadUnits`. */
  teammateUnits: Schema.optional(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  limits: AvalonBudgetLimits,
  /** The owner's view: today's lead input tokens, and how many the provider read from its cache. */
  inputTokens: Schema.optional(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  cachedInputTokens: Schema.optional(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  /** False when the host switches limits off: the limit is kept but holds no work. Absent from an older host. */
  limitsOn: Schema.optional(Schema.Boolean),
  /** The owner's view: the daily limit a client offers as "the usual", to scale its choices from. */
  usual: Schema.optional(
    Schema.Struct({ leadUnits: AvalonBudgetUnits, workerUnits: AvalonBudgetUnits }),
  ),
  /** Work held for a limit, by agent: it runs when the day turns or a limit is raised. */
  waiting: Schema.optional(
    Schema.Struct({
      until: Schema.NullOr(Schema.toEncoded(CanonicalUtcTimestamp)),
      agents: Schema.Array(
        Schema.Struct({
          agentId: AvalonAgentId,
          name: Schema.String,
          requests: NonNegativeInt,
          tasks: NonNegativeInt,
          other: NonNegativeInt,
        }),
      ),
    }),
  ),
  // Today's lead units by lead, largest first.
  leads: Schema.optional(
    Schema.Array(
      Schema.Struct({
        agentId: AvalonAgentId,
        name: Schema.String,
        leadUnits: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
      }),
    ),
  ),
});
export type AvalonBudget = typeof AvalonBudget.Type;
export const AvalonBudgetGetInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonBudgetGetInput = typeof AvalonBudgetGetInput.Type;
export const AvalonBudgetSetInput = Schema.Struct({
  orgId: AvalonOrgId,
  limits: AvalonBudgetLimits,
});
export type AvalonBudgetSetInput = typeof AvalonBudgetSetInput.Type;

export const AvalonOrgState = Schema.Union([
  Schema.Struct({
    orgId: AvalonOrgId,
    paused: Schema.Literal(false),
    pausedAt: Schema.Null,
    pausedBy: Schema.Null,
    reason: Schema.Null,
  }),
  Schema.Struct({
    orgId: AvalonOrgId,
    paused: Schema.Literal(true),
    pausedAt: CanonicalUtcTimestamp,
    pausedBy: AvalonPersonId,
    reason: Schema.NullOr(Schema.String),
    /** Absent while nothing runs, and from a host that predates it. */
    stillRunning: Schema.optionalKey(AvalonStillRunning),
  }),
]);
export type AvalonOrgState = typeof AvalonOrgState.Type;
export const AvalonOrgPauseInput = Schema.Struct({
  orgId: AvalonOrgId,
  reason: Schema.optional(Schema.String),
});
export type AvalonOrgPauseInput = typeof AvalonOrgPauseInput.Type;
export const AvalonOrgResumeInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonOrgResumeInput = typeof AvalonOrgResumeInput.Type;
export const AvalonOrgGetInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonOrgGetInput = typeof AvalonOrgGetInput.Type;

/** The project a lead's own runs and memory live in (`kin:<org>:<agent>`); never someone's code. */
export const isAvalonLeadProjectId = (projectId: string) => projectId.startsWith(STORED_ID.prefix);
