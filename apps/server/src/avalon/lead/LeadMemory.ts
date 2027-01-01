import { graphemeSegmenter } from "@t3tools/shared/graphemes";
import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import { capText, cutText, quoteLine } from "../text.ts";
import { stableStringify } from "@t3tools/shared/relaySigning";
import {
  type AvalonOrgId,
  type AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import {
  type MemoryTrust,
  AvalonEvent,
  AvalonEventId,
  AvalonMemoryItemId,
  MemoryItemEvery,
  MemoryItemFrontMatter,
  MemoryItemHead,
} from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonTimeZone } from "@t3tools/contracts/avalonTriggers";
import { formatAvalonWhen } from "@t3tools/contracts/avalonWhen";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import { textLocale } from "../work/companyProfile.ts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import { tell } from "../bell/bell.ts";
import { stringify } from "yaml";
import * as SqlError from "effect/sql/SqlError";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import {
  SHARED_REFUSAL,
  aborted,
  askedIn,
  askersDirectChat,
  effectiveAudience,
  turnAsker,
  turnHolds,
  turnChat,
  type TurnAudience,
} from "./Audience.ts";
import * as AvalonLevels from "./AvalonLevels.ts";
import * as Memory from "../memory/Memory.ts";
import * as Writer from "../memory/MemoryWriter.ts";
import * as Cache from "../memory/MemoryCache.ts";
import {
  MemoryItemError,
  memoryDateMillis,
  openBy,
  parseFrontMatter,
  reviewOverdueBy,
} from "../memory/frontMatter.ts";
import { leadOwner, withReadableQuotes } from "../memory/quoteAccess.ts";
import { quoteMatches } from "../memory/keeping.ts";
import {
  authorise,
  contentOf,
  fingerprint,
  hold,
  isSensitive,
  looksLikeSecret,
  mustBeSensitive,
  reaches,
  shareable,
  SharedHead,
  SharedItem,
  storedLabels,
  teamMemoryOn,
} from "../memory/sensitivity.ts";
import { ownerLevel, ownerLevelSql, ownsAgent } from "../people/AvalonAccess.ts";
import { personMiss, personNamed } from "../people/personNamed.ts";
import {
  askerOf,
  deferralOrigin,
  directChatWith,
  sharedChatOf,
} from "../triggers/deferralOrigin.ts";
import { cancelDeferralRun } from "../triggers/AvalonTriggerService.ts";
import { withRuns } from "../triggers/deferralRuns.ts";
import { scheduledTaskTriggerId } from "../widgets/scheduledTaskCard.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import { slug } from "../docs/docBody.ts";
import { turnSensitive } from "../work/sensitiveReads.ts";
import { TurnEvent } from "./eventIds.ts";
import {
  OUTSIDE_REFUSAL,
  askedInOwnWords,
  itemSource,
  labelledReadByAgent,
  markLabelledRead,
  markOutside,
  outsideStamp,
  plainWords,
  outsideToolAllowed,
  recordSetup,
  renderLabelledForAgent,
  saysOnly,
  replacementStamp,
  setUpHere,
  snapshotSource,
  splitTypedText,
  stampedTextSurvives,
  turnAllTypedByPerson,
} from "./OutsideContent.ts";
import { memoryPrivateTo, privateTo } from "../connections/privateTurn.ts";
import { validZone } from "../triggers/quietHold.ts";
import { awayAt } from "../triggers/quietHours.ts";
import { onHostClock } from "../pulse/checkInSeeds.ts";
import { ownerZone } from "../work/recordRows.ts";
import { pauseTriggers } from "../triggers/AvalonTriggerStore.ts";
import { keySentSql, typedSql } from "../chat/keySent.ts";
import { ownTypedSql, ownTypedTurn } from "./awaySet.ts";
import { closeWaiting, holdAsked, ON_THEIR_CARD, waitingSchedule } from "../widgets/askedCard.ts";
import { everyText } from "../dayText.ts";
import { holdUntilResumed, startHeld } from "../scheduled/controls.ts";
import {
  dropPersonalReminderSetup,
  privateDirectChat,
  recordPersonalSetup,
} from "../scheduled/personal.ts";
import { ownMailSorter } from "../arrivals/ownMailWatch.ts";
import { personConnections } from "../connections/ConnectionRows.ts";
import { MAIL_PRESETS } from "../connections/mailProviders.ts";
import { wantedText, wishOf } from "../triggers/mailWish.ts";
import { PRIVATE_SCHEDULE_TITLE, personAccess } from "../scheduled/rows.ts";
import { knownArguments } from "../mcp/knownArguments.ts";

const text = Schema.String.check(Schema.isMaxLength(100_000));
const date = Schema.String.check(
  Schema.makeFilter((value) => Number.isFinite(memoryDateMillis(value)), {
    expected: "a date or timestamp with explicit offset",
  }),
);
const deferDue = date.check(
  Schema.makeFilter((value) => /^20\d\d-\d{2}-\d{2}T/.test(value), {
    expected: "a timestamp in 2000-2099 with explicit offset",
  }),
);
const itemId = AvalonMemoryItemId.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/));
/**
 * How far memory may trust a person's words: the owner side's only from someone owner level now.
 * A group's stored `owner` role only says who runs it (a teammate in a group they made), so it
 * adds nothing. A copy Avalon passed on or took private is never the owner side's own word; what their
 * coding agent sent through its key is outside text.
 */
export const personTrust = (
  person: { readonly role: string; readonly level: number },
  said: { readonly copied: number; readonly keyed: number } | undefined,
) =>
  said?.keyed === 1
    ? ("external" as const)
    : person.level === 1 && said?.copied !== 1
      ? ("owner" as const)
      : ("member" as const);

export const SearchInput = Schema.Struct({
  text: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  kind: Schema.optional(MemoryItemFrontMatter.fields.kind),
  status: Schema.optional(MemoryItemFrontMatter.fields.status),
  dueBefore: Schema.optional(date),
  dueAfter: Schema.optional(date),
  reviewOverdue: Schema.optional(Schema.Boolean),
  saidBy: Schema.optional(TrimmedNonEmptyString),
  linksTo: Schema.optional(text),
  limit: Schema.optional(
    Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(200)),
  ),
});
export const ReadInput = Schema.Struct({ id: AvalonMemoryItemId });
// The server writes these: where an item was asked, who said it, who let the team know it, and
// whose alone it is.
const {
  chat: _chat,
  source_event: _sourceEvent,
  quote: _quote,
  asker_wrote: _askerWrote,
  sensitive: _sensitive,
  shared_by: _sharedBy,
  shared_from: _sharedFrom,
  for_chat: _forChat,
  private_to: _privateTo,
  ...writableFields
} = MemoryItemFrontMatter.fields;
const WriteItem = Schema.Struct({
  ...writableFields,
  recorded_at: Schema.optional(writableFields.recorded_at),
  valid_from: Schema.optional(writableFields.valid_from),
  invalid_at: Schema.optional(writableFields.invalid_at),
  superseded_by: Schema.optional(writableFields.superseded_by),
  source: Schema.optional(writableFields.source),
  said_by: Schema.optional(writableFields.said_by),
  links: Schema.optional(writableFields.links),
  sender_mail_voice: writableFields.sender_mail_voice.annotate({
    description:
      "true only when they describe their own mail style (greeting, sign-off, tone); drafts in their name follow it.",
  }),
  id: Schema.optional(itemId),
  chat: Schema.optional(AvalonChatId),
  review_by: Schema.optional(MemoryItemFrontMatter.fields.review_by),
  body: text,
  sensitive: Schema.Boolean,
});
// A read head can be sent back on a write. Its server-owned values still come from Avalon.
const legacyServerFields = [
  "source_event",
  "quote",
  "asker_wrote",
  "shared_by",
  "shared_from",
  "for_chat",
  "private_to",
  "orgId",
  "path",
  // An earlier session's tools still offer these two; a person's hours are on their profile.
  "tz",
  "quiet_hours",
];
export const WriteInput = Schema.Struct({
  op: Schema.Literals(["create", "update", "supersede", "invalidate"]),
  item: knownArguments("Memory item", WriteItem, legacyServerFields).pipe(
    Schema.decodeTo(Schema.toType(WriteItem)),
  ),
  sourceEventId: TurnEvent,
  quote: Schema.optional(text),
  supersedes: Schema.optional(AvalonMemoryItemId),
});
const ALONE = '"remind me" in a shared chat: true, for them alone. Not "remind us".';
export const DeferInput = Schema.Struct({
  itemId: Schema.optional(itemId),
  what: TrimmedNonEmptyString.check(Schema.isMaxLength(8000)),
  due: deferDue,
  onDue: Schema.Literals(["remind", "start", "ask", "chase"]).annotate({
    description:
      "remind: posts a person's reminder without an agent run. start: asks on a card whether to start it, move it or cancel it; nothing starts on its own. Work meant to begin then is start, never remind.",
  }),
  ask: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(200))).annotate({
    description: "With ask or chase: who, by name; omit for whoever asked you.",
  }),
  chatId: AvalonChatId,
  alone: Schema.optional(Schema.Boolean).annotate({ description: ALONE }),
  sourceEventId: TurnEvent,
  replaces: Schema.optional(AvalonMemoryItemId),
});
export const ScheduleInput = Schema.Struct({
  itemId: Schema.optional(itemId),
  what: TrimmedNonEmptyString.check(Schema.isMaxLength(8000)),
  title: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  at: Schema.optional(MemoryItemEvery.fields.at),
  days: Schema.optional(MemoryItemEvery.fields.days),
  onMail: Schema.optional(Schema.Boolean).annotate({
    description:
      "New mail in their own mailbox starts it, no at. what: their words, as wide as said; what fits wakes you.",
  }),
  hours: Schema.optional(
    Schema.Struct({ from: MemoryItemEvery.fields.at, to: MemoryItemEvery.fields.at }),
  ).annotate({ description: "With onMail, if they said hours." }),
  zone: Schema.optional(AvalonTimeZone),
  chatId: AvalonChatId,
  alone: Schema.optional(Schema.Boolean).annotate({ description: ALONE }),
  sourceEventId: TurnEvent,
  replaces: Schema.optional(AvalonMemoryItemId),
  around: Schema.optional(Schema.Boolean).annotate({
    description: 'For "around", "-ish" or a check-in: fires 5 minutes before to 20 after at.',
  }),
  checkIn: Schema.optional(Schema.Boolean).annotate({
    description:
      "Each run wakes you with what needs attention and is new, and is skipped when nothing is.",
  }),
});
const ON_MAIL_PLACE =
  "What someone wants to hear about from their own mailbox is set only when they ask for it themselves, in their own direct chat with you.";
const ON_MAIL_NONE =
  "They have no mailbox of their own connected yet, so nothing was set. They connect it in Settings › Connections › Your own mail.";
/** @public The eval cases answer with it too. */
export const ON_MAIL_SET =
  "Set, private to them, for mail that comes from now on, checked about once an hour. Say in one line what you set and offer to undo it.";
/** @public The eval cases answer with it too. */
export const ON_MAIL_NO_MODEL =
  "No AI account that can sort their mail is signed in right now, so nothing can be told yet. Don't promise it: say it is set, and that their mail waits until an owner signs one in under Settings › AI accounts.";
const ON_MAIL_WAITS = "Their mailbox is signed out or paused, so it waits: say so.";
export const CancelInput = Schema.Struct({
  itemId: AvalonMemoryItemId,
  sourceEventId: TurnEvent,
});
export const LabelInput = Schema.Struct({
  itemIds: Schema.Array(AvalonMemoryItemId).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  sensitive: Schema.Boolean,
  sourceEventId: TurnEvent,
});
export const JournalInput = Schema.Struct({
  saw: Schema.Array(text).check(Schema.isMaxLength(100)),
  did: Schema.Array(text).check(Schema.isMaxLength(100)),
  skipped: Schema.optional(Schema.Array(text).check(Schema.isMaxLength(100))),
});
export const ItemResult = Schema.Struct({
  itemId: AvalonMemoryItemId,
  note: Schema.optional(Schema.String),
});
/** A schedule's card holds its whole instruction, so one too long to read there isn't put up. */
const SCHEDULE_WORDS_MAX = 4000;
/** Told to the agent when a note it offered as a person's words was kept as its own. */
export const SAVED_AS_OWN =
  "Saved as your own note, not as their words: the quote isn't word for word in their message. A standing permission or their mail voice counts only in their exact words. To save it as theirs, save it again as a new item with their exact words as the quote; otherwise say it is your note.";
/**
 * A follow-up posts nothing now. `scheduled` is what its due run does (`deferralFlow`): a reminder;
 * a start or an ask of someone else handed to a lead; a card asking whoever set it; a chase's
 * ping. `asks` is who an ask or chase is for, with their stored return date when away then.
 */
export const DeferResult = Schema.Struct({
  itemId: AvalonMemoryItemId,
  scheduled: Schema.Literals(["reminder", "start", "ask_follow_up", "due_card", "chase_ping"]),
  note: Schema.optional(Schema.String),
  asks: Schema.optional(
    Schema.Struct({ name: Schema.String, back: Schema.optional(Schema.String) }),
  ),
});
/**
 * What a cancel did, by the item's own title and due time. `stopped`: it can't run, now or before
 * this call; `not_armed`: nothing was armed to stop; `handed_off`: its due run already handed on
 * what `handedOff` names, which this did not stop.
 */
export const CancelResult = Schema.Struct({
  itemId: AvalonMemoryItemId,
  outcome: Schema.Literals(["stopped", "not_armed", "handed_off"]),
  handedOff: Schema.optional(Schema.Literals(["start", "ask", "ping", "reminder"])),
  title: Schema.optional(Schema.String),
  due: Schema.optional(Schema.String),
  note: Schema.optional(Schema.String),
});
export const LabelResult = Schema.Struct({
  itemIds: Schema.Array(AvalonMemoryItemId),
  note: Schema.optional(Schema.String),
});
/** The whole item in a turn only the owner reads; in any other, only its shared projection. */
export const ReadResult = Schema.Union([
  Schema.Struct({
    head: MemoryItemHead,
    body: Schema.String,
    reviewOverdue: Schema.Boolean,
    misleading: Schema.Boolean,
    afterReading: Schema.optional(Schema.String),
  }),
  Schema.Struct({ item: SharedItem, afterReading: Schema.optional(Schema.String) }),
]);
/** What the owner's search returns of an item: enough to choose what to read, nothing more. */
const SearchHit = Schema.Struct({
  ...Struct.pick(MemoryItemFrontMatter.fields, ["id", "kind", "title", "what", "status", "due"]),
  reviewOverdue: Schema.Boolean,
  misleading: Schema.optional(Schema.Literal(true)),
  supersededBy: Schema.optional(AvalonMemoryItemId),
  duplicate: Schema.Boolean,
  // Another lead's deferral: that lead's name, so the owner's word can name it (`ownersOther`).
  agent: Schema.optional(Schema.String),
  afterReading: Schema.optional(Schema.String),
});
const SEARCH_WHAT_CHARS = 200;
const NOTICE_TITLE_GRAPHEMES = 120;
const clipTitle = (title: string) => {
  const parts = Array.from(graphemeSegmenter().segment(title), (part) => part.segment);
  return parts.length <= NOTICE_TITLE_GRAPHEMES
    ? title
    : `${parts.slice(0, NOTICE_TITLE_GRAPHEMES).join("")}…`;
};
export const SearchResult = Schema.Array(
  Schema.Union([
    SearchHit,
    Schema.Struct({
      ...SharedHead.fields,
      duplicate: Schema.Boolean,
      afterReading: Schema.optional(Schema.String),
    }),
  ]),
);
/** An authority refusal: who is calling, or when. Its reason is never spelled out. */
const denied = () =>
  new AvalonChatError({ reason: "not_allowed", message: "Agent operation is not allowed." });
/** A request the lead can fix: the message says what to change. */
const invalid = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const missing = () =>
  new AvalonChatError({ reason: "not_found", message: "Avalon Flow record not found." });
const SECRET_REFUSAL =
  "That holds an actual password, key or token, which is never saved. Save where it is kept instead.";
// The one refusal for anything a shared turn may not save, so it never tells what it can't see.
const TEAM_REFUSAL =
  "That can't be saved from this chat: it may be for the owner alone, or clash with something already saved. Leave it, or save a different claim under a new id.";
const TEAM_CLAIMS_ONLY =
  "From a chat other people read, save what someone said as a claim (kind claim), with create, update or invalidate.";
const PRIVATE_NEW_ITEM =
  "This turn's memory is private to the person it read for, and that item isn't: nothing changed. Save what you meant as a new item (memory_write create); it stays private to them.";
const TEAM_OWN_ITEMS =
  "From a chat other people read you can change only what was saved from this same chat.";
const TEAM_SOURCE = "sourceEventId must be the message, in this chat, of the person who said it.";
const OTHERS_REMINDER =
  "Another agent's reminder: use avalon_cancel, which works on the owner's word in their own chat with you.";
const TEAM_FILTERS = "From a chat other people read, search memory only by kind or linksTo.";
/** What `memory_label` with sensitive false returns, for the lead to pass on as it is. */
export const AWAITING_OWNER = "Not shared: open each in Memory and choose Let the team know.";
const STOPPED = "Stopped: it doesn't run.";
// A repeating one has no single run to stop: one already started is not recalled.
const REPEAT_STOPPED = "Stopped: no further runs. A run already started isn't recalled.";
const SHARE_NEEDS_OWNER =
  "Only the owner's own message, in a chat only they read, lets the team know something. Ask the owner first.";
// Writer rejections about the caller rather than the request.
const authorityRejections = new Set([
  "Wake-up is not running",
  "Unknown source person",
  "Invalid writer authority",
  "Invalid server context",
  "Different wake-up retry",
  "Invalid agent id",
  "Invalid dream branch",
  "Invalid undo target",
]);
// Writer refusals a lead's write can meet, as words it can pass on; others keep the writer's.
const WRITE_REFUSALS: Readonly<Record<string, string>> = {
  "Cannot overwrite malformed recorded item":
    "Not saved: the note already saved under this id is damaged and can't be read, so Avalon Flow won't write over it. Save this as a new item instead, leaving out id, and tell the person the old note is still there, damaged, until whoever looks after Avalon Flow repairs it.",
  "Supersession requires the same source and kind":
    "Not saved: the old item still stands. Use supersede only for an open item of the same kind and privacy, with an equally trusted or stronger source and a new id. The replacement cannot predate the old item.",
};
const UNAVAILABLE = "Avalon Flow memory is unavailable.";
const WRITE_UNAVAILABLE =
  "Not saved: Avalon Flow memory is unavailable right now, and nothing retries this on its own. Your reply opens by saying it isn't saved because memory isn't working just now; never say it is noted, kept or kept in mind, or that you will save it later, unless you set a reminder to try again.";
const WRITE_DENIED =
  "Not saved: Avalon Flow doesn't let this turn change memory, and nothing retries it. Your reply opens by saying it isn't saved because Avalon Flow didn't let it be saved here; never say it is noted, kept or kept in mind.";
const isChatError = Schema.is(AvalonChatError);
const isNotFound = Schema.is(Memory.MemoryNotFound);
const isDuplicate = Schema.is(Memory.MemoryDuplicateId);
const isConflict = Schema.is(Writer.MemoryConflict);
const isRejected = Schema.is(Writer.MemoryWriteRejected);
const isItemError = Schema.is(MemoryItemError);
const isQueryError = Schema.is(Memory.MemoryQueryDecodeError);
const failure = (error: unknown) => {
  if (isChatError(error)) return error;
  if (isNotFound(error)) return missing();
  if (isConflict(error))
    return new AvalonChatError({
      reason: "conflict",
      message: `Memory item ${error.existingId} already exists. To revise an open item, use supersede with a new id. For a separate item, leave out \`id\`.`,
    });
  if (isRejected(error)) {
    if (authorityRejections.has(error.reason)) return denied();
    const words = WRITE_REFUSALS[error.reason];
    return invalid(words ?? `Memory write refused: ${error.reason}.`);
  }
  if (isItemError(error)) return invalid(`Memory item is malformed: ${error.reason}.`);
  if (isQueryError(error)) return invalid("Memory search filters are invalid.");
  return new AvalonChatError({ reason: "unavailable", message: UNAVAILABLE });
};
// A write memory couldn't take, or this turn may not make, says first that nothing was saved.
const writeFailure = (error: unknown) => {
  const refused = failure(error);
  if (refused.message === UNAVAILABLE)
    return new AvalonChatError({ reason: refused.reason, message: WRITE_UNAVAILABLE });
  if (refused.message === denied().message)
    return new AvalonChatError({ reason: refused.reason, message: WRITE_DENIED });
  return refused;
};
const decodeEvent = Schema.decodeUnknownEffect(Schema.fromJsonString(AvalonEvent));

export class LeadMemory extends Context.Service<
  LeadMemory,
  {
    readonly search: (
      scope: McpInvocationScope,
      input: typeof SearchInput.Type,
    ) => Effect.Effect<typeof SearchResult.Type, AvalonChatError>;
    readonly read: (
      scope: McpInvocationScope,
      input: typeof ReadInput.Type,
    ) => Effect.Effect<typeof ReadResult.Type, AvalonChatError>;
    readonly write: (
      scope: McpInvocationScope,
      input: typeof WriteInput.Type,
    ) => Effect.Effect<typeof ItemResult.Type, AvalonChatError>;
    readonly defer: (
      scope: McpInvocationScope,
      input: typeof DeferInput.Type,
    ) => Effect.Effect<typeof DeferResult.Type, AvalonChatError>;
    /** A recurring task, only from an owner's message in this batch; the server keeps their words. */
    readonly schedule: (
      scope: McpInvocationScope,
      input: typeof ScheduleInput.Type,
    ) => Effect.Effect<typeof ItemResult.Type, AvalonChatError>;
    /** Cancels an open deferral or scheduled task this lead set up; it stops firing at once. */
    readonly cancel: (
      scope: McpInvocationScope,
      input: typeof CancelInput.Type,
    ) => Effect.Effect<typeof CancelResult.Type, AvalonChatError>;
    /**
     * Marks an item as for the owner alone, or lets the team know it. The second is the owner's
     * decision: only their own stored message, in a turn only they read, allows it.
     */
    readonly label: (
      scope: McpInvocationScope,
      input: typeof LabelInput.Type,
    ) => Effect.Effect<typeof LabelResult.Type, AvalonChatError>;
    readonly journal: (
      scope: McpInvocationScope,
      input: typeof JournalInput.Type,
    ) => Effect.Effect<void, AvalonChatError>;
  }
>()("t3/avalon/lead/LeadMemory") {}

export const authority = Layer.effect(
  Writer.MemoryWriterAuthority,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const cache = yield* Cache.MemoryCache;
    // A wake-up that began before this server did lived through a restart; no other one did.
    const serverStartedAt = yield* Clock.currentTimeMillis;
    return Writer.MemoryWriterAuthority.of({
      resolve: Effect.fn("LeadMemory.writerAuthority")(
        function* (orgId, wakeupId) {
          const [row] = yield* sql<{
            agentId: AvalonAgentId;
            level: "L0" | "L1" | "L2" | "L3";
            startedAt: number;
          }>`SELECT w.agent_id AS "agentId", l.level, w.started_at AS "startedAt" FROM avalon_wakeups w JOIN avalon_leads l ON l.org_id = w.org_id AND l.agent_id = w.agent_id WHERE w.org_id = ${orgId} AND w.wakeup_id = ${wakeupId} AND w.status = 'running'`;
          if (!row)
            return yield* new Writer.MemoryWriteRejected({ reason: "Wake-up is not running" });
          const events = yield* sql<{
            json: string;
          }>`SELECT json FROM avalon_events WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId} AND agent_id = ${row.agentId} ORDER BY event_id`;
          const sources = new Map<
            string,
            { saidBy: string; trust: MemoryTrust; source: string; text?: string }
          >();
          for (const record of events) {
            const event = yield* decodeEvent(record.json);
            const who = event.provenance;
            const person =
              who._tag === "human"
                ? (yield* sql<{
                    handle: string;
                    role: string;
                    level: number;
                  }>`SELECT p.handle, m.role, ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))} AS level FROM avalon_people p JOIN avalon_chat_members m ON m.org_id = p.org_id AND m.person_id = p.person_id WHERE p.org_id = ${orgId} AND p.person_id = ${who.personId} AND m.member_id = ${who.memberId}`)[0]
                : undefined;
            if (who._tag === "human" && !person)
              return yield* new Writer.MemoryWriteRejected({ reason: "Unknown source person" });
            const [said] =
              event._tag === "chat.message"
                ? yield* sql<{ body: string; copied: number; keyed: number }>`SELECT body,
                      NOT ${sql.literal(typedSql("avalon_messages"))} AS copied,
                      ${sql.literal(keySentSql("client_message_id"))} AS keyed FROM avalon_messages
                    WHERE org_id = ${orgId} AND chat_id = ${event.chatId}
                      AND message_id = ${event.messageId} AND status = 'posted'`
                : [];
            sources.set(event.eventId, {
              ...(said === undefined ? {} : { text: said.body }),
              saidBy: person?.handle ?? (who._tag === "agent" ? who.agentId : "external"),
              trust: person
                ? personTrust(person, said)
                : who._tag === "agent"
                  ? "agent"
                  : "external",
              source:
                event._tag === "chat.message" || event._tag === "widget.action"
                  ? `${STORED_ID.prefix}chat:${event.chatId}:message:${event.messageId}`
                  : `${STORED_ID.prefix}event:${event.eventId}`,
            });
          }
          // The lane's level, not the lead's: an owner-DM wake-up writes the default branch.
          const level = yield* AvalonLevels.wakeupLevel({
            orgId,
            agentId: row.agentId,
            wakeupId,
          }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
          return {
            orgId,
            wakeupId,
            agentId: row.agentId,
            level,
            startedAt: DateTime.formatIso(DateTime.makeUnsafe(row.startedAt)),
            timeZone: yield* cache.ownerTimeZone(orgId),
            eventIds: [...sources.keys()],
            sources,
            stagedReceipts:
              row.startedAt < serverStartedAt &&
              (yield* sql`SELECT 1 FROM avalon_lead_tool_calls WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}
                -- A schedule is saved, and a review or relay posted, when its call runs; none wait for the turn's end.
                AND call_key NOT LIKE 'schedule:%' AND call_key NOT LIKE 'github-review:%'
                AND call_key NOT LIKE 'setup:%' AND call_key NOT LIKE 'personal-schedule:%'
                AND call_key NOT LIKE ${`${STORED_ID.relay}%`} LIMIT 1`).length > 0,
          };
        },
        Effect.mapError((error) =>
          SqlError.isSqlError(error)
            ? toPersistenceSqlError("LeadMemory.writerAuthority")(error)
            : new Writer.MemoryWriteRejected({ reason: "Invalid writer authority" }),
        ),
      ),
    });
  }),
);

/** Avalon-tool caller: a registered lead thread in its running wake-up, never another agent. */
export const resolveLead = Effect.fn("LeadMemory.resolveLead")(function* (
  scope: McpInvocationScope,
) {
  const identity = yield* AvalonIdentity;
  const sql = yield* SqlClient.SqlClient;
  const agent = yield* identity.resolveAgent(scope);
  const [row] = yield* sql<{
    wakeupId: string;
    startedAt: number;
  }>`SELECT w.wakeup_id AS "wakeupId", w.started_at AS "startedAt" FROM avalon_wakeups w JOIN avalon_leads l ON l.org_id = w.org_id AND l.agent_id = w.agent_id JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id WHERE w.org_id = ${agent.orgId} AND w.agent_id = ${agent.agentId} AND w.thread_id = ${agent.threadId} AND a.role = 'lead' AND w.status = 'running'`;
  if (!row) return yield* denied();
  return { ...agent, ...row };
});

const make = Effect.gen(function* () {
  const sorter = yield* ownMailSorter;
  const digest = yield* Digest.Digest;
  const hash = Effect.fn("LeadMemory.hash")((value: unknown) =>
    digest
      .digest(Digest.sha256, new TextEncoder().encode(stableStringify(value)))
      .pipe(Effect.map(Hex.encode)),
  );
  const identity = yield* AvalonIdentity;
  const memory = yield* Memory.Memory;
  const writer = yield* Writer.MemoryWriter;
  const writerAuthority = yield* Writer.MemoryWriterAuthority;
  const sql = yield* SqlClient.SqlClient;
  const schedules = yield* AvalonSchedules.AvalonSchedules;
  // The lock that orders receipts is per lead, so its turns in several chats take it in turn:
  // keyed per wake-up, these maps would grow with every wake-up ever run.
  const locks = new Map<string, Semaphore.Semaphore>();
  const locked = Effect.fn("LeadMemory.locked")(function* <A, E, R>(
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    operation: Effect.Effect<A, E, R>,
  ) {
    const key = `${orgId}\u0000${agentId}`;
    let lock = locks.get(key);
    if (!lock) {
      lock = Semaphore.makeUnsafe(1);
      locks.set(key, lock);
    }
    return yield* lock.withPermits(1)(operation);
  });
  // Keeps two concurrent leads creating without an explicit `id` from picking the same slug
  // before either's receipt is recorded, without holding a lock across `writer.stage`.
  const idLocks = new Map<AvalonOrgId, Semaphore.Semaphore>();
  const pendingIds = new Map<AvalonOrgId, Set<string>>();
  const resolve = (scope: McpInvocationScope) =>
    resolveLead(scope).pipe(
      Effect.provideService(AvalonIdentity, identity),
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  const refresh = yield* AvalonRefreshObserver;
  // The labels these write are what the memory page reads, so their commits tell its refresh.
  const provideSql = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(AvalonRefreshObserver, refresh),
    );
  /** The calling turn and who reads it; every memory read and write below starts here. */
  const turn = Effect.fn("LeadMemory.turn")(function* (scope: McpInvocationScope) {
    const ctx = yield* resolve(scope);
    // A turn aborted because someone joined does nothing more, here as at the gate.
    if (yield* aborted(ctx).pipe(provideSql)) return yield* invalid(SHARED_REFUSAL);
    return { ctx, audience: yield* effectiveAudience(ctx).pipe(provideSql) };
  });
  const notes = Effect.fn("LeadMemory.notes")(function* (scope: McpInvocationScope) {
    const { ctx } = yield* turn(scope);
    if (!(yield* turnHolds(ctx, "agents").pipe(provideSql))) return yield* invalid(SHARED_REFUSAL);
    return ctx;
  });
  /** Whether this turn was asked in `chatId` and it is an open chat that is not a direct one. */
  const sharedHere = Effect.fn("LeadMemory.sharedHere")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    chatId: string,
  ) {
    if (!(yield* askedIn(ctx, chatId).pipe(provideSql))) return false;
    const [row] = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${ctx.orgId}
      AND chat_id = ${chatId} AND kind <> 'direct' AND archived_at IS NULL`;
    return row !== undefined;
  });
  /**
   * Where a reminder or routine set this turn fires: with `alone`, the asker's own chat with this
   * lead; else the chat named. `shared` when that is the chat with other people this turn was
   * asked in: only on a person's own message there, never after an outside read it didn't make.
   */
  const placeFor = Effect.fn("LeadMemory.placeFor")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    input: {
      readonly chatId: AvalonChatId;
      readonly alone?: boolean | undefined;
      readonly sourceEventId: string;
    },
  ) {
    if (input.alone === true) {
      const asker = yield* speaker(ctx, input.sourceEventId);
      if (asker === undefined) return yield* invalid(TEAM_SOURCE);
      const chatId = yield* directChatWith(sql, ctx.orgId, asker.person, ctx.agentId);
      if (chatId === undefined)
        return yield* invalid(
          `${asker.name} has no open chat with you, so it can't come to them alone. Set it for this chat instead.`,
        );
      return { chatId, shared: false, alone: true };
    }
    if (!(yield* sharedHere(ctx, input.chatId)))
      return { chatId: input.chatId, shared: false, alone: false };
    const asker = yield* speaker(ctx, input.sourceEventId);
    if (asker === undefined || asker.chat !== input.chatId) return yield* invalid(TEAM_SOURCE);
    return { chatId: input.chatId, shared: true, alone: false };
  });
  /**
   * A shared chat's own reminder or routine, set by this lead, changed from a turn asked in that
   * chat: by whoever asked for it, the owner or a co-owner. Anyone else is told who can.
   */
  const chatsOwn = Effect.fn("LeadMemory.chatsOwn")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    item: {
      readonly chat?: string | undefined;
      readonly source_event?: string | undefined;
      readonly said_by: string;
      readonly for_chat?: true | undefined;
    },
    sourceEventId: string,
  ) {
    const shared = yield* sharedChatOf(sql, ctx.orgId, {
      chat: item.chat === undefined ? undefined : AvalonChatId.make(item.chat),
      source_event:
        item.source_event === undefined ? undefined : AvalonEventId.make(item.source_event),
      ...(item.for_chat === true ? { for_chat: true as const } : {}),
    });
    if (
      shared === undefined ||
      shared.agentId !== ctx.agentId ||
      !(yield* sharedHere(ctx, shared.chatId))
    )
      return false;
    const asker = yield* speaker(ctx, sourceEventId);
    if (asker === undefined || asker.chat !== shared.chatId) return false;
    const setter = yield* askerOf(sql, ctx.orgId, item.said_by);
    if (
      setter?.personId === asker.person ||
      (yield* ownerLevel(ctx.orgId, asker.person).pipe(provideSql))
    )
      return true;
    return yield* invalid(
      `Only ${setter === undefined ? "whoever asked for it" : `${setter.name} (who asked for it)`}, the owner or a co-owner can change it.`,
    );
  });
  /** The handle of the person a deferral will ask or chase, as the deferral flow reads it. */
  const askedHandle = Effect.fn("LeadMemory.askedHandle")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    input: typeof DeferInput.Type,
  ) {
    if (input.onDue !== "ask" && input.onDue !== "chase")
      return yield* invalid("ask names who to ask or chase: set onDue to ask or chase.");
    const named = yield* personNamed(ctx.orgId, input.ask ?? "").pipe(provideSql);
    if (named._tag !== "found")
      return yield* new AvalonChatError({
        reason: "not_found",
        message: `ask: ${personMiss(input.ask ?? "", named)}`,
      });
    const [person] = yield* sql<{ handle: string }>`SELECT handle FROM avalon_people
      WHERE org_id = ${ctx.orgId} AND person_id = ${named.item.id} AND removed_at IS NULL
      ORDER BY person_id`;
    if (person === undefined) return yield* missing();
    return person.handle;
  });
  /** On a turn someone else reads: the item is a reminder its asker set, in their chat with this lead. */
  const askersOwnReminder = Effect.fn("LeadMemory.askersOwnReminder")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    head: MemoryItemHead,
    sourceEventId: string,
  ) {
    if (head.on_due !== "remind" || head.chat === undefined) return false;
    const source = (yield* writerAuthority.resolve(ctx.orgId, ctx.wakeupId)).sources.get(
      sourceEventId,
    );
    if (
      source !== undefined &&
      (source.trust === "owner" || source.trust === "member") &&
      source.saidBy === head.said_by &&
      source.source.startsWith(`${STORED_ID.prefix}chat:${head.chat}:`) &&
      (yield* askersDirectChat(ctx, head.chat).pipe(provideSql))
    )
      return true;
    return yield* chatsOwn(ctx, head, sourceEventId);
  });
  /**
   * Who said the cited message and where, from stored rows: a person's own message in the chat
   * this turn answers. Their names are kept as they were then, for the owner's index.
   */
  const speaker = Effect.fn("LeadMemory.speaker")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    eventId: string,
  ) {
    const chat = yield* turnChat(ctx).pipe(provideSql);
    const [row] = yield* sql<{
      person: string;
      chat: string;
      name: string;
      title: string | null;
      kind: string;
    }>`SELECT m.author_person_id AS person, m.chat_id AS chat, p.display_name AS name,
        c.title, c.kind
      FROM avalon_events e
      JOIN avalon_messages m ON m.org_id = e.org_id AND ${sql.literal(typedSql("m"))}
        AND m.message_id = json_extract(e.json, '$.messageId')
        AND m.chat_id = json_extract(e.json, '$.chatId')
      JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.author_person_id
      JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
      WHERE e.org_id = ${ctx.orgId} AND e.agent_id = ${ctx.agentId}
        AND e.wakeup_id = ${ctx.wakeupId} AND e.event_id = ${eventId} AND e.tag = 'chat.message'
      ORDER BY e.event_id`;
    if (row === undefined || chat?.chatId !== row.chat) return undefined;
    return {
      person: AvalonPersonId.make(row.person),
      chat: AvalonChatId.make(row.chat),
      name: row.name,
      chat_name: row.title ?? (row.kind === "direct" ? "a direct chat" : "a group"),
    };
  });
  /** The lead's owner and message words, when the cited event is their own message in this turn. */
  const ownerSaid = Effect.fn("LeadMemory.ownerSaid")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    eventId: string,
  ) {
    const [row] = yield* sql<{ owner: string; body: string }>`SELECT m.author_person_id AS owner,
        m.body
      FROM avalon_events e
      JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
      JOIN avalon_messages m ON m.org_id = e.org_id AND ${sql.literal(typedSql("m"))}
        AND m.message_id = json_extract(e.json, '$.messageId')
        AND m.chat_id = json_extract(e.json, '$.chatId')
        AND (m.author_person_id = a.owner_person_id
          OR ${sql.literal(ownerLevelSql("m.org_id", "m.author_person_id"))})
      WHERE e.org_id = ${ctx.orgId} AND e.agent_id = ${ctx.agentId}
        AND e.wakeup_id = ${ctx.wakeupId} AND e.event_id = ${eventId} AND e.tag = 'chat.message'
      ORDER BY e.event_id`;
    return row === undefined
      ? undefined
      : { person: AvalonPersonId.make(row.owner), body: row.body };
  });
  const personalSetups = Semaphore.makeUnsafe(1);
  // The item cap spans all leads, including a reminder still staged in a different lead's turn.
  const lockedSetup = <A, E, R>(
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    operation: Effect.Effect<A, E, R>,
  ) => locked(orgId, agentId, personalSetups.withPermits(1)(operation));
  const memberOnly =
    "Teammates can only set schedules and reminders for themselves, from their own message in their direct chat with this agent.";
  const ownerOnly =
    "Only the owner's own message can set up a scheduled task. Ask the owner to say what to run and when.";
  const typedWords = Effect.fn("LeadMemory.typedWords")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    eventId: string,
  ) {
    const [said] = yield* sql<{ body: string }>`SELECT m.body FROM avalon_events e
      JOIN avalon_messages m ON m.org_id = e.org_id
        AND m.message_id = json_extract(e.json, '$.messageId')
        AND m.chat_id = json_extract(e.json, '$.chatId')
      WHERE e.org_id = ${ctx.orgId} AND e.wakeup_id = ${ctx.wakeupId} AND e.event_id = ${eventId}
        AND ${sql.literal(typedSql("m"))}`;
    return said === undefined ? undefined : splitTypedText(said.body).typedText;
  });
  /** A follow-up for someone they named, in their own words: outside text read since didn't ask it. */
  const typedReminder = Effect.fn("LeadMemory.typedReminder")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    input: typeof DeferInput.Type,
  ) {
    const typed = yield* typedWords(ctx, input.sourceEventId);
    const [first = ""] = (input.ask ?? "").split(/\s+/);
    return typed !== undefined && saysOnly(typed, `${first} ${input.what}`);
  });
  const scheduledSetup = Effect.fn("LeadMemory.scheduledSetup")(function* (
    scope: McpInvocationScope,
    input: typeof ScheduleInput.Type | typeof DeferInput.Type,
  ) {
    const { ctx, audience } = yield* turn(scope);
    const schedule = !("onDue" in input);
    const asker = yield* turnAsker(ctx).pipe(provideSql);
    const member = asker !== null && !(yield* ownerLevel(ctx.orgId, asker).pipe(provideSql));
    const place = member ? undefined : yield* placeFor(ctx, input);
    if (
      place !== undefined &&
      audience !== "owner_only" &&
      !(
        place.alone ||
        place.shared ||
        (!schedule &&
          input.onDue === "remind" &&
          (yield* askersDirectChat(ctx, input.chatId).pipe(provideSql)))
      )
    )
      return yield* invalid(SHARED_REFUSAL);
    // A follow-up to ask someone else waits on its card (`defer`); a chase would reach them untapped.
    if (
      !schedule &&
      input.ask !== undefined &&
      input.onDue !== "ask" &&
      (yield* outsideStamp(ctx).pipe(provideSql)) !== undefined &&
      !(yield* typedReminder(ctx, input))
    )
      return yield* invalid(OUTSIDE_REFUSAL);
    yield* checkSource(ctx, input.sourceEventId);
    const source = (yield* writerAuthority.resolve(ctx.orgId, ctx.wakeupId)).sources.get(
      input.sourceEventId,
    );
    if (source === undefined) return yield* missing();
    if (member) {
      const speaker = yield* ownTypedTurn(ctx).pipe(provideSql);
      if (
        speaker === null ||
        speaker.personId !== asker ||
        speaker.chatId !== input.chatId ||
        !speaker.eventIds.includes(input.sourceEventId) ||
        source.trust !== "member" ||
        (!schedule &&
          ((input.onDue !== "remind" && input.onDue !== "ask" && input.onDue !== "start") ||
            input.ask !== undefined))
      )
        return yield* invalid(memberOnly);
      const access = yield* personAccess(sql, ctx.orgId, asker);
      if (access?.access !== "member") return yield* invalid(memberOnly);
      return {
        ctx,
        chatId: AvalonChatId.make(speaker.chatId),
        forChat: false,
        source,
        member: asker,
        setter: asker,
      };
    }
    if (place === undefined) return yield* invalid(memberOnly);
    if (!schedule) {
      if (audience !== "owner_only" && input.onDue !== "remind")
        return yield* invalid(SHARED_REFUSAL);
      if (audience !== "owner_only" && !(yield* ownerSaid(ctx, input.sourceEventId)))
        return yield* invalid(memberOnly);
      return { ctx, chatId: place.chatId, forChat: place.shared, source };
    }
    const owner = source.trust === "owner" ? yield* ownerSaid(ctx, input.sourceEventId) : undefined;
    if (owner === undefined) return yield* invalid(ownerOnly);
    return { ctx, chatId: place.chatId, forChat: place.shared, source, setter: owner.person };
  });
  const checkSource = Effect.fn("LeadMemory.checkSource")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    eventId: string,
  ) {
    const [row] =
      yield* sql`SELECT 1 FROM avalon_events WHERE org_id = ${ctx.orgId} AND agent_id = ${ctx.agentId} AND wakeup_id = ${ctx.wakeupId} AND event_id = ${eventId}`;
    if (!row) return yield* missing();
  });
  const reused = (key: string) =>
    invalid(
      `Memory item ${key.slice("item:".length)} was already written differently in this wake-up. Repeat the same call, or use a new id.`,
    );
  const receipt = Effect.fn("LeadMemory.receipt")(function* <E>(
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    key: string,
    request: unknown,
    operation: Effect.Effect<void, E>,
  ) {
    const digest = yield* hash(request);
    const [prior] = yield* sql<{
      request_hash: string;
    }>`SELECT request_hash FROM avalon_lead_tool_calls WHERE org_id = ${ctx.orgId} AND wakeup_id = ${ctx.wakeupId} AND call_key = ${key}`;
    if (prior && prior.request_hash !== digest) return yield* reused(key);
    // Identical retries may re-stage; the writer reports lost sessions after restart.
    yield* operation;
    const inserted =
      yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash) VALUES (${ctx.orgId}, ${ctx.wakeupId}, ${key}, ${digest}) ON CONFLICT DO NOTHING RETURNING request_hash`;
    if (inserted.length === 0) {
      const [stored] = yield* sql<{
        request_hash: string;
      }>`SELECT request_hash FROM avalon_lead_tool_calls WHERE org_id = ${ctx.orgId} AND wakeup_id = ${ctx.wakeupId} AND call_key = ${key}`;
      if (stored?.request_hash !== digest) return yield* reused(key);
    }
    return inserted.length > 0;
  });
  /** Whether this exact call already went through in this wake-up. */
  const receipted = Effect.fn("LeadMemory.receipted")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    key: string,
    request: unknown,
  ) {
    const digest = yield* hash(request);
    const [prior] = yield* sql<{
      request_hash: string;
    }>`SELECT request_hash FROM avalon_lead_tool_calls WHERE org_id = ${ctx.orgId} AND wakeup_id = ${ctx.wakeupId} AND call_key = ${key}`;
    return prior?.request_hash === digest;
  });
  /** What a due run that can no longer be stopped handed on, by its state (`deferralFlow`). */
  const handedOffBy = (run: { readonly state: string; readonly onDue: string }) =>
    run.state === "chased"
      ? ("ping" as const)
      : run.state === "started"
        ? run.onDue === "ask"
          ? ("ask" as const)
          : ("start" as const)
        : ("reminder" as const);
  const HANDED_OFF = {
    start: "the work to an agent",
    ask: "the ask to an agent",
    ping: "its ping",
    reminder: "its reminder",
  } as const;
  const cancelNote = (done: {
    readonly outcome: "stopped" | "not_armed" | "handed_off";
    readonly handedOff?: keyof typeof HANDED_OFF;
  }) =>
    done.outcome === "stopped"
      ? STOPPED
      : done.outcome === "not_armed"
        ? "Cancelled: nothing had been armed yet."
        : `Not stopped: its due run already handed off ${HANDED_OFF[done.handedOff ?? "start"]}.`;
  /** Once: which lead cancelled or replaced their reminder, on their own word. */
  const tellMaker = (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    other: { readonly personId: string; readonly by: string },
    head: MemoryItemHead,
    replacing: boolean,
  ) =>
    tell({
      orgId: ctx.orgId,
      personId: other.personId,
      news: [
        {
          id: `${STORED_ID.reminderChanged}${head.id}`,
          title: clipTitle(head.title),
          line: `${other.by} ${replacing ? "replaced" : "cancelled"} this reminder`,
          loud: "silent",
        },
      ],
    }).pipe(provideSql);
  /**
   * Another lead's one-time reminder, set in an owner-level person's direct chat with it by them or
   * no one, changed on their own typed word in their direct chat with this lead, no outside read.
   * By decision the wake-up need only hold that word: the rest of an owner-only one is his own
   * agents' text, and a teammate's or outside text already turns this off.
   */
  const ownersOther = Effect.fn("LeadMemory.ownersOther")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    head: MemoryItemHead,
    sourceEventId: string,
  ) {
    if (
      head.kind !== "deferral" ||
      head.every !== undefined ||
      head.for_chat === true ||
      head.chat === undefined ||
      head.source_event === undefined ||
      (yield* effectiveAudience(ctx).pipe(provideSql)) !== "owner_only"
    )
      return undefined;
    const asker = yield* speaker(ctx, sourceEventId);
    const [typed] = yield* sql`SELECT 1 FROM avalon_events e JOIN avalon_messages m
        ON m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
        AND m.chat_id = json_extract(e.json, '$.chatId') AND ${sql.literal(ownTypedSql("m"))}
      WHERE e.org_id = ${ctx.orgId} AND e.event_id = ${sourceEventId}
        AND json_extract(e.json, '$.origin') IS NULL ORDER BY e.event_id`;
    if (
      asker === undefined ||
      typed === undefined ||
      !(yield* ownerLevel(ctx.orgId, asker.person).pipe(provideSql)) ||
      (yield* directChatWith(sql, ctx.orgId, asker.person, ctx.agentId)) !== asker.chat
    )
      return undefined;
    const [maker] = yield* sql<{ agentId: string; by: string }>`SELECT e.agent_id AS "agentId",
        me.name AS by
      FROM avalon_events e
      JOIN avalon_agents a ON a.org_id = e.org_id AND a.agent_id = e.agent_id
      JOIN avalon_agents mine ON mine.org_id = e.org_id AND mine.agent_id = ${ctx.agentId}
        AND mine.owner_person_id = a.owner_person_id
      JOIN avalon_leads me ON me.org_id = e.org_id AND me.agent_id = mine.agent_id
      WHERE e.org_id = ${ctx.orgId} AND e.event_id = ${head.source_event}
        AND e.agent_id <> ${ctx.agentId} ORDER BY e.event_id`;
    if (
      maker === undefined ||
      (yield* directChatWith(sql, ctx.orgId, asker.person, maker.agentId)) !== head.chat
    )
      return undefined;
    const setter = yield* askerOf(sql, ctx.orgId, head.said_by);
    if (setter !== undefined && setter.personId !== asker.person) return undefined;
    return { personId: asker.person, by: maker.by };
  });
  /** A schedule's instruction and title. */
  const scheduleTexts = Effect.fnUntraced(function* (schedule: AvalonSchedules.AvalonSchedule) {
    const task = yield* AvalonSchedules.readNativeTask(sql, schedule.taskId);
    return task === undefined ? [] : [task.prompt, task.title];
  });
  /** The stamp a schedule or deferral was made under, with the instruction text it holds now. */
  const markedItem = Effect.fn("LeadMemory.markedItem")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    itemId: AvalonMemoryItemId,
  ) {
    const schedule = yield* AvalonSchedules.readSchedule(sql, ctx.orgId, itemId);
    if (schedule !== undefined) {
      const stamp = yield* itemSource(ctx.orgId, schedule.scheduleId, schedule.sourceEvent).pipe(
        provideSql,
      );
      if (stamp === undefined) return undefined;
      return { stamp, texts: yield* scheduleTexts(schedule) };
    }
    const staged = (yield* setUpHere(ctx, itemId, "deferral").pipe(provideSql))
      ? yield* writer.stagedDeferral(ctx.orgId, ctx.wakeupId, itemId)
      : undefined;
    const item =
      staged ??
      (yield* memory
        .readItemQuietly(ctx.orgId, itemId, "triggers")
        .pipe(Effect.orElseSucceed(() => undefined)));
    const stamp = yield* itemSource(ctx.orgId, itemId, item?.head.source_event).pipe(provideSql);
    if (stamp === undefined) return undefined;
    return {
      stamp,
      texts: item === undefined ? [] : [item.head.what ?? "", item.head.title, item.body],
    };
  });
  /**
   * The stamp a new or replacing schedule or deferral is saved under: the turn's own, plus the
   * replaced item's unless the person's own typed words replaced its instruction text. An edit
   * never erases a mark (the rule records and memory use).
   */
  const scheduledStamp = Effect.fn("LeadMemory.scheduledStamp")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    input: {
      readonly sourceEventId: string;
      readonly what: string;
      readonly title?: string | undefined;
    },
    prior: { readonly stamp: string; readonly texts: ReadonlyArray<string> } | undefined,
  ) {
    return yield* replacementStamp(
      ctx,
      input.sourceEventId,
      [input.what, input.title ?? ""],
      prior,
    ).pipe(provideSql);
  });
  /** After outside text, wording that is new and not the person's own waits for a tap. */
  const scheduleNeedsTap = Effect.fn("LeadMemory.scheduleNeedsTap")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    input: typeof ScheduleInput.Type,
  ) {
    if ((yield* outsideStamp(ctx).pipe(provideSql)) === undefined) return false;
    const replaced =
      input.replaces === undefined
        ? undefined
        : yield* AvalonSchedules.readSchedule(sql, ctx.orgId, input.replaces);
    const kept = replaced === undefined ? [] : yield* scheduleTexts(replaced);
    const fresh = [input.what, input.title ?? ""].filter(
      (text) => text !== "" && !kept.includes(text),
    );
    // No mail can switch what they hear of their own mail, or when, without them.
    if (fresh.length === 0)
      return input.onMail === true || (replaced !== undefined && wishOf(replaced) !== undefined);
    const typed = yield* typedWords(ctx, input.sourceEventId);
    return typed === undefined || !askedInOwnWords(typed, fresh, 2 / 3);
  });
  const checkCancel = Effect.fn("LeadMemory.checkCancel")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    itemId: AvalonMemoryItemId,
  ) {
    if (!(yield* outsideToolAllowed(ctx, "avalon_cancel", { itemId }).pipe(provideSql)))
      return yield* invalid(OUTSIDE_REFUSAL);
  });
  /**
   * Only the lead that set an item up cancels it, asked from the chat it was set up in or that
   * lead's owner chat, or another lead's on the owner's word (`ownersOther`). The run stops in the
   * same transaction as the checks; memory follows at commit.
   */
  const cancelOwn = Effect.fn("LeadMemory.cancelOwn")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    itemId: AvalonMemoryItemId,
    sourceEventId: string,
    /** `replaces` takes only an open item: one already cancelled is refused, as before. */
    replacing = false,
    checkOnly = false,
  ) {
    yield* checkSource(ctx, sourceEventId);
    // A turn someone else reads learns nothing of an item that isn't its asker's own reminder.
    const sharedTurn = (yield* effectiveAudience(ctx).pipe(provideSql)) !== "owner_only";
    // The view triggers arm from, so the lead cancels what would fire, whichever branch holds it.
    const staged = (yield* setUpHere(ctx, itemId, "deferral").pipe(provideSql))
      ? yield* writer.stagedDeferral(ctx.orgId, ctx.wakeupId, itemId)
      : undefined;
    const read = yield* Effect.exit(
      staged === undefined
        ? memory.readItemQuietly(ctx.orgId, itemId, "triggers")
        : Effect.succeed(staged),
    );
    if (Exit.isFailure(read) && sharedTurn) return yield* invalid(SHARED_REFUSAL);
    const item = yield* read;
    const head = item.head;
    const askers = head.kind === "deferral" && (yield* askersOwnReminder(ctx, head, sourceEventId));
    if (sharedTurn && !askers) return yield* invalid(SHARED_REFUSAL);
    if (head.kind !== "deferral")
      return yield* invalid(`${itemId} is not a deferral or scheduled task.`);
    const other = sharedTurn ? undefined : yield* ownersOther(ctx, head, sourceEventId);
    // Cancelled already, by this lead or the owner's card: a repeat cancel changes nothing.
    const already = head.status === "cancelled" && !replacing;
    if (
      (head.status !== "open" && !already) ||
      head.invalid_at !== null ||
      head.superseded_by !== null
    )
      return yield* invalid(
        `${itemId} is already ${head.status === "open" ? "closed" : head.status}.`,
      );
    const allowed = yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* checkCancel(ctx, itemId);
        if (yield* aborted(ctx).pipe(provideSql)) return "shared" as const;
        const shared =
          (yield* effectiveAudience(ctx).pipe(Effect.provideService(SqlClient.SqlClient, sql))) !==
          "owner_only";
        if (shared && !askers) return "shared" as const;
        const [creator] =
          head.source_event === undefined
            ? []
            : yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM avalon_events
                WHERE org_id = ${ctx.orgId} AND event_id = ${head.source_event} ORDER BY event_id`;
        if (other === undefined) {
          if (creator?.agentId !== ctx.agentId) return false;
          const [lead] = yield* sql<{ ownerChatId: string }>`SELECT owner_chat_id AS "ownerChatId"
            FROM avalon_leads WHERE org_id = ${ctx.orgId} AND agent_id = ${ctx.agentId} ORDER BY agent_id`;
          if (lead === undefined) return false;
          const asked = yield* deferralOrigin(
            sql,
            ctx.orgId,
            { source_event: AvalonEventId.make(sourceEventId), chat: undefined },
            { agentId: ctx.agentId, ownerChatId: AvalonChatId.make(lead.ownerChatId) },
          );
          if (asked !== undefined && asked.chatId !== head.chat) return false;
        }
        if (checkOnly || staged !== undefined) return { outcome: "stopped" as const };
        const now = yield* Clock.currentTimeMillis;
        if (head.every !== undefined) {
          yield* pauseTriggers(ctx.orgId, [scheduledTaskTriggerId(itemId)], now).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          );
          return { outcome: "stopped" as const };
        }
        const stopped = yield* cancelDeferralRun({ orgId: ctx.orgId, itemId, now }).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        const [run] = stopped
          ? []
          : yield* sql<{ state: string; onDue: string }>`SELECT state, on_due AS "onDue"
              FROM avalon_deferral_runs WHERE org_id = ${ctx.orgId} AND item_id = ${itemId}`;
        const done =
          stopped || run?.state === "undone"
            ? { outcome: "stopped" as const }
            : run === undefined || run.state === "disarmed"
              ? { outcome: already ? ("stopped" as const) : ("not_armed" as const) }
              : { outcome: "handed_off" as const, handedOff: handedOffBy(run) };
        if (other !== undefined && !already && !replacing && done.outcome !== "handed_off")
          yield* tellMaker(ctx, other, head, false);
        return done;
      }),
    );
    if (allowed === "shared") return yield* invalid(SHARED_REFUSAL);
    if (!allowed)
      return yield* invalid(
        "Only the agent that set it up can cancel or replace it, from the chat it was set up in or the owner's direct chat.",
      );
    const cancelled = {
      ...allowed,
      title: head.title,
      ...(head.due === null ? {} : { due: head.due }),
      note: cancelNote(allowed),
    };
    if (checkOnly) return { ...cancelled, told: Effect.void };
    if (staged !== undefined) {
      const digest = yield* hash({ cancel: itemId, sourceEventId });
      yield* writer.dropStagedDeferral(ctx.orgId, ctx.wakeupId, itemId);
      yield* dropPersonalReminderSetup(sql, ctx, itemId);
      // An identical retry of the setup must not stage the cancelled deferral again.
      yield* sql`UPDATE avalon_lead_tool_calls SET request_hash = ${digest}
        WHERE org_id = ${ctx.orgId} AND wakeup_id = ${ctx.wakeupId} AND call_key = ${`item:${itemId}`}`;
      return { ...cancelled, told: Effect.void };
    }
    // Already cancelled, or past stopping: a cancel that stopped nothing changes nothing.
    if (already || allowed.outcome === "handed_off") return { ...cancelled, told: Effect.void };
    const { orgId: _org, path, ...frontMatter } = head;
    yield* receipt(
      ctx,
      `item:${itemId}`,
      { cancel: itemId, sourceEventId },
      writer.stage(ctx.orgId, ctx.wakeupId, {
        path,
        content: `---\n${stringify({ ...frontMatter, status: "cancelled" })}---\n${item.body}`,
        sourceEventId,
      }),
    );
    // A replace's maker is told by its caller, once the new item is staged.
    const told = replacing && other !== undefined ? tellMaker(ctx, other, head, true) : Effect.void;
    return { ...cancelled, told };
  });
  /** cancelOwn's rule for a native schedule: its own lead, asked from its chat or the owner chat. */
  const ownSchedule = Effect.fn("LeadMemory.ownSchedule")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    schedule: AvalonSchedules.AvalonSchedule,
    sourceEventId: string,
    /** A cancel of one already cancelled changes nothing, so it isn't refused. */
    cancelling = false,
  ) {
    yield* checkSource(ctx, sourceEventId);
    if (schedule.deletedAt !== null && !cancelling)
      return yield* invalid(`${schedule.scheduleId} is already cancelled.`);
    const typed = yield* ownTypedTurn(ctx).pipe(provideSql);
    if (
      typed !== null &&
      typed.personId === schedule.saidBy &&
      typed.chatId === schedule.chatId &&
      schedule.audience === "owner_only" &&
      schedule.checkIn === 0 &&
      schedule.agentId === ctx.agentId &&
      typed.eventIds.includes(sourceEventId)
    )
      return;
    // Checked again here: a join may have aborted the turn since `notes`.
    if (
      (yield* effectiveAudience(ctx).pipe(provideSql)) !== "owner_only" &&
      !(yield* chatsOwn(
        ctx,
        {
          chat: schedule.chatId,
          source_event: schedule.sourceEvent,
          said_by: schedule.saidBy,
          ...(schedule.audience === "shared" ? { for_chat: true as const } : {}),
        },
        sourceEventId,
      ))
    )
      return yield* invalid(SHARED_REFUSAL);
    const [lead] = yield* sql<{ ownerChatId: string }>`SELECT owner_chat_id AS "ownerChatId"
      FROM avalon_leads WHERE org_id = ${ctx.orgId} AND agent_id = ${ctx.agentId} ORDER BY agent_id`;
    const asked =
      lead === undefined
        ? undefined
        : yield* deferralOrigin(
            sql,
            ctx.orgId,
            { source_event: AvalonEventId.make(sourceEventId), chat: undefined },
            { agentId: ctx.agentId, ownerChatId: AvalonChatId.make(lead.ownerChatId) },
          );
    if (
      lead === undefined ||
      schedule.agentId !== ctx.agentId ||
      (asked !== undefined && asked.chatId !== schedule.chatId)
    )
      return yield* invalid(
        "Only the agent that set it up can cancel or replace it, from the chat it was set up in or the owner's direct chat.",
      );
  });
  /** Heads as the owner reads them in his own turn: a quote only from a message he can open. */
  const ownersView = Effect.fn("LeadMemory.ownersView")(function* <
    H extends { readonly source: string; readonly quote?: string | undefined },
  >(ctx: Effect.Success<ReturnType<typeof resolve>>, heads: ReadonlyArray<H>) {
    const owner = yield* leadOwner(ctx.orgId, ctx.agentId).pipe(provideSql);
    return yield* withReadableQuotes(ctx.orgId, owner, heads).pipe(provideSql);
  });
  /** The one gate on a shared turn's memory writes: none at all while team memory is off. */
  const sharedWrites = Effect.fn("LeadMemory.sharedWrites")(function* (
    orgId: AvalonOrgId,
    audience: TurnAudience,
  ) {
    if (audience !== "owner_only" && !(yield* teamMemoryOn(orgId).pipe(provideSql)))
      return yield* invalid(SHARED_REFUSAL);
  });
  /** The items a shared turn may see, judged and returned from one snapshot of the lead's view. */
  const visibleItems = Effect.fn("LeadMemory.visibleItems")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    audience: TurnAudience,
    latest = true,
  ) {
    const labels = yield* storedLabels(ctx.orgId).pipe(provideSql);
    return (yield* memory.items(ctx.orgId, {
      lead: ctx.agentId,
      wakeup: ctx.wakeupId,
      ...(latest ? { latest: true as const } : {}),
    })).filter((item) => reaches(audience, item, labels));
  });
  /**
   * A shared turn's write the writer refused: one fixed refusal, unless it names an item this
   * turn can see. Never an id, title or count of one it can't.
   */
  const sharedRefusal = Effect.fn("LeadMemory.sharedRefusal")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    audience: TurnAudience,
    error: unknown,
  ) {
    if (isRejected(error) && authorityRejections.has(error.reason)) return failure(error);
    if (isConflict(error)) {
      const visible = new Set<string>(
        (yield* visibleItems(ctx, audience)).map((item) => item.head.id),
      );
      if ((error.shared ?? [{ id: error.existingId }]).every((item) => visible.has(item.id)))
        return failure(error);
    }
    if (isConflict(error) || isRejected(error) || isNotFound(error) || isDuplicate(error))
      return invalid(TEAM_REFUSAL);
    return failure(error);
  });
  /** A create's id from its title, numbered on past what exists or any running wake-up wrote. */
  const freshId = Effect.fn("LeadMemory.freshId")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    input: typeof WriteInput.Type,
    pending: ReadonlySet<string>,
  ) {
    if (input.op !== "create")
      return yield* invalid(`${input.op} needs \`id\`: the item's id, from memory_search.`);
    const taken =
      memory.takenIds === undefined
        ? new Set((yield* memory.items(ctx.orgId)).map((item) => item.head.id))
        : yield* memory.takenIds(ctx.orgId);
    const base = slug(input.item.title, "item");
    for (let n = 1; ; n++) {
      const id = AvalonMemoryItemId.make(n === 1 ? base : `${base}-${n}`);
      if (yield* receipted(ctx, `item:${id}`, { ...input, item: { ...input.item, id } })) return id;
      if (pending.has(id)) continue;
      const [written] = yield* sql`SELECT 1 FROM avalon_lead_tool_calls
          WHERE org_id = ${ctx.orgId} AND call_key = ${`item:${id}`}
            AND (wakeup_id = ${ctx.wakeupId}
              OR wakeup_id IN (
                SELECT wakeup_id FROM avalon_wakeups WHERE org_id = ${ctx.orgId} AND status = 'running'
              ))`;
      if (!taken.has(id) && written === undefined) return id;
    }
  });
  const reserveFreshId = Effect.fn("LeadMemory.reserveFreshId")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    input: typeof WriteInput.Type,
  ) {
    let lock = idLocks.get(ctx.orgId);
    if (!lock) {
      lock = Semaphore.makeUnsafe(1);
      idLocks.set(ctx.orgId, lock);
    }
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        let pending = pendingIds.get(ctx.orgId);
        if (!pending) {
          pending = new Set();
          pendingIds.set(ctx.orgId, pending);
        }
        const id = yield* freshId(ctx, input, pending);
        pending.add(id);
        return id;
      }),
    );
  });
  const stage = Effect.fn("LeadMemory.stage")(function* (
    ctx: Effect.Success<ReturnType<typeof resolve>>,
    audience: TurnAudience,
    input: typeof WriteInput.Type & { readonly item: { readonly id: AvalonMemoryItemId } },
  ) {
    const view = { lead: ctx.agentId, wakeup: ctx.wakeupId, latest: true as const };
    const current = yield* memory
      .readItemQuietly(ctx.orgId, input.item.id, view)
      .pipe(Effect.asSome, Effect.catchTags({ MemoryNotFound: () => Effect.succeedNone }));
    // A turn that read someone's own mailbox saves only what is private to them; an item already
    // theirs stays theirs, written from any turn of theirs (`private_to`).
    const privateFor =
      (yield* memoryPrivateTo(ctx).pipe(provideSql)) ??
      (current._tag === "Some" ? (current.value.head.private_to ?? null) : null);
    if (
      privateFor !== null &&
      current._tag === "Some" &&
      current.value.head.private_to !== privateFor
    )
      return yield* invalid(PRIVATE_NEW_ITEM);
    if (privateFor === null) yield* sharedWrites(ctx.orgId, audience);
    if (input.item.kind === "deferral" && input.op !== "update" && input.op !== "invalidate")
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Use avalon_defer to write deferrals.",
      });
    yield* checkSource(ctx, input.sourceEventId);
    const { body, sensitive: asked, ...given } = input.item;
    const content = contentOf({ head: { ...given, links: given.links ?? [] }, body });
    // The quote is judged with the item's words: it is stored beside them.
    const judged = input.quote === undefined ? content : `${content}\n${input.quote}`;
    if (looksLikeSecret(judged)) return yield* invalid(SECRET_REFUSAL);
    const shared = audience !== "owner_only" && privateFor === null;
    if (shared && (given.kind !== "claim" || input.op === "supersede"))
      return yield* invalid(TEAM_CLAIMS_ONLY);
    // A chat other people read never stores, or says anything about, what is the owner's alone.
    if (shared && (asked || mustBeSensitive(judged))) return yield* invalid(TEAM_REFUSAL);
    const from = shared ? yield* speaker(ctx, input.sourceEventId) : undefined;
    if (shared && from === undefined) return yield* invalid(TEAM_SOURCE);
    // Only the owner's own stored message is the owner's say-so.
    const ownerRow = yield* ownerSaid(ctx, input.sourceEventId);
    if (input.op === "supersede" && (!input.supersedes || input.supersedes === given.id))
      return yield* invalid("supersede needs `supersedes` naming another item's id.");
    if (input.op !== "supersede" && input.supersedes !== undefined)
      return yield* invalid("Only the supersede op takes `supersedes`.");
    const known = yield* storedLabels(ctx.orgId).pipe(provideSql);
    if (shared && current._tag === "Some") {
      // What this turn can't see refuses like any other refused write; what an owner's turn
      // wrote is not its to change.
      if (!reaches(audience, current.value, known)) return yield* invalid(TEAM_REFUSAL);
      if (current.value.head.shared_from?.chat !== from?.chat)
        return yield* invalid(TEAM_OWN_ITEMS);
    }
    if (input.op === "update" || input.op === "invalidate") {
      if (current._tag === "None") return yield* shared ? invalid(TEAM_REFUSAL) : missing();
    }
    const replaced =
      input.op === "supersede" && input.supersedes !== undefined
        ? yield* memory
            .readItemQuietly(ctx.orgId, input.supersedes, {
              lead: ctx.agentId,
              wakeup: ctx.wakeupId,
              latest: true,
            })
            .pipe(Effect.option)
        : Option.none();
    if (
      privateFor !== null &&
      replaced._tag === "Some" &&
      replaced.value.head.private_to !== privateFor
    )
      return yield* invalid(PRIVATE_NEW_ITEM);
    const stored =
      input.op === "create" || current._tag === "None" ? undefined : current.value.head;
    const source =
      given.source !== undefined && given.said_by !== undefined
        ? undefined
        : (yield* writerAuthority.resolve(ctx.orgId, ctx.wakeupId)).sources.get(
            input.sourceEventId,
          );
    if ((given.source === undefined || given.said_by === undefined) && source === undefined)
      return yield* missing();
    const recorded = DateTime.formatIso(DateTime.makeUnsafe(ctx.startedAt));
    const useStored = input.op === "update" || input.op === "invalidate" ? stored : undefined;
    const fields = {
      ...given,
      recorded_at: given.recorded_at ?? useStored?.recorded_at ?? recorded,
      valid_from: given.valid_from ?? useStored?.valid_from ?? recorded,
      invalid_at:
        given.invalid_at === undefined ? (useStored?.invalid_at ?? null) : given.invalid_at,
      superseded_by:
        given.superseded_by === undefined
          ? (useStored?.superseded_by ?? null)
          : given.superseded_by,
      source: given.source ?? source?.source,
      said_by: given.said_by ?? source?.saidBy,
      links: given.links ?? useStored?.links ?? [],
    };
    const sensitiveBefore = (head: MemoryItemHead) => isSensitive(head, known);
    // Only ever more sensitive here: an item the owner alone had stays theirs through an update
    // or a replacement, and `label` is the one way to let the team know it.
    // A turn shown something sensitive may be writing it down, so what it writes stays the owner's.
    const sensitive = shared
      ? false
      : privateFor !== null ||
        (yield* turnSensitive(ctx.orgId, ctx.wakeupId).pipe(provideSql)) ||
        (stored !== undefined && input.op !== "supersede"
          ? asked || sensitiveBefore(stored)
          : asked ||
            mustBeSensitive(judged) ||
            (replaced._tag === "Some" && sensitiveBefore(replaced.value.head)));
    if (sensitive && stored !== undefined && !sensitiveBefore(stored))
      yield* hold(ctx.orgId, stored.id).pipe(provideSql);
    const labels = {
      sensitive,
      ...(privateFor === null ? {} : { private_to: privateFor }),
      ...(shared ? { trust: "member" as const } : {}),
      ...(stored?.shared_from !== undefined
        ? { shared_from: stored.shared_from }
        : from === undefined
          ? {}
          : { shared_from: from }),
      ...(sensitive || stored?.shared_by === undefined ? {} : { shared_by: stored.shared_by }),
    };
    // Another lead's reminder changes only through avalon_cancel, under its gate (`ownersOther`).
    if (current._tag === "Some" && current.value.head.kind === "deferral") {
      const [maker] =
        current.value.head.source_event === undefined
          ? []
          : yield* sql<{ agentId: string }>`SELECT agent_id AS "agentId" FROM avalon_events
              WHERE org_id = ${ctx.orgId} AND event_id = ${current.value.head.source_event}
              ORDER BY event_id`;
      if (maker !== undefined && maker.agentId !== ctx.agentId)
        return yield* invalid(OTHERS_REMINDER);
    }
    if (fields.kind === "deferral") {
      if (current._tag === "None" || current.value.head.kind !== "deferral")
        return yield* invalid(`${fields.id} is not a deferral. Use avalon_defer to make one.`);
      const { orgId: _org, path: _path, ...stored } = current.value.head;
      if (
        (fields.status !== current.value.head.status &&
          !["done", "cancelled"].includes(fields.status)) ||
        body !== current.value.body ||
        Object.entries(fields).some(
          ([key, value]) =>
            key !== "status" &&
            key !== "invalid_at" &&
            JSON.stringify(value) !== JSON.stringify(stored[key as keyof typeof stored]),
        )
      )
        return yield* invalid(
          "A deferral can only be marked done or cancelled, or invalidated; send its other fields unchanged.",
        );
    } else if (fields.chat !== undefined)
      return yield* invalid("Only deferrals carry `chat`. Leave it out.");
    if (input.op === "invalidate" && given.invalid_at == null)
      return yield* invalid("invalidate needs `invalid_at`.");
    const folder = fields.kind === "person" ? "people" : `${fields.kind}s`;
    const path = current._tag === "Some" ? current.value.head.path : `${folder}/${fields.id}.md`;
    const text = `---\n${stringify(
      current._tag === "Some" && fields.kind === "deferral"
        ? {
            ...fields,
            ...labels,
            chat: current.value.head.chat,
            source_event: current.value.head.source_event,
            what: current.value.head.what,
            on_due: current.value.head.on_due,
          }
        : { ...fields, ...labels, ...(input.quote === undefined ? {} : { quote: input.quote }) },
    )}---\n${body}`;
    const written = yield* parseFrontMatter(ctx.orgId, path, text, true);
    const saved = fingerprint({ head: written.frontMatter, body: written.body });
    const turnStamp = yield* outsideStamp(ctx).pipe(provideSql);
    const turnTypedByPerson =
      turnStamp !== undefined
        ? false
        : yield* turnAllTypedByPerson(ctx, input.sourceEventId).pipe(provideSql);
    const prior =
      current._tag === "Some"
        ? current.value
        : replaced._tag === "Some"
          ? replaced.value
          : undefined;
    const survives =
      prior !== undefined &&
      stampedTextSurvives(
        [prior.head.title, prior.body, prior.head.asker_wrote ?? ""],
        [written.frontMatter.title, written.body],
      );
    const readByAgent =
      prior !== undefined &&
      (yield* labelledReadByAgent(ctx, "memory", prior.head.id).pipe(provideSql));
    const outsideSource =
      turnStamp !== undefined
        ? turnStamp
        : turnTypedByPerson && prior !== undefined && !survives && !readByAgent
          ? null
          : undefined;
    const owner = ownerRow?.person;
    const first = yield* receipt(
      ctx,
      `item:${fields.id}`,
      input,
      Effect.gen(function* () {
        const staged = yield* writer
          .stage(ctx.orgId, ctx.wakeupId, {
            path,
            content: text,
            sourceEventId: input.sourceEventId,
            ...(input.supersedes === undefined ? {} : { supersedes: input.supersedes }),
            ...(outsideSource === undefined ? {} : { outsideSource }),
          })
          .pipe(Effect.result);
        if (staged._tag === "Failure") {
          return yield* shared
            ? Effect.fail(yield* sharedRefusal(ctx, audience, staged.failure))
            : Effect.fail(staged.failure);
        }
        if (
          prior !== undefined &&
          prior.head.id !== fields.id &&
          readByAgent &&
          outsideSource === undefined
        )
          yield* markLabelledRead(ctx, "memory", fields.id).pipe(provideSql);
        // Who may know what was just written, from stored rows alone: the owner's own message
        // or a teammate's own words let the team know it; anything else stays the owner's.
        if (sensitive) return;
        if (shared || owner !== undefined)
          yield* authorise(
            ctx.orgId,
            fields.id,
            saved,
            owner !== undefined ? "owner_message" : "teammate",
          ).pipe(provideSql);
      }),
    );
    // The writer keeps a new note as the agent's own when its quote isn't in the cited message.
    const cited = (yield* writerAuthority.resolve(ctx.orgId, ctx.wakeupId)).sources.get(
      input.sourceEventId,
    );
    const savedAsOwn =
      current._tag === "None" &&
      fields.kind !== "deferral" &&
      (written.frontMatter.trust === "owner" || written.frontMatter.trust === "member") &&
      (cited?.trust === "owner" || cited?.trust === "member") &&
      !quoteMatches(input.quote, cited.text);
    return {
      itemId: fields.id,
      newSharedClaim: first && shared && fields.kind === "claim",
      savedAsOwn,
    };
  });
  const outsideLabelsOf = Effect.fn("LeadMemory.outsideLabelsOf")(function* (
    orgId: AvalonOrgId,
    itemIds: ReadonlyArray<string>,
  ) {
    if (itemIds.length === 0) return new Map<string, string>();
    const rows = yield* sql<{ itemId: string; outsideSource: string }>`
      SELECT item_id AS "itemId", outside_source AS "outsideSource"
      FROM avalon_memory_labels
      WHERE org_id = ${orgId} AND item_id IN ${sql.in(itemIds)} AND outside_source IS NOT NULL`;
    return new Map(rows.map((row) => [row.itemId, row.outsideSource] as const));
  });
  return LeadMemory.of({
    search: Effect.fn("LeadMemory.search")(function* (scope, input) {
      const { ctx, audience } = yield* turn(scope);
      const reader =
        (yield* privateTo(ctx).pipe(
          provideSql,
          Effect.orElseSucceed(() => null),
        )) ?? undefined;
      if (audience !== "owner_only") {
        // Only by what the turn may read, so no filter tells it about the fields it may not.
        if (
          input.status !== undefined ||
          input.dueBefore !== undefined ||
          input.dueAfter !== undefined ||
          input.reviewOverdue !== undefined ||
          input.saidBy !== undefined
        )
          return yield* invalid(TEAM_FILTERS);
        // Filtered before the limit and the duplicate flag, so neither counts what is left out.
        const needle = input.text?.toLowerCase();
        const visible = (yield* visibleItems(ctx, audience, false)).filter(
          (item) =>
            (input.kind === undefined || item.head.kind === input.kind) &&
            (input.linksTo === undefined || item.head.links.includes(input.linksTo)) &&
            (needle === undefined || Memory.matchesMemoryText(item, needle)),
        );
        const counts = new Map<string, number>();
        for (const { head } of visible) counts.set(head.id, (counts.get(head.id) ?? 0) + 1);
        const shown = visible.slice(0, input.limit ?? 50);
        const outside = yield* outsideLabelsOf(
          ctx.orgId,
          shown.map((item) => item.head.id),
        );
        const renderedOutside = new Map<string, string>();
        for (const [itemId, stamp] of outside)
          renderedOutside.set(
            itemId,
            yield* renderLabelledForAgent({
              turn: ctx,
              kind: "memory",
              id: itemId,
              stamp,
              detailed: false,
              reader,
            }).pipe(provideSql),
          );
        return shown.map((item) => {
          const { body: _body, ...head } = shareable(item);
          const afterReading = renderedOutside.get(item.head.id);
          return {
            ...head,
            duplicate: (counts.get(item.head.id) ?? 0) > 1,
            ...(afterReading === undefined ? {} : { afterReading }),
          };
        });
      }
      const dueBefore =
        input.dueBefore === undefined ? undefined : memoryDateMillis(input.dueBefore);
      const dueAfter = input.dueAfter === undefined ? undefined : memoryDateMillis(input.dueAfter);
      if (
        (dueBefore !== undefined && !Number.isFinite(dueBefore)) ||
        (dueAfter !== undefined && !Number.isFinite(dueAfter))
      )
        return yield* invalid("Memory search filters are invalid.");
      const found = yield* memory.query(
        ctx.orgId,
        {
          ...(input.kind === undefined ? {} : { kind: input.kind }),
          ...(input.saidBy === undefined ? {} : { saidBy: input.saidBy }),
          ...(input.text === undefined ? {} : { text: input.text }),
          ...(input.linksTo === undefined ? {} : { linksTo: input.linksTo }),
        },
        { lead: ctx.agentId, wakeup: ctx.wakeupId },
      );
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      // Deferrals carry their run's status and due, so status/due/review filters run after `withRuns`.
      const projected = (yield* withRuns(ctx.orgId, found).pipe(provideSql)).filter(
        (item) =>
          (input.status === undefined ||
            (input.status === "open" ? openBy(item, now) : item.status === input.status)) &&
          (dueBefore === undefined || memoryDateMillis(item.due) <= dueBefore) &&
          (dueAfter === undefined || memoryDateMillis(item.due) >= dueAfter) &&
          (input.reviewOverdue === undefined || reviewOverdueBy(item, now) === input.reviewOverdue),
      );
      const counts = new Map<string, number>();
      for (const item of projected) counts.set(item.id, (counts.get(item.id) ?? 0) + 1);
      const shown = projected.slice(0, input.limit ?? 50);
      const outside = yield* outsideLabelsOf(
        ctx.orgId,
        shown.map((item) => item.id),
      );
      const renderedOutside = new Map<string, string>();
      for (const [itemId, stamp] of outside)
        renderedOutside.set(
          itemId,
          yield* renderLabelledForAgent({
            turn: ctx,
            kind: "memory",
            id: itemId,
            stamp,
            detailed: true,
            reader,
          }).pipe(provideSql),
        );
      const made = shown.flatMap((item) =>
        item.kind === "deferral" && item.source_event !== undefined ? [item.source_event] : [],
      );
      const makers = new Map(
        made.length === 0
          ? []
          : (yield* sql<{ eventId: string; name: string }>`SELECT e.event_id AS "eventId", l.name
              FROM avalon_events e JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
              WHERE e.org_id = ${ctx.orgId} AND e.event_id IN ${sql.in(made)}
                AND e.agent_id <> ${ctx.agentId} ORDER BY e.event_id`).map(
              (row) => [row.eventId, row.name] as const,
            ),
      );
      return shown.map((item) => {
        const afterReading = renderedOutside.get(item.id);
        return {
          id: item.id,
          kind: item.kind,
          title: item.title,
          ...(item.what === undefined
            ? {}
            : {
                what: cutText(item.what, SEARCH_WHAT_CHARS),
              }),
          status: item.status,
          due: item.due,
          reviewOverdue: reviewOverdueBy(item, now),
          ...(item.invalid_at === null ? {} : { misleading: true as const }),
          ...(item.superseded_by === null ? {} : { supersededBy: item.superseded_by }),
          duplicate: (counts.get(item.id) ?? 0) > 1,
          ...(item.source_event !== undefined && makers.has(item.source_event)
            ? { agent: makers.get(item.source_event)! }
            : {}),
          ...(afterReading === undefined ? {} : { afterReading }),
        };
      });
    }, Effect.mapError(failure)),
    read: Effect.fn("LeadMemory.read")(function* (scope, input) {
      const { ctx, audience } = yield* turn(scope);
      const shared = audience !== "owner_only";
      // In a shared turn only what it may see exists, judged on the very item returned: one it
      // can't see reads as not found, unrecorded, and a hidden duplicate changes nothing.
      const labels = shared ? yield* storedLabels(ctx.orgId).pipe(provideSql) : undefined;
      const item = yield* memory.readItem(
        ctx.orgId,
        input.id,
        { lead: ctx.agentId, wakeup: ctx.wakeupId },
        labels === undefined ? undefined : (candidate) => reaches(audience, candidate, labels),
      );
      const reader =
        (yield* privateTo(ctx).pipe(
          provideSql,
          Effect.orElseSucceed(() => null),
        )) ?? undefined;
      const outside = yield* outsideLabelsOf(ctx.orgId, [item.head.id]);
      const stamp = outside.get(item.head.id);
      const afterReading =
        stamp === undefined
          ? undefined
          : yield* renderLabelledForAgent({
              turn: ctx,
              kind: "memory",
              id: item.head.id,
              stamp,
              detailed: !shared,
              reader,
            }).pipe(provideSql);
      // Review dates and invalidation are not in the projection, so a shared turn never gets them.
      if (shared)
        return {
          item: shareable(item),
          ...(afterReading === undefined ? {} : { afterReading }),
        };
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const [head] = yield* ownersView(
        ctx,
        yield* withRuns(ctx.orgId, [item.head]).pipe(provideSql),
      );
      return {
        ...item,
        head: head!,
        reviewOverdue: reviewOverdueBy(item.head, now),
        misleading: item.head.invalid_at !== null,
        ...(afterReading === undefined ? {} : { afterReading }),
      };
    }, Effect.mapError(failure)),
    write: Effect.fn("LeadMemory.write")(function* (scope, input) {
      const { ctx, audience } = yield* turn(scope);
      const note = Effect.fn("LeadMemory.recordWrite")(
        function* (
          rule: "memory.claim" | "memory.claims_only" | "memory.secret" | "memory.private",
        ) {
          const from = yield* speaker(ctx, input.sourceEventId);
          yield* AvalonBlocks.record({
            ...ctx,
            chatId: from?.chat,
            personId: from?.person ?? (yield* AvalonBlocks.turnAsker(ctx)),
            rule,
            attempted: "memory_write",
            place: audience === "owner_only" ? "owner" : "shared",
          });
        },
        provideSql,
        Effect.catchCause(() =>
          Effect.logWarning("Avalon Flow couldn't identify a blocked memory write", {
            dropped: 1,
          }),
        ),
      );
      const { itemId, newSharedClaim, savedAsOwn } = yield* locked(
        ctx.orgId,
        ctx.agentId,
        Effect.gen(function* () {
          // Again under the lock: who reads the turn may have changed since.
          const now = yield* turn(scope);
          if (input.item.id !== undefined)
            return yield* stage(now.ctx, now.audience, {
              ...input,
              item: { ...input.item, id: input.item.id },
            });
          return yield* Effect.acquireUseRelease(
            reserveFreshId(now.ctx, input),
            (id) => stage(now.ctx, now.audience, { ...input, item: { ...input.item, id } }),
            (id) =>
              Effect.sync(() => {
                const pending = pendingIds.get(now.ctx.orgId);
                pending?.delete(id);
                if (pending?.size === 0) pendingIds.delete(now.ctx.orgId);
              }),
          );
        }),
      ).pipe(
        Effect.tapError((error) => {
          if (!isChatError(error)) return Effect.void;
          const { message } = error;
          if (message === TEAM_CLAIMS_ONLY) return note("memory.claims_only");
          if (message === SECRET_REFUSAL) return note("memory.secret");
          if (message === TEAM_REFUSAL) return note("memory.private");
          return Effect.void;
        }),
      );
      if (newSharedClaim) yield* note("memory.claim");
      return savedAsOwn ? { itemId, note: SAVED_AS_OWN } : { itemId };
    }, Effect.mapError(writeFailure)),
    label: Effect.fn("LeadMemory.label")(function* (scope, input) {
      const ctx = yield* notes(scope);
      return yield* locked(
        ctx.orgId,
        ctx.agentId,
        Effect.gen(function* () {
          const ctx = yield* notes(scope);
          yield* checkSource(ctx, input.sourceEventId);
          // Letting the team know is a disclosure: only an owner's own message in this turn decides it.
          const said = input.sensitive ? undefined : yield* speaker(ctx, input.sourceEventId);
          if (
            !input.sensitive &&
            (said === undefined || !(yield* ownerLevel(ctx.orgId, said.person).pipe(provideSql)))
          )
            return yield* invalid(SHARE_NEEDS_OWNER);
          const owner = said?.person;
          const itemIds = [...new Set(input.itemIds)];
          // Every item is found before any is changed, so a bad id changes none of them.
          const items = yield* Effect.forEach(itemIds, (itemId) =>
            memory.readItemQuietly(ctx.orgId, itemId, {
              lead: ctx.agentId,
              wakeup: ctx.wakeupId,
              latest: true,
            }),
          );
          for (const item of items) {
            const { orgId: _org, path, shared_by: _before, ...frontMatter } = item.head;
            // Sensitive at once, ahead of the commit.
            if (input.sensitive) yield* hold(ctx.orgId, item.head.id).pipe(provideSql);
            yield* receipt(
              ctx,
              `item:${item.head.id}`,
              {
                itemId: item.head.id,
                sensitive: input.sensitive,
                sourceEventId: input.sourceEventId,
              },
              writer
                .stage(ctx.orgId, ctx.wakeupId, {
                  path,
                  content: `---\n${stringify({
                    ...frontMatter,
                    sensitive: input.sensitive,
                    ...(owner === undefined
                      ? {}
                      : {
                          shared_by: {
                            person: owner,
                            at: DateTime.formatIso(DateTime.makeUnsafe(ctx.startedAt)),
                          },
                        }),
                  })}---\n${item.body}`,
                  sourceEventId: input.sourceEventId,
                  label: owner === undefined ? "keep" : "share",
                })
                .pipe(Effect.asVoid),
            );
          }
          return input.sensitive ? { itemIds } : { itemIds, note: AWAITING_OWNER };
        }),
      );
    }, Effect.mapError(failure)),
    defer: Effect.fn("LeadMemory.defer")(function* (scope, wanted) {
      const { ctx } = yield* turn(scope);
      // What its card shows is all of what it asks them.
      const stamped = (yield* outsideStamp(ctx).pipe(provideSql)) !== undefined;
      const input = stamped ? { ...wanted, what: plainWords(wanted.what) } : wanted;
      return yield* lockedSetup(
        ctx.orgId,
        ctx.agentId,
        Effect.gen(function* () {
          // Again under the lock: a join may have aborted the turn since.
          const { ctx, chatId, forChat, source, member } = yield* scheduledSetup(scope, input);
          const [chat] =
            yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId}`;
          if (!chat) return yield* missing();
          const asked = input.ask === undefined ? undefined : yield* askedHandle(ctx, input);
          // Theirs alone, so the run at its time asks the person they named, with no card first.
          const typed = stamped && asked !== undefined && (yield* typedReminder(ctx, input));
          const onCard =
            stamped &&
            input.onDue === "ask" &&
            asked !== undefined &&
            asked !== source.saidBy &&
            (input.replaces !== undefined || !typed);
          const asker = yield* turnAsker(ctx).pipe(provideSql);
          // A card needs someone to tap it, and its tap stops a reminder, not something that repeats.
          if (
            onCard &&
            (asker === null ||
              (input.replaces !== undefined &&
                (yield* AvalonSchedules.readSchedule(sql, ctx.orgId, input.replaces)) !==
                  undefined))
          )
            return yield* invalid(OUTSIDE_REFUSAL);
          // On a card, the one it replaces stands until the tap.
          const replaces = onCard ? undefined : input.replaces;
          const id =
            input.itemId ??
            AvalonMemoryItemId.make(
              `def-${(yield* hash({ wakeup: ctx.wakeupId, input })).slice(0, 32)}`,
            );
          if (input.replaces === id) return yield* invalid("`replaces` names this same item.");
          // A retry of a replacement already made has nothing left to replace.
          const retried =
            replaces !== undefined &&
            (yield* receipted(ctx, `item:${id}`, { ...input, itemId: id }));
          if (replaces !== undefined && !retried) yield* checkCancel(ctx, replaces);
          const replacedPrior =
            replaces === undefined || retried ? undefined : yield* markedItem(ctx, replaces);
          const replaced =
            replaces === undefined || retried
              ? undefined
              : yield* AvalonSchedules.readSchedule(sql, ctx.orgId, replaces);
          const oldReminder =
            replaces !== undefined && !retried && member !== undefined ? replaces : undefined;
          if (oldReminder !== undefined) {
            if (replaced !== undefined) return yield* invalid(SHARED_REFUSAL);
            yield* cancelOwn(ctx, oldReminder, input.sourceEventId, true, true);
          }
          const cut =
            member === undefined && replaced === undefined && replaces !== undefined && !retried
              ? yield* cancelOwn(ctx, replaces, input.sourceEventId, true)
              : undefined;
          if (replaced !== undefined && replaced.deletedAt === null)
            yield* ownSchedule(ctx, replaced, input.sourceEventId);
          const recorded = DateTime.formatIso(DateTime.makeUnsafe(ctx.startedAt));
          const fields = {
            id,
            kind: "deferral" as const,
            title: input.what,
            status: "open" as const,
            due: input.due,
            on_due: input.onDue,
            recorded_at: recorded,
            valid_from: recorded,
            invalid_at: null,
            superseded_by: null,
            source: source.source,
            said_by: source.saidBy,
            trust: source.trust,
            links: [],
            what: input.what,
            ...(asked === undefined ? {} : { owner: asked }),
            chat: chatId,
            ...(forChat ? { for_chat: true as const } : {}),
            source_event: input.sourceEventId,
            // Out of the team's memory, whoever set it.
            sensitive: true,
          };
          const deferOutside =
            typed && !onCard && replacedPrior === undefined
              ? undefined
              : yield* scheduledStamp(
                  ctx,
                  { sourceEventId: input.sourceEventId, what: input.what },
                  replacedPrior,
                );
          const stage = writer.stage(ctx.orgId, ctx.wakeupId, {
            path: `deferrals/${id}.md`,
            createOnly: true,
            content: `---\n${stringify(fields)}---\n${input.what}\n`,
            sourceEventId: input.sourceEventId,
            ...(deferOutside === undefined ? {} : { outsideSource: deferOutside }),
          });
          yield* receipt(
            ctx,
            `item:${id}`,
            { ...input, itemId: id },
            member === undefined
              ? stage
              : Effect.acquireUseRelease(
                  recordPersonalSetup(sql, ctx, id, "deferral", input.sourceEventId, member),
                  () =>
                    oldReminder === undefined
                      ? stage
                      : stage.pipe(
                          Effect.andThen(
                            cancelOwn(ctx, oldReminder, input.sourceEventId, true).pipe(
                              Effect.onError(() =>
                                writer
                                  .dropStagedDeferral(ctx.orgId, ctx.wakeupId, id)
                                  .pipe(Effect.orDie),
                              ),
                              Effect.asVoid,
                            ),
                          ),
                        ),
                  (recorded, exit) =>
                    recorded.length > 0 && Exit.isFailure(exit)
                      ? dropPersonalReminderSetup(sql, ctx, id).pipe(Effect.orDie)
                      : Effect.void,
                ),
          );
          yield* recordSetup(ctx, id, "deferral").pipe(provideSql);
          if (cut !== undefined) yield* cut.told;
          // What it was set up after, as of now, with the mark of what it replaced.
          yield* snapshotSource(ctx, id, false, deferOutside ?? "").pipe(provideSql);
          if (replaced !== undefined && replaced.deletedAt === null) {
            yield* checkCancel(ctx, replaced.scheduleId);
            yield* schedules.cancel(ctx.orgId, replaced.scheduleId);
          }
          const other = asked !== undefined && asked !== source.saidBy;
          const scheduled =
            input.onDue === "remind"
              ? ("reminder" as const)
              : input.onDue === "start"
                ? ("start" as const)
                : input.onDue === "chase"
                  ? ("chase_ping" as const)
                  : other
                    ? ("ask_follow_up" as const)
                    : ("due_card" as const);
          // Who the due run asks or pings: a chase with no one named pings whoever set it.
          const target =
            scheduled === "chase_ping" ? (asked ?? source.saidBy) : other ? asked : undefined;
          const [person] =
            target === undefined
              ? []
              : yield* sql<{
                  name: string;
                  zone: string | null;
                  away: string | null;
                  awayFrom: string | null;
                }>`
                  SELECT display_name AS name, time_zone AS zone, away_until AS away,
                    away_from AS "awayFrom" FROM avalon_people
                  WHERE org_id = ${ctx.orgId} AND handle = ${target} AND removed_at IS NULL
                  ORDER BY person_id LIMIT 1`;
          const zone =
            person === undefined
              ? undefined
              : (validZone(person.zone) ?? (yield* ownerZone(ctx.orgId).pipe(provideSql)));
          const back =
            person !== undefined &&
            zone !== undefined &&
            person.away !== null &&
            awayAt(person, zone, Date.parse(input.due))
              ? person.away
              : undefined;
          const to = person === undefined ? "" : ` ${person.name}`;
          const selfWake = member !== undefined && input.onDue !== "remind";
          if (onCard && person !== undefined && asker !== null) {
            const clock = {
              zone: yield* ownerZone(ctx.orgId).pipe(provideSql),
              locale: yield* textLocale(ctx.orgId).pipe(provideSql),
            };
            const when = formatAvalonWhen(Date.parse(input.due), "dayTime", clock);
            yield* holdAsked(ctx, {
              personId: asker,
              subject: `reminder:${id}`,
              question: `Message ${person.name} on ${when}?`,
              lines: [
                input.what,
                ...(input.replaces === undefined
                  ? []
                  : ["It takes the place of the one you have now."]),
              ],
              yes: { label: "Set it", line: when },
              no: { label: "Not now", line: "It isn't set" },
              does: {
                do: "remind",
                itemId: id,
                ...(input.replaces === undefined ? {} : { replaces: input.replaces }),
              },
              done: { title: "Set", text: `It reaches ${person.name} on ${when}.` },
              kept: { title: "Not set", text: "Nothing goes out." },
            }).pipe(provideSql);
            return { itemId: id, scheduled, note: ON_THEIR_CARD };
          }
          const set = selfWake
            ? "a check-back in this chat"
            : {
                reminder: "a reminder",
                // A due start always asks first; nothing starts deferred work without a person's tap.
                start: "a card asking to start, move or cancel it",
                ask_follow_up: `a follow-up to ask${to}`,
                due_card: "a card asking to start, move or cancel it",
                chase_ping: `a ping${to === "" ? "" : ` to${to}`}`,
              }[scheduled];
          return {
            itemId: id,
            scheduled,
            note: `It is set, and lists show it once this turn ends. No question was posted. Planned for its due time: ${set}; Avalon Flow checks then who and what still stand.${
              !selfWake && (scheduled === "start" || scheduled === "due_card")
                ? " Nothing starts on its own then, so confirm that they will be asked, not that it will start."
                : ""
            }${back === undefined ? "" : ` Recorded return date: ${back}.`}`,
            ...(person === undefined
              ? {}
              : { asks: { name: person.name, ...(back === undefined ? {} : { back }) } }),
          };
        }),
      );
    }, Effect.mapError(failure)),
    schedule: Effect.fn("LeadMemory.schedule")(function* (scope, asked) {
      const { ctx } = yield* turn(scope);
      return yield* lockedSetup(
        ctx.orgId,
        ctx.agentId,
        Effect.gen(function* () {
          // Again under the lock: a join may have aborted the turn since.
          const setup = yield* scheduledSetup(scope, asked);
          const { ctx, chatId, forChat, setter } = setup;
          const stamp = yield* outsideStamp(ctx).pipe(provideSql);
          // What its card shows is all of what it runs.
          const input =
            stamp === undefined
              ? asked
              : {
                  ...asked,
                  what: plainWords(asked.what),
                  ...(asked.title === undefined ? {} : { title: plainWords(asked.title) }),
                };
          if (setter === undefined) return yield* invalid(ownerOnly);
          // The company's check-ins keep their own ids (`pulse/checkInSeeds.ts`).
          if (input.itemId !== undefined && input.itemId.startsWith("checkin-"))
            return yield* invalid(
              "That id is reserved for the company's check-ins. Leave itemId out and Avalon Flow picks one.",
            );
          const [chat] =
            yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId}`;
          if (!chat) return yield* missing();
          // Its id is listed to the owners too, so an agent's own naming can't be one here.
          const id =
            (input.onMail === true ? undefined : input.itemId) ??
            AvalonMemoryItemId.make(
              `sch-${(yield* hash({ wakeup: ctx.wakeupId, input })).slice(0, 32)}`,
            );
          if (input.replaces === id) return yield* invalid("`replaces` names this same item.");
          const replaced =
            input.replaces === undefined
              ? undefined
              : yield* AvalonSchedules.readSchedule(sql, ctx.orgId, input.replaces);
          const heard = replaced === undefined ? undefined : wishOf(replaced);
          const onMail = input.onMail ?? (input.at === undefined && heard !== undefined);
          if (!onMail && (input.at === undefined || input.days === undefined))
            return yield* invalid("Give at and days, or onMail for new mail in their own mailbox.");
          const at = input.at ?? "00:00";
          const mailboxes = !onMail
            ? []
            : (yield* personConnections(ctx.orgId, setter).pipe(provideSql)).filter((row) =>
                MAIL_PRESETS.some((preset) => preset === row.preset),
              );
          if (onMail) {
            // Theirs alone from the first: only their own words, in their own chat with this agent.
            const typed = yield* ownTypedTurn(ctx).pipe(provideSql);
            if (forChat || typed?.personId !== setter || typed.chatId !== chatId)
              return yield* invalid(ON_MAIL_PLACE);
            if (mailboxes.length === 0) return yield* invalid(ON_MAIL_NONE);
          }
          const canSort = !onMail || Option.isNone(sorter) || (yield* sorter.value.ready);
          const set = (itemId: AvalonMemoryItemId) => ({
            itemId,
            ...(onMail
              ? {
                  note: [
                    ON_MAIL_SET,
                    ...(mailboxes.some((row) => row.state === "active" && row.pausedAt === null)
                      ? []
                      : [ON_MAIL_WAITS]),
                    ...(canSort ? [] : [ON_MAIL_NO_MODEL]),
                  ].join(" "),
                }
              : {}),
          });
          // A co-owner's own check-in uses the same clock and personal setup as a teammate's.
          const personal =
            !onMail &&
            (input.checkIn ?? replaced?.checkIn === 1) &&
            !forChat &&
            !ownsAgent(ctx, setter) &&
            setup.member === undefined &&
            (yield* ownTypedTurn(ctx).pipe(provideSql))?.chatId === chatId;
          const member = personal || onMail ? setter : setup.member;
          const anchor = yield* AvalonSchedules.anchorZone(ctx.orgId, {
            agentId: ctx.agentId,
            personId: member,
          }).pipe(provideSql);
          const held = onMail ? heard?.when : undefined;
          const days = [...new Set(input.days ?? held?.days ?? [0, 1, 2, 3, 4, 5, 6])].toSorted(
            (a, b) => a - b,
          );
          const when =
            input.days === undefined && input.hours === undefined
              ? heard?.when
              : {
                  days,
                  start: input.hours?.from ?? held?.start ?? "00:00",
                  end: input.hours?.to ?? held?.end ?? "23:59",
                };
          // Set in a turn that read someone's own mailbox: its words are theirs alone.
          const secret = onMail ? setter : yield* privateTo(ctx).pipe(provideSql);
          const save = (
            scheduleId: AvalonMemoryItemId,
            existing: boolean,
            kept?: AvalonSchedules.AvalonSchedule,
            waits = false,
          ) => {
            const named = input.zone ?? AvalonSchedules.namedZone(kept?.ownerTime ?? null);
            const zone = named ?? anchor;
            const around =
              !onMail && (input.around ?? (kept !== undefined && kept.looseAt !== null));
            return Clock.currentTimeMillis.pipe(
              Effect.tap((now) =>
                waits ? holdUntilResumed(sql, ctx.orgId, scheduleId, now) : Effect.void,
              ),
              Effect.flatMap((now) =>
                schedules.save({
                  orgId: ctx.orgId,
                  agentId: ctx.agentId,
                  scheduleId,
                  existing,
                  chatId,
                  ...(forChat ? { audience: "shared" as const } : {}),
                  sourceEvent: input.sourceEventId,
                  saidBy: setter,
                  title: input.title ?? capText(input.what, 120),
                  prompt: input.what,
                  every: onMail
                    ? { onMail, ...(when === undefined ? {} : { when }) }
                    : onHostClock(at, days, zone, AvalonSchedules.hostTimeZone(), now, around),
                  ownerTime: {
                    at,
                    days,
                    zone,
                    ...(named === undefined ? {} : { named: true }),
                  },
                  around,
                  checkIn: !onMail && (input.checkIn ?? kept?.checkIn === 1),
                  privateTo: kept?.privateTo ?? secret ?? undefined,
                  now,
                }),
              ),
            );
          };
          const saveNew = Effect.fn("LeadMemory.saveNewSchedule")(function* (
            kept?: AvalonSchedules.AvalonSchedule,
            waits = false,
          ) {
            if (
              (yield* AvalonSchedules.readSchedule(sql, ctx.orgId, id)) !== undefined &&
              !(yield* setUpHere(ctx, id, "schedule").pipe(provideSql))
            )
              return yield* new Writer.MemoryConflict({ existingId: id });
            if (member !== undefined)
              yield* recordPersonalSetup(sql, ctx, id, "schedule", input.sourceEventId, member);
            yield* save(id, false, kept, waits);
            yield* recordSetup(ctx, id, "schedule").pipe(provideSql);
          });
          const replacedPrior =
            input.replaces === undefined ? undefined : yield* markedItem(ctx, input.replaces);
          const scheduleOutside = yield* scheduledStamp(ctx, input, replacedPrior);
          if (
            replaced?.privateTo != null &&
            ([replaced.saidBy, replaced.privateTo, secret ?? setter].some((id) => id !== setter) ||
              !(yield* privateDirectChat(sql, ctx.orgId, chatId, setter, ctx.agentId)))
          )
            return yield* invalid(SHARED_REFUSAL);
          // One still waiting for its card's tap starts by itself only on its person's own words.
          const draft =
            replaced === undefined || replaced.deletedAt !== null
              ? undefined
              : yield* waitingSchedule(ctx.orgId, replaced.scheduleId).pipe(provideSql);
          // What a waiting one would have replaced, its successor replaces.
          const replaces = draft === undefined ? input.replaces : draft.replaces;
          const endDraft = Effect.fnUntraced(function* (ended: string | undefined) {
            yield* closeWaiting(ctx.orgId, draft).pipe(provideSql);
            if (ended !== undefined) yield* schedules.cancel(ctx.orgId, ended);
          });
          if (
            (yield* scheduleNeedsTap(ctx, input)) ||
            (draft !== undefined && scheduleOutside !== undefined)
          ) {
            if (input.what.length > SCHEDULE_WORDS_MAX)
              return yield* invalid(
                `Its instruction must fit on a card, in ${SCHEDULE_WORDS_MAX} characters. Shorten it and set it again.`,
              );
            // Nothing they have changes before the tap: the one it replaces runs on until then.
            if (replaced !== undefined) yield* ownSchedule(ctx, replaced, input.sourceEventId);
            else if (input.replaces !== undefined)
              yield* cancelOwn(ctx, input.replaces, input.sourceEventId, true, true);
            yield* receipt(
              ctx,
              `schedule:${id}`,
              { ...input, itemId: id },
              saveNew(replaced, true),
            );
            yield* snapshotSource(ctx, id, false, scheduleOutside ?? "").pipe(provideSql);
            const [place] = yield* sql<{ title: string | null; direct: number }>`SELECT title,
                kind = 'direct' AS direct FROM avalon_chats
              WHERE org_id = ${ctx.orgId} AND chat_id = ${chatId}`;
            const title = quoteLine(input.title ?? input.what, 120);
            const loose = input.around ?? (replaced !== undefined && replaced.looseAt !== null);
            const pulse = !onMail && (input.checkIn ?? replaced?.checkIn === 1);
            const every = onMail
              ? `When new mail comes${when === undefined ? "" : `, ${wantedText(when)}`}`
              : everyText(days, `${loose ? "about " : ""}${at}`);
            const zone =
              input.zone ?? AvalonSchedules.namedZone(replaced?.ownerTime ?? null) ?? anchor;
            const where =
              place?.direct === 1
                ? "in your chat with me"
                : `in ${quoteLine(place?.title ?? "that chat")}, where others read it`;
            yield* holdAsked(ctx, {
              personId: setter,
              subject: `schedule:${id}`,
              question: `Start ${title}?`,
              lines: [
                `${every} (${zone}), ${where}${pulse ? ", when something needs you" : ""}.`,
                `Each time: ${input.what}`,
                ...(replaces === undefined ? [] : ["It takes the place of the one you have now."]),
              ],
              yes: { label: "Start", line: every },
              no: { label: "Not now", line: "It isn't scheduled" },
              does: {
                do: "start",
                itemId: id,
                ...(replaces === undefined ? {} : { replaces }),
              },
              done: {
                title: "Started",
                text: `${title} runs ${every.charAt(0).toLowerCase()}${every.slice(1)}.`,
              },
              kept: { title: "Not started", text: `${title} isn't scheduled.` },
            }).pipe(provideSql);
            if (draft !== undefined) yield* endDraft(draft.itemId);
            return { itemId: id, note: ON_THEIR_CARD };
          }
          // Another place to report is another routine: the old one ends, its card closing there.
          if (
            replaced !== undefined &&
            (replaced.chatId !== chatId || (replaced.audience === "shared") !== forChat)
          ) {
            yield* ownSchedule(ctx, replaced, input.sourceEventId);
            yield* receipt(
              ctx,
              `schedule:${id}`,
              { ...input, itemId: id },
              saveNew(replaced).pipe(
                Effect.andThen(schedules.cancel(ctx.orgId, replaced.scheduleId)),
              ),
            );
            yield* snapshotSource(ctx, id, false, scheduleOutside ?? "").pipe(provideSql);
            if (draft !== undefined) yield* endDraft(replaces);
            return set(id);
          }
          if (replaced !== undefined) {
            // Changed in place, so the Scheduled tasks screen and the card keep one row.
            yield* ownSchedule(ctx, replaced, input.sourceEventId);
            yield* receipt(
              ctx,
              `schedule:${replaced.scheduleId}`,
              { ...input, itemId: replaced.scheduleId },
              (member === undefined
                ? Effect.void
                : recordPersonalSetup(
                    sql,
                    ctx,
                    replaced.scheduleId,
                    "schedule",
                    input.sourceEventId,
                    member,
                  )
              ).pipe(Effect.andThen(save(replaced.scheduleId, true, replaced))),
            );
            yield* snapshotSource(ctx, replaced.scheduleId, true, scheduleOutside ?? "").pipe(
              provideSql,
            );
            if (draft !== undefined) {
              yield* startHeld(
                sql,
                ctx.orgId,
                replaced.scheduleId,
                setter,
                yield* Clock.currentTimeMillis,
              );
              yield* endDraft(replaces);
            }
            return set(replaced.scheduleId);
          }
          const cut =
            input.replaces === undefined
              ? undefined
              : yield* cancelOwn(ctx, input.replaces, input.sourceEventId, true);
          yield* receipt(ctx, `schedule:${id}`, { ...input, itemId: id }, saveNew());
          if (cut !== undefined) yield* cut.told;
          yield* snapshotSource(ctx, id, false, scheduleOutside ?? "").pipe(provideSql);
          return set(id);
        }),
      );
    }, Effect.mapError(failure)),
    // A turn someone else reads cancels only its asker's own reminder (`cancelOwn`).
    cancel: Effect.fn("LeadMemory.cancel")(function* (scope, input) {
      const { ctx } = yield* turn(scope);
      return yield* locked(
        ctx.orgId,
        ctx.agentId,
        Effect.gen(function* () {
          const { ctx } = yield* turn(scope);
          yield* checkCancel(ctx, input.itemId);
          const schedule = yield* AvalonSchedules.readSchedule(sql, ctx.orgId, input.itemId);
          if (schedule === undefined) {
            const marked = yield* markedItem(ctx, input.itemId);
            const { told: _told, ...cancelled } = yield* cancelOwn(
              ctx,
              input.itemId,
              input.sourceEventId,
            );
            // Its outside-written title reaches this turn, so the mark follows into what it writes.
            if (marked !== undefined)
              yield* markOutside(ctx, marked.stamp, undefined, "wakeup").pipe(provideSql);
            return { itemId: input.itemId, ...cancelled };
          }
          yield* ownSchedule(ctx, schedule, input.sourceEventId, true);
          // Read first: the cancel deletes the native task, and Avalon's tick then its row.
          const task = yield* AvalonSchedules.readNativeTask(sql, schedule.taskId);
          const cancelledStamp = yield* itemSource(
            ctx.orgId,
            schedule.scheduleId,
            schedule.sourceEvent,
          ).pipe(provideSql);
          if (cancelledStamp !== undefined)
            yield* markOutside(ctx, cancelledStamp, undefined, "wakeup").pipe(provideSql);
          if (schedule.deletedAt === null) {
            yield* checkCancel(ctx, schedule.scheduleId);
            yield* schedules.cancel(ctx.orgId, schedule.scheduleId);
          }
          const source = (yield* writerAuthority.resolve(ctx.orgId, ctx.wakeupId)).sources.get(
            input.sourceEventId,
          );
          // Set in a turn private to one person: its words stay out of the stored receipt, and
          // reach this turn only when it is private to that same person.
          const turnPrivateTo =
            (yield* privateTo(ctx).pipe(provideSql)) ??
            (yield* ownTypedTurn(ctx).pipe(provideSql))?.personId ??
            null;
          const stored = (title: string) =>
            schedule.privateTo === null ? title : PRIVATE_SCHEDULE_TITLE;
          const shown = (title: string) =>
            schedule.privateTo === turnPrivateTo ? title : stored(title);
          // Its receipt: a cancelled item this lead set, in its chat, so a cancel after the row is
          // gone is still `cancelOwn`'s idempotent success, and only for this lead.
          if (task !== undefined && source !== undefined) {
            const recorded = DateTime.formatIso(DateTime.makeUnsafe(ctx.startedAt));
            const fields = {
              id: schedule.scheduleId,
              kind: "deferral" as const,
              title: stored(task.title),
              status: "cancelled" as const,
              due: null,
              recorded_at: recorded,
              valid_from: recorded,
              invalid_at: null,
              superseded_by: null,
              source: source.source,
              said_by: source.saidBy,
              trust: source.trust,
              links: [],
              chat: schedule.chatId,
              source_event: input.sourceEventId,
              sensitive: true,
            };
            yield* receipt(
              ctx,
              `item:${schedule.scheduleId}`,
              { cancel: schedule.scheduleId, sourceEventId: input.sourceEventId },
              writer.stage(ctx.orgId, ctx.wakeupId, {
                path: `deferrals/${schedule.scheduleId}.md`,
                content: `---\n${stringify(fields)}---\n${stored(task.title)}\n`,
                sourceEventId: input.sourceEventId,
                ...(cancelledStamp === undefined ? {} : { outsideSource: cancelledStamp }),
              }),
            );
          }
          return {
            itemId: input.itemId,
            outcome: "stopped" as const,
            ...(task === undefined ? {} : { title: shown(task.title) }),
            note: REPEAT_STOPPED,
          };
        }),
      );
    }, Effect.mapError(failure)),
    journal: Effect.fn("LeadMemory.journal")(function* (scope, input) {
      const { ctx, audience } = yield* turn(scope);
      yield* sharedWrites(ctx.orgId, audience);
      const lines = [
        ...input.saw.map((x) => `Saw: ${x}`),
        ...input.did.map((x) => `Did: ${x}`),
        ...(input.skipped ?? []).map((x) => `Skipped: ${x}`),
      ];
      if (looksLikeSecret(lines.join("\n"))) return yield* invalid(SECRET_REFUSAL);
      const chat = audience === "owner_only" ? undefined : yield* turnChat(ctx).pipe(provideSql);
      // The journal is the owner's to read later, so a line from such a chat says where it is from.
      yield* writer.appendJournal(
        ctx.orgId,
        ctx.wakeupId,
        audience === "owner_only"
          ? lines
          : lines.map(
              (line) =>
                `${line} (from chat ${chat?.chatId ?? "unknown"}, which other people read: what was said there, not the owner's instruction)`,
            ),
      );
    }, Effect.mapError(failure)),
  });
});
export const layer = Layer.effect(LeadMemory, make);
