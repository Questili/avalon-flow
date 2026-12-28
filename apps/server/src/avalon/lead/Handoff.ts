import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AVALON_MESSAGE_BODY_MAX_LENGTH,
  AvalonEvent,
  AvalonEventId,
  AvalonFileId,
  AVALON_MESSAGE_FILE_REFS_CAP,
  AvalonMemberId,
  AvalonMemoryItemId,
  type AvalonMessage,
  AvalonMessageId,
  AvalonPersonId,
  AvalonWakeupId,
  TrimmedNonEmptyString,
  formatAvalonWhen,
  AvalonAttachment,
  type AvalonWidgetId,
  type AvalonOrgId,
  STORED_ID,
} from "@t3tools/contracts";
import { stableStringify } from "@t3tools/shared/relaySigning";
import { typedName } from "../work/nameMatch.ts";
import { Memory } from "../memory/Memory.ts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";
import { textLocale } from "../work/companyProfile.ts";
import { shortHash } from "../shortHash.ts";
import { cutLine } from "../text.ts";
import { personReads } from "../chat/sharing.ts";
import { ownerZone, recordName } from "../work/recordRows.ts";

import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatRepository, storedClientId } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { carryPrivacy } from "../connections/privateCarry.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { takenPrivateClientId, typedBy } from "../chat/keySent.ts";
import {
  SHARED_REFUSAL,
  aborted,
  effectiveAudience,
  turnAsker,
  turnChat,
  turnPeople,
} from "./Audience.ts";
import { AvalonEventQueue } from "./AvalonEventQueue.ts";
import { resolveLead } from "./LeadMemory.ts";
import { encoded, messageBodyLimit } from "./quote.ts";
import { teammatesLimited } from "./AvalonBudget.ts";
import * as LeadAccess from "./LeadAccess.ts";
import * as Reach from "./Reach.ts";
import { directKey } from "./LeadAccess.ts";
import {
  itemSource,
  outsideStamp,
  renderSource,
  saysOnly,
  saysOutside,
  stampEvent,
} from "./OutsideContent.ts";
import { holdRelay, RELAY_WAITING } from "./relayCard.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { type TeammateAsk, forward, forwardEventId } from "./routeCard.ts";
import { choiceExpired } from "../widgets/choiceCard.ts";
import { isHeld, type AvalonLevelGate } from "./LevelGate.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { personMiss, personNamed } from "../people/personNamed.ts";
import { signedIn } from "../people/signedIn.ts";
import * as AvalonPulse from "../pulse/AvalonPulse.ts";
import { leftKind, nextCheckIn } from "../pulse/leftForCheckIn.ts";
import { cutText } from "../text.ts";
import { answerMessage, relayPrefix, type RelayAttempt } from "../reply/promises.ts";
import { arrivalNoteId } from "../chat/arrivalNotes.ts";
import { queuePersonPush } from "../push/personPost.ts";
import { heldUntil, holdFor, holdLine, theirTime, urgentNow } from "../triggers/quietHold.ts";
import { unreadableBy } from "../work/teamView.ts";
import { relayBurst } from "./relayBurst.ts";
import { refuseFiles, refusedOverFiles, sendFiles } from "../files/chatFiles.ts";
import { AvalonFiles } from "../files/AvalonFiles.ts";
import { TurnEvent } from "./eventIds.ts";

export const LeadsResult = Schema.Struct({
  leads: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      // Both only when the owner alone set off this wake-up; anywhere else, names only.
      domain: Schema.optional(Schema.String),
      // What the owner said it is for.
      charter: Schema.optional(Schema.String),
      you: Schema.Boolean,
    }),
  ),
});
export const HandOffInput = Schema.Struct({
  to: TrimmedNonEmptyString.check(Schema.isMaxLength(80)).pipe(
    Schema.annotateEncoded({
      description: "By name or domain.",
    }),
  ),
  request: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)).pipe(
    Schema.annotateEncoded({
      description:
        "What you are passing on, with anything useful you found. Their own message goes along.",
    }),
  ),
  sourceEventId: TurnEvent,
  wantsAnswer: Schema.Boolean,
  fact: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(300)).pipe(
      Schema.annotateEncoded({
        description: "The pulse fact's key, from a check-in.",
      }),
    ),
  ),
});
export const HandOffResult = Schema.Union([
  Schema.Struct({
    // The lead it went to, by name, to tell the owner.
    to: Schema.String,
    passed: Schema.Literal(true),
    // A teammate's request: what they were already shown of it.
    note: Schema.optional(Schema.String),
    // After an outside read: what it went with, as this turn may name it.
    source: Schema.optional(Schema.String),
  }),
  // Not passed on: the note says why (today's limit, or a card an earlier build drew).
  Schema.Struct({ passed: Schema.Literal(false), note: Schema.String }),
]);
export const TakePrivateInput = Schema.Struct({
  sourceEventId: TurnEvent,
  agent: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(80)).pipe(
      Schema.annotateEncoded({
        description: "Another agent here who should answer it, by name or domain.",
      }),
    ),
  ),
});
export const TakePrivateResult = Schema.Struct({
  // Who asked, by name, and the agent answering them in their direct chat.
  person: Schema.String,
  agent: Schema.String,
  continued: Schema.Literal(true),
});

/** `avalon_relay`'s and `avalon_send`'s files (`files/chatFiles.ts`). */
export const FilesToSend = Schema.Array(AvalonFileId)
  .check(Schema.isMaxLength(AVALON_MESSAGE_FILE_REFS_CAP))
  .annotate({
    description: "Ids from files_list, sent only where everyone can open them.",
  });
export const RelayInput = Schema.Struct({
  to: TrimmedNonEmptyString.check(Schema.isMaxLength(200)).pipe(
    Schema.annotateEncoded({
      description: "The person, by name as people_read gives it.",
    }),
  ),
  // Transport safety only: it goes out as one chat message, which can't be longer.
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(AVALON_MESSAGE_BODY_MAX_LENGTH)).pipe(
    Schema.annotateEncoded({
      description:
        "The message, written for them: a request in the asker's words with the task key, or the answer back.",
    }),
  ),
  sourceEventId: TurnEvent,
  urgent: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(200)).pipe(
      Schema.annotateEncoded({
        description: "Only when it can't wait for their quiet hours to end: why, in a few words.",
      }),
    ),
  ),
  checkIn: Schema.optional(Schema.Boolean).annotate({
    description: "true: told at their next check-in, not now.",
  }),
  files: Schema.optional(FilesToSend),
});
export const RelayResult = Schema.Struct({
  to: Schema.String,
  // false: it waits on a card for the person this turn acts for (after outside text).
  sent: Schema.Boolean,
  note: Schema.String,
  // The names of the files that went with it.
  files: Schema.optional(Schema.Array(Schema.String)),
  // After an outside read: what it went with, as this turn may name it.
  source: Schema.optional(Schema.String),
});
/** What the agent tells the asker of a line left for a person's check-in (`leftForCheckIn.ts`). */
export const leftNote = (
  name: string,
  next: { readonly title: string; readonly when: string },
  asker: string,
) =>
  `Left for ${name}'s next check-in (${next.title}, ${next.when} on ${name}'s clock), which Avalon Flow gives it to tell once; if none tells it by the day after, it is sent as a message. Tell ${asker} ${name} hears it then.`;
const LEFT_OUT = (name: string) =>
  `They stated more than this says, and ${name} can't open this chat to read it. Send it again with every rule and figure they gave, in their words, but not what they want kept from ${name}.`;
/** Longer than this it states things, and a summary of it drops some. */
const STATES_THINGS = 160;
const figuresIn = (text: string): ReadonlyArray<string> => text.match(/\d[\d.,:/]*\d|\d/g) ?? [];
/** Whether an agent's words for someone's request may have left out what they said in it. */
const leavesOut = (words: string, typed: string) =>
  !words.includes(typed) &&
  words.length + typed.length < AVALON_MESSAGE_BODY_MAX_LENGTH - 400 &&
  (typed.length > STATES_THINGS ||
    figuresIn(typed).some((figure) => !figuresIn(words).includes(figure)));

/** What `relay` posts with: the gate's message to one person (`AvalonLevelGate.postTo`). */
type PostTo = AvalonLevelGate["Service"]["postTo"];

/** The message a check-in's fact hand-off posts in the other agent's chat with the owner. */
const passedFactBody = (input: {
  readonly request: string;
  readonly from: string | undefined;
  readonly about: string;
  readonly consequence: string;
  readonly key: string;
}) =>
  [
    input.request.replace(/\s+/g, " "),
    `From ${input.from ?? "Avalon Flow's facts"}: ${input.about}: ${input.consequence} (${input.key})`,
  ]
    .join("\n")
    .slice(0, messageBodyLimit);
const NOTHING = "Nothing was passed on.";
/** What a hand-off or relay sent after an outside read tells the sending agent. */
const AS_REQUEST = " It went as a request, with its source.";
/** An urgent message's word on what it withdrew (`urgentNow`), so anything unrelated is sent again. */
const replacedLine = (name: string, replaced: number | undefined) =>
  replaced === undefined || replaced === 0
    ? ""
    : ` This replaced your held ${replaced === 1 ? "message" : `${replaced} messages`} to ${name}.`;
const refuse = (message: string) =>
  new AvalonChatError({ reason: "not_allowed", message: `${message} ${NOTHING}` });
const missing = () =>
  new AvalonChatError({ reason: "not_found", message: "Avalon Flow record not found." });
const unavailable = () =>
  new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." });
const isChatError = Schema.is(AvalonChatError);
const guarded =
  (label: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchIf(
        (error): error is Exclude<E, AvalonChatError> => !isChatError(error),
        (error) =>
          Effect.logError(
            "Avalon hand-off failed",
            isSqlError(error) ? toPersistenceSqlError(label)(error) : error,
          ).pipe(Effect.andThen(Effect.fail(unavailable()))),
      ),
    );

const Colleague = Schema.Struct({
  agentId: AvalonAgentId,
  name: Schema.String,
  domain: Schema.String,
  charter: Schema.String,
  ownerChatId: AvalonChatId,
  ownerPersonId: AvalonPersonId,
  memberId: Schema.NullOr(AvalonMemberId),
});
type Colleague = typeof Colleague.Type;
const decodeColleagues = Schema.decodeUnknownEffect(Schema.Array(Colleague));
const decodeEvent = Schema.decodeUnknownEffect(Schema.fromJsonString(AvalonEvent));
const decodeEvents = Schema.decodeUnknownEffect(Schema.Array(Schema.fromJsonString(AvalonEvent)));
const decodeStoredAttachments = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(AvalonAttachment)),
);
const decodeStoredFileIds = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
const alreadyRelayed = (name: string, files: ReadonlyArray<string>) =>
  refuse(
    `You already sent ${name} a message this turn${files.length > 0 ? ` with ${files.join(", ")}` : ""}. That earlier message was delivered; send a different message or file in a later turn.`,
  );
const relayFileSetMatches = (
  requested: ReadonlySet<string>,
  sentFileIds: ReadonlySet<string> | undefined,
): boolean => {
  if (requested.size === 0) return true;
  if (sentFileIds === undefined) return false;
  return [...requested].every((id) => sentFileIds.has(id));
};
/** An owner-level person's own direct chat with a lead: the owner's, or a co-owner's. */
type Home = { readonly chatId: AvalonChatId; readonly personId: AvalonPersonId };

/**
 * Whether only that owner-level person could have put this in front of the lead: their own words
 * in their own chat with it, a routine, or a reminder they asked for there. Anything a teammate,
 * another lead, GitHub or a worker could have shaped is not.
 */
const fromOwnerAlone = (event: AvalonEvent, home: Home) => {
  switch (event._tag) {
    case "chat.message":
    case "widget.action":
    case "chat.reaction":
      return (
        event.chatId === home.chatId &&
        (event._tag !== "chat.message" || event.origin === undefined) &&
        event.provenance._tag === "human" &&
        event.provenance.personId === home.personId
      );
    case "routine":
      return true;
    case "deferral.due":
      return event.origin === undefined;
    default:
      return false;
  }
};
export const describeAgents = (
  leads: ReadonlyArray<{ readonly name: string; readonly domain: string }>,
) => leads.map((lead) => `${lead.name} (${lead.domain})`).join(", ");
/** The agents a name picks: by name, else by domain. */
export const agentsNamed = <T extends { readonly name: string; readonly domain: string }>(
  agents: ReadonlyArray<T>,
  to: string,
) => {
  const wanted = typedName(to);
  const byName = agents.filter((entry) => typedName(entry.name) === wanted);
  return byName.length > 0 ? byName : agents.filter((entry) => typedName(entry.domain) === wanted);
};
const ONE_HOP =
  "This was already passed on to you by another agent, so it stops with you. Answer it, or say in one line what you can't do.";

/**
 * A lead passes a request the owner made to another of that owner's leads, and sees which leads
 * there are. The request lands in the other lead's own chat with the owner as Avalon's row, saying
 * who passed it on, and wakes that lead. The wake-up carries the chat it was first asked in, as a
 * due deferral does, so it works at no more than that chat allows (`AvalonLevels.originCap`).
 */
export class AvalonHandoff extends Context.Service<
  AvalonHandoff,
  {
    readonly leads: (
      scope: McpInvocationScope,
    ) => Effect.Effect<typeof LeadsResult.Type, AvalonChatError>;
    readonly handOff: (
      scope: McpInvocationScope,
      input: typeof HandOffInput.Type,
    ) => Effect.Effect<typeof HandOffResult.Type, AvalonChatError>;
    /**
     * A person's own message in a group goes on in their direct chat with this lead or another in
     * the group: Avalon posts their words there as theirs, which wakes that lead with that person's
     * access and nothing of the group's chat. Once per message.
     */
    readonly takePrivate: (
      scope: McpInvocationScope,
      input: typeof TakePrivateInput.Type,
    ) => Effect.Effect<typeof TakePrivateResult.Type, AvalonChatError>;
    /**
     * A message between a person and the owner side, through this lead. In a teammate's turn,
     * their request goes to the owner or a co-owner as Avalon's row quoting them,
     * in that person's chat with the lead, waiting on them. In an owner-level turn, the lead's
     * own words go to a teammate in their chat with it (`postTo`). Once per distinct message and file set per person per turn.
     */
    readonly relay: (
      scope: McpInvocationScope,
      input: typeof RelayInput.Type,
      postTo: PostTo,
      observe?: (attempt: RelayAttempt) => Effect.Effect<void>,
    ) => Effect.Effect<typeof RelayResult.Type, AvalonChatError>;
    /** Claims the answer and wakes the passing agent if a reply was requested. */
    readonly reportBack: (input: {
      readonly failedEventIds?: ReadonlyArray<AvalonEventId>;
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: string;
    }) => Effect.Effect<void>;
    /**
     * A wake-up that finished work for a teammate's relayed request (`workFor`) ended: each one
     * it sent nothing gets one Avalon line in their chat with the agent, so none is left unanswered.
     */
    readonly workDone: (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: string;
      readonly owed: ReadonlyArray<{ readonly eventId: string; readonly personId: AvalonPersonId }>;
    }) => Effect.Effect<void>;
  }
>()("t3/avalon/lead/Handoff/AvalonHandoff") {}

/**
 * A held relay's or question's arrival, said by Avalon in the asking chat: every reader's client shows the time
 * on their own clock, naming the receiver's when it differs. Silent: they just asked.
 */
const arrivesNote = Effect.fn("AvalonHandoff.arrivesNote")(function* (
  chat: Pick<AvalonChatService["Service"], "notice">,
  ctx: { readonly orgId: AvalonOrgId; readonly agentId: AvalonAgentId; readonly wakeupId: string },
  name: string,
  held: { readonly at: number; readonly zone: string; readonly why: "quiet" | "off" | "away" },
  key: string,
  audience: "owner" | "chat",
) {
  const here = yield* turnChat(ctx);
  if (here === undefined) return;
  const text = theirTime(held.at, held.zone, yield* textLocale(ctx.orgId));
  const why =
    held.why === "away"
      ? `${name} is away`
      : held.why === "off"
        ? `Outside ${name}'s working hours`
        : `In ${name}'s quiet hours`;
  yield* chat
    .notice({
      orgId: ctx.orgId,
      chatId: AvalonChatId.make(here.chatId),
      messageId: arrivalNoteId(key),
      audience,
      body: `${why}: it arrives at ${text}.`,
      silent: true,
      when: {
        at: DateTime.formatIso(DateTime.makeUnsafe(held.at)),
        zone: held.zone,
        text,
        of: name,
      },
    })
    .pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Avalon couldn't say when a relay arrives", cause),
      ),
    );
});

const SEND_AS_AGREED = (name: string, what: string) =>
  `Not sent: what goes to ${name} now is this reminder's own words, already agreed. Send them again saying only this, with nothing you looked up: "${what}"`;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const identity = yield* AvalonIdentity;
  const chat = yield* AvalonChatService;
  const repo = yield* AvalonChatRepository;
  const queue = yield* AvalonEventQueue;
  const avalonFiles = yield* Effect.serviceOption(AvalonFiles);
  const store = yield* Effect.serviceOption(AvalonAttachmentStore);
  const memory = yield* Effect.serviceOption(Memory);
  const dailyTurns = yield* LeadAccess.dailyTurns;
  const lead = (scope: McpInvocationScope) =>
    resolveLead(scope).pipe(
      Effect.provideService(AvalonIdentity, identity),
      Effect.provideService(SqlClient.SqlClient, sql),
    );
  type Lead = Effect.Success<ReturnType<typeof lead>>;

  /**
   * What a follow-up due in this turn asks this person, once its setter typed it or tapped its
   * card: those words may go out though the turn read a mail or a record made from one.
   */
  const agreedWords = Effect.fn("AvalonHandoff.agreedWords")(function* (
    ctx: Lead,
    personId: AvalonPersonId,
  ) {
    if (Option.isNone(memory)) return undefined;
    const due = yield* sql<{ itemId: string }>`
      SELECT json_extract(e.json, '$.subject.itemId') AS "itemId" FROM avalon_events e
      WHERE e.org_id = ${ctx.orgId} AND e.wakeup_id = ${ctx.wakeupId} AND e.tag = 'deferral.due'
        AND json_extract(e.json, '$.subject.type') = 'deferral' ORDER BY e.event_id`;
    if (due.length === 0) return undefined;
    const [person] = yield* sql<{ handle: string }>`SELECT handle FROM avalon_people
      WHERE org_id = ${ctx.orgId} AND person_id = ${personId} ORDER BY person_id`;
    for (const one of due) {
      const itemId = AvalonMemoryItemId.make(one.itemId);
      const item = Option.getOrUndefined(
        yield* memory.value.readItemQuietly(ctx.orgId, itemId, "triggers").pipe(Effect.option),
      );
      if (item?.head.on_due !== "ask" || item.head.owner !== person?.handle) continue;
      if ((yield* itemSource(ctx.orgId, itemId, item.head.source_event)) !== undefined) continue;
      return { itemId, what: item.head.what ?? item.head.title };
    }
    return undefined;
  });

  /**
   * The live leads of the caller's owner, the caller included, oldest first, each with a direct
   * chat that binds exactly that owner and that lead. Another person's leads and another org's
   * are never listed, so they can't be reached either.
   */
  const colleagues = Effect.fn("AvalonHandoff.colleagues")(function* (ctx: Lead) {
    const rows = yield* sql`
      SELECT l.agent_id AS "agentId", l.name, l.domain, l.charter,
        l.owner_chat_id AS "ownerChatId", a.owner_person_id AS "ownerPersonId",
        (SELECT m.member_id FROM avalon_chat_members m WHERE m.org_id = l.org_id
          AND m.chat_id = l.owner_chat_id AND m.principal_kind = 'agent'
          AND m.agent_id = l.agent_id AND m.left_at IS NULL
          ORDER BY m.joined_at, m.member_id LIMIT 1) AS "memberId"
      FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      JOIN avalon_agents me ON me.org_id = l.org_id AND me.agent_id = ${ctx.agentId}
        AND me.role = 'lead' AND me.retired_at IS NULL
      JOIN avalon_chats c ON c.org_id = l.org_id AND c.chat_id = l.owner_chat_id
        AND c.kind = 'direct' AND c.direct_key = a.owner_person_id || ':' || l.agent_id
      WHERE l.org_id = ${ctx.orgId} AND a.role = 'lead' AND a.retired_at IS NULL
        AND a.owner_person_id = me.owner_person_id
      ORDER BY a.created_at, l.agent_id`;
    return yield* decodeColleagues(rows);
  });

  /** The events that woke this lead now, as stored. */
  const wakeEvents = Effect.fn("AvalonHandoff.wakeEvents")(function* (ctx: Lead) {
    const rows = yield* sql<{ json: string }>`SELECT json FROM avalon_events
      WHERE org_id = ${ctx.orgId} AND agent_id = ${ctx.agentId} AND wakeup_id = ${ctx.wakeupId}
      ORDER BY event_id`;
    return yield* decodeEvents(rows.map((row) => row.json));
  });

  /** A person's own text in a live group, from this wake-up's stored events and messages. */
  const groupAsk = Effect.fn("AvalonHandoff.groupAsk")(function* (
    ctx: Lead,
    sourceEventId: string,
  ) {
    const [stored] = yield* sql<{ json: string }>`SELECT json FROM avalon_events
      WHERE org_id = ${ctx.orgId} AND agent_id = ${ctx.agentId} AND wakeup_id = ${ctx.wakeupId}
        AND event_id = ${sourceEventId} ORDER BY event_id`;
    if (stored === undefined) return yield* missing();
    const event = yield* decodeEvent(stored.json);
    if (event._tag !== "chat.message" || event.origin !== undefined) return undefined;
    const message = yield* repo
      .getMessage({ orgId: ctx.orgId, messageId: event.messageId })
      .pipe(Effect.map(Option.getOrUndefined));
    if (
      message === undefined ||
      message.chatId !== event.chatId ||
      message.author._tag !== "human" ||
      message.kind !== "text" ||
      message.status !== "posted"
    )
      return undefined;
    const [room] = yield* sql<{ title: string | null }>`SELECT title FROM avalon_chats
      WHERE org_id = ${ctx.orgId} AND chat_id = ${event.chatId} AND kind <> 'direct'
        AND archived_at IS NULL ORDER BY chat_id`;
    if (room === undefined) return undefined;
    const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
      WHERE org_id = ${ctx.orgId} AND person_id = ${message.author.personId} ORDER BY person_id`;
    return {
      message,
      personId: message.author.personId,
      personName: person?.name ?? "them",
      room: room.title ?? "the group",
    };
  });

  /**
   * A teammate's own text in their direct chat with this lead, from this wake-up's stored event
   * and message. Undefined when the event was asked anywhere else.
   */
  const directAsk = Effect.fn("AvalonHandoff.directAsk")(function* (
    ctx: Lead,
    sourceEventId: string,
  ) {
    const access = Effect.provideService(SqlClient.SqlClient, sql);
    const [stored] = yield* sql<{ json: string }>`SELECT json FROM avalon_events
      WHERE org_id = ${ctx.orgId} AND agent_id = ${ctx.agentId} AND wakeup_id = ${ctx.wakeupId}
        AND event_id = ${sourceEventId} ORDER BY event_id`;
    if (stored === undefined) return yield* missing();
    const event = yield* decodeEvent(stored.json);
    if (event._tag !== "chat.message") return undefined;
    const message = yield* repo
      .getMessage({ orgId: ctx.orgId, messageId: event.messageId })
      .pipe(Effect.map(Option.getOrUndefined));
    if (message === undefined || message.chatId !== event.chatId || message.author._tag !== "human")
      return undefined;
    const personId = message.author.personId;
    const [direct] = yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${ctx.orgId}
      AND chat_id = ${event.chatId} AND kind = 'direct' AND archived_at IS NULL
      AND direct_key = ${directKey(personId, ctx.agentId)}`;
    if (direct === undefined || (yield* ownerLevel(ctx.orgId, personId).pipe(access)))
      return undefined;
    // A copy Avalon posted: passed on to this lead (`origin`) or taken private from a group.
    const [copied] =
      message.clientMessageId === undefined
        ? []
        : yield* sql`SELECT 1 FROM avalon_handoffs WHERE org_id = ${ctx.orgId}
            AND message_id = ${message.clientMessageId} AND to_agent_id = ${ctx.agentId}`;
    if (event.origin !== undefined || copied !== undefined) return yield* refuse(ONE_HOP);
    if (
      message.kind !== "text" ||
      message.status !== "posted" ||
      event.provenance._tag !== "human" ||
      event.provenance.personId !== personId
    )
      return yield* refuse("Only a person's own message can be passed on.");
    const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
      WHERE org_id = ${ctx.orgId} AND person_id = ${personId} AND removed_at IS NULL
      ORDER BY person_id`;
    if (person === undefined || (yield* turnAsker(ctx).pipe(access)) !== personId)
      return yield* refuse("Only one person's own request can be passed on from here.");
    return { message, personId, personName: person.name } satisfies TeammateAsk;
  });

  /**
   * A teammate's own request goes to the agent that owns it, among the owner's leads they may
   * message (`Reach`); one they may not is refused. Their stored words stay separate from agent context.
   * Cards an earlier build drew to let them talk keep answering retries until they close.
   */
  const passOn = Effect.fn("AvalonHandoff.passOn")(function* (
    ctx: Lead,
    ask: TeammateAsk,
    input: typeof HandOffInput.Type,
  ) {
    const access = Effect.provideService(SqlClient.SqlClient, sql);
    const all = yield* colleagues(ctx);
    const self = all.find((entry) => entry.agentId === ctx.agentId);
    if (self === undefined) return yield* missing();
    const others = all.filter((entry) => entry.agentId !== ctx.agentId);
    const reachable: Array<Colleague> = [];
    const restricted: Array<Colleague> = [];
    for (const entry of others)
      ((yield* Reach.reaches(
        ctx.orgId,
        Reach.person(ask.personId),
        Reach.agent(entry.agentId),
      ).pipe(access))
        ? reachable
        : restricted
      ).push(entry);
    // Names are looked up among the reachable first, so a miss never lists the others.
    const reached = agentsNamed(reachable, input.to);
    const unreached = reached.length === 0 ? agentsNamed(restricted, input.to) : [];
    const target = reached.length === 1 ? reached[0] : undefined;
    const asked = unreached.length === 1 ? unreached[0] : undefined;
    const dest = target ?? asked;
    if (dest === undefined)
      return yield* new AvalonChatError({
        reason: reached.length > 1 ? "invalid_state" : "not_found",
        message: `${reached.length > 1 ? "Several agents answer to that" : "No agent answers to that"}. ${reachable.length === 0 ? `${ask.personName} may message no other agent.` : `The ones they may message: ${reachable.map((entry) => entry.name).join(", ")}.`} ${NOTHING}`,
      });
    const { messageId } = ask.message;
    const now = yield* Clock.currentTimeMillis;
    const person = ask.personName;
    const agent = dest.name;
    const [ownerRow] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
      WHERE org_id = ${ctx.orgId} AND person_id = ${self.ownerPersonId} ORDER BY person_id`;
    const owner = ownerRow?.name ?? "the owner";
    // Read now, at this call: what they may do is told as it stands, not as it was asked.
    const mayNow = target !== undefined;
    const directly = `${person} may message ${agent} now, so they can ask it directly.`;
    const cannot = `${person} and ${agent} can't message each other here now.`;
    const confirm = `Anything that would leave the company, such as a mail or a payment, still needs ${owner}'s own Confirm.`;
    const alreadyShown = `Avalon Flow has posted a line in this chat telling ${person} it went to ${agent}, who answers them in their chat with it, so don't say that again. If you have nothing to add, end with avalon_skip.${mayNow ? "" : ` ${person} may not message ${agent} now.`}`;
    const asksOnCard = `The card asks ${owner} to let this request reach ${agent} and to let ${person} message ${agent} from then on. ${confirm} When a yes or a not this time takes effect, Avalon Flow posts it in this chat.`;
    const waits = {
      passed: false as const,
      note: mayNow
        ? `${owner} was asked on a card whether to let ${person} message ${agent} and hasn't answered yet, so this request has not gone to ${agent}. ${directly}`
        : `${person} may not message ${agent}, so ${owner} has been asked on a card whether to let them and hasn't answered yet; nothing has gone to ${agent}. ${asksOnCard} Tell ${person} it is with ${owner}, and promise nothing more.`,
    };
    const alreadyAsked = {
      passed: false as const,
      note: mayNow
        ? `${owner} was asked on a card about an earlier request of ${person}'s for ${agent} and hasn't answered yet; this message was not passed on. ${directly}`
        : `${owner} has already been asked on a card about an earlier request of ${person}'s for ${agent} and hasn't answered yet, so this message was not passed on. That card asks ${owner} to let that earlier request reach ${agent} and to let ${person} message ${agent} from then on. ${confirm} Tell ${person} so, and promise nothing more.`,
    };
    /** Who answered the card, by name, and when, on the owner's clock; nothing when not stored. */
    const decision = Effect.fnUntraced(function* (widgetId: AvalonWidgetId) {
      const [tap] = yield* sql<{ name: string | null; at: string }>`SELECT
          p.display_name AS name, m.created_at AS at
        FROM avalon_card_plans c
        JOIN avalon_messages m ON m.org_id = c.org_id AND m.message_id = c.ran_message_id
        LEFT JOIN avalon_people p ON p.org_id = m.org_id AND p.person_id = m.author_person_id
        WHERE c.org_id = ${ctx.orgId} AND c.widget_id = ${widgetId} AND c.ran_message_id IS NOT NULL
        ORDER BY m.seq LIMIT 1`;
      if (tap?.name == null) return undefined;
      const clock = {
        zone: yield* ownerZone(ctx.orgId).pipe(access),
        locale: yield* textLocale(ctx.orgId).pipe(access),
      };
      return {
        by: tap.name,
        on: formatAvalonWhen(Date.parse(tap.at), "dayTime", clock).replace(/,/g, ""),
      };
    });
    /**
     * Where this message already went: there again is what came of it as it stands now, from
     * the card it was asked on or waited on, elsewhere refused.
     */
    const recorded = Effect.fnUntraced(function* () {
      const [record] = yield* sql<{
        toAgentId: AvalonAgentId;
        state: string | null;
        widgetId: AvalonWidgetId | null;
      }>`SELECT to_agent_id AS "toAgentId", route_state AS state, route_widget_id AS "widgetId"
        FROM avalon_handoffs WHERE org_id = ${ctx.orgId} AND message_id = ${messageId}
        ORDER BY message_id`;
      if (record === undefined) return undefined;
      if (record.toAgentId !== dest.agentId)
        return yield* refuse(
          "This request is already recorded for another agent, and a request goes to one agent only.",
        );
      const letThem = (tap: { by: string; on: string } | undefined) =>
        tap === undefined
          ? `On the card, the answer was to let ${person} message ${agent}`
          : `${tap.by} let ${person} message ${agent} on ${tap.on}`;
      if (record.state === "passed") {
        if (record.widgetId === null)
          return { to: agent, passed: true as const, note: alreadyShown };
        return {
          to: agent,
          passed: true as const,
          note: `${letThem(yield* decision(record.widgetId))}, and this request was put in ${person}'s chat with ${agent} for ${agent} to answer. ${alreadyShown}`,
        };
      }
      // The card's own request: this message, or the earlier one this message waited on.
      const [card] =
        record.widgetId === null || (record.state !== "pending" && record.state !== "waited")
          ? []
          : yield* sql<{ state: string; chatId: string | null; fromAgentId: AvalonAgentId }>`SELECT
                h.route_state AS state, m.chat_id AS "chatId", h.from_agent_id AS "fromAgentId"
              FROM avalon_handoffs h LEFT JOIN avalon_messages m ON m.org_id = h.org_id
                AND m.message_id = h.message_id
              WHERE h.org_id = ${ctx.orgId} AND h.route_widget_id = ${record.widgetId}
                AND h.route_state <> 'waited'
              ORDER BY h.message_id LIMIT 1`;
      const state = card?.state ?? record.state;
      const waited = record.state === "waited";
      const earlier = waited ? "an earlier request" : "this request";
      const again = mayNow ? directly : cannot;
      const notPassed = waited
        ? "so it was not passed on, and neither was this message, which waited on it"
        : "so nothing was passed on";
      if (state === "pending" && record.widgetId !== null) {
        const widget = yield* repo.getWidget({ orgId: ctx.orgId, widgetId: record.widgetId });
        if (Option.isSome(widget) && widget.value.closedAt === null) {
          if (!choiceExpired(widget.value, now)) return waited ? alreadyAsked : waits;
          return {
            passed: false as const,
            note: `The card asking ${owner} about ${earlier} of ${person}'s for ${agent} expired unanswered, ${notPassed}. Tell ${person} so; ${again}`,
          };
        }
        // Avalon doesn't keep who cleared a chat; a closed card that ran nothing was never answered.
        const ended = Option.isNone(widget)
          ? "was cleared from the chat before anyone answered it"
          : "was closed before anyone answered it";
        return {
          passed: false as const,
          note: `The card asking ${owner} about ${earlier} of ${person}'s for ${agent} ${ended}, ${notPassed}. Tell ${person} so; ${again}`,
        };
      }
      if (state === "declined" && record.widgetId !== null) {
        const tap = yield* decision(record.widgetId);
        const said =
          tap === undefined
            ? `The card about ${earlier} of ${person}'s for ${agent} was answered not this time`
            : `${tap.by} said not this time on ${tap.on} to ${earlier} of ${person}'s for ${agent}`;
        // The decline is posted where the card's own request was asked.
        const from = all.find((entry) => entry.agentId === card?.fromAgentId)?.name;
        const where =
          !waited || card?.chatId === ask.message.chatId
            ? "in this chat"
            : from === undefined
              ? "in the chat that request was asked in"
              : `in ${person}'s chat with ${from}`;
        return {
          passed: false as const,
          note: `${said}, ${notPassed}. Avalon Flow posted that answer ${where}. Tell ${person} it was declined; ${mayNow ? directly : cannot}`,
        };
      }
      if (state === "passed" && record.widgetId !== null) {
        return {
          passed: false as const,
          note: `${letThem(yield* decision(record.widgetId))}, and their earlier request went there; this message was not passed on. ${mayNow ? `Tell ${person} they can message ${agent} directly now.` : `${person} may not message ${agent} now, so tell them this message wasn't passed on.`}`,
        };
      }
      // Avalon's copy is in the other chat; only the turn's cancelling is known, not what was read.
      const [copied] =
        record.state === "stale"
          ? yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${ctx.orgId}
              AND origin_json IS NOT NULL AND json_extract(origin_json, '$.messageId') = ${messageId}
              AND status = 'posted' ORDER BY seq LIMIT 1`
          : [];
      if (copied !== undefined)
        return {
          passed: false as const,
          note: `This request is in ${person}'s chat with ${agent}, but the turn that would have answered it was cancelled. ${mayNow ? `${person} can ask ${agent} about it there.` : `${person} may not message ${agent} now.`} Tell ${person} so, and promise nothing more.`,
        };
      if (waited)
        return {
          passed: false as const,
          note: `${card === undefined ? `What came of the earlier request of ${person}'s for ${agent} is no longer recorded` : `An earlier request of ${person}'s for ${agent} was cancelled without an answer from ${agent}`}, and this message, which waited on it, was not passed on. Tell ${person} so; ${again}`,
        };
      return {
        passed: false as const,
        note: `This request to ${agent} was cancelled without an answer from ${agent}. Tell ${person} so; ${again}`,
      };
    });
    const before = yield* recorded();
    if (before !== undefined) return before;
    if (target === undefined)
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: Reach.restrictedLine(person, agent, person),
      });
    // Their turns count as ChatWake counts them: one past today's would not be admitted.
    const used = yield* LeadAccess.recentTurns({
      orgId: ctx.orgId,
      personId: ask.personId,
      now,
    }).pipe(access);
    if (used.turns >= dailyTurns && (yield* teammatesLimited(ctx.orgId).pipe(access)))
      return {
        passed: false as const,
        note: `${ask.personName} has reached today's limit, so nothing was passed on. Tell them they can ask again later.`,
      };
    const claimed = yield* sql`INSERT INTO avalon_handoffs
        (org_id, message_id, from_agent_id, to_agent_id, event_id, created_at, route_state)
      VALUES (${ctx.orgId}, ${messageId}, ${ctx.agentId}, ${target.agentId},
        ${forwardEventId(messageId)}, ${now}, 'passed')
      ON CONFLICT (org_id, message_id) DO NOTHING RETURNING message_id`;
    if (claimed.length === 0) return (yield* recorded()) ?? (yield* unavailable());
    const outside = yield* outsideStamp(ctx).pipe(access);
    const note = input.request.trim().replace(/\s+/g, " ");
    if (
      note !== "" &&
      typedName(note) !== typedName(ask.message.body.replace(/\s+/g, " ")) &&
      (yield* unreadableBy(ctx.orgId, ask.personId, note).pipe(access)) === undefined
    ) {
      const direct = yield* chat.createDirect(
        { _tag: "person", orgId: ctx.orgId, personId: ask.personId },
        { orgId: ctx.orgId, agentId: target.agentId },
      );
      // The forwarded-notice prefix lets the receiving prompt quote this as recent chat data.
      yield* chat.notice({
        orgId: ctx.orgId,
        chatId: direct.chatId,
        audience: "chat",
        messageId: AvalonMessageId.make(
          `${STORED_ID.forwardedContextDash}${forwardEventId(messageId)}`,
        ),
        body: `Context from ${self.name}: ${encoded(note)}`,
        relay: { kind: "sent_by", agentId: ctx.agentId },
        composedIn: { agentId: ctx.agentId, wakeupId: ctx.wakeupId },
        silent: true,
      });
    }
    yield* forward({ ask, from: self, to: target, outside }).pipe(
      Effect.provideService(AvalonChatService, chat),
      Effect.provideService(AvalonEventQueue, queue),
      Effect.provideService(AvalonChatRepository, repo),
      access,
    );
    return { to: target.name, passed: true as const, note: alreadyShown };
  });

  /**
   * The teammate's message a routed request started from, when this event is that message or
   * its passed-on copy: the owner side is asked about it once, by whichever agent asks first.
   * A copy (`origin`) whose original or hand-off is gone is "cleared": nothing is left to quote.
   */
  const routedFrom = Effect.fn("AvalonHandoff.routedFrom")(function* (
    ctx: Lead,
    sourceEventId: string,
  ) {
    const [source] = yield* sql<{ asked: string | null; copied: number }>`SELECT
        COALESCE(json_extract(c.origin_json, '$.messageId'), json_extract(e.json, '$.messageId'))
          AS asked,
        (c.origin_json IS NOT NULL OR json_extract(e.json, '$.origin.personId') IS NOT NULL)
          AS copied
      FROM avalon_events e LEFT JOIN avalon_messages c ON c.org_id = e.org_id
        AND c.message_id = json_extract(e.json, '$.messageId')
      WHERE e.org_id = ${ctx.orgId} AND e.agent_id = ${ctx.agentId}
        AND e.wakeup_id = ${ctx.wakeupId} AND e.event_id = ${sourceEventId}
        AND e.tag = 'chat.message'
      ORDER BY e.event_id LIMIT 1`;
    if (source === undefined) return undefined;
    const [row] =
      source.asked === null
        ? []
        : yield* sql<{ messageId: string; body: string | null }>`SELECT
              h.message_id AS "messageId", o.body
            FROM avalon_handoffs h LEFT JOIN avalon_messages o ON o.org_id = h.org_id
              AND o.message_id = h.message_id AND o.status = 'posted'
            WHERE h.org_id = ${ctx.orgId} AND h.message_id = ${source.asked}
              AND h.route_state = 'passed'
            ORDER BY h.message_id`;
    if (row?.body != null) return { messageId: row.messageId, body: row.body };
    return source.copied === 1 ? ("cleared" as const) : undefined;
  });

  /** What this person typed in the message a relay is about, whole. */
  const typedIn = Effect.fn("AvalonHandoff.typedIn")(function* (
    ctx: Lead,
    sourceEventId: string,
    personId: string,
  ) {
    const [row] = yield* sql<{ body: string }>`SELECT m.body FROM avalon_events e
      JOIN avalon_messages m ON m.org_id = e.org_id
        AND m.message_id = json_extract(e.json, '$.messageId')
      WHERE e.org_id = ${ctx.orgId} AND e.agent_id = ${ctx.agentId}
        AND e.wakeup_id = ${ctx.wakeupId} AND e.event_id = ${sourceEventId}
        AND e.tag = 'chat.message' AND m.author_person_id = ${personId}
        AND m.kind = 'text' AND m.status = 'posted'
      ORDER BY e.event_id LIMIT 1`;
    return row?.body;
  });

  /** The live leads in a chat now, who joined first first. */
  const roomAgents = Effect.fn("AvalonHandoff.roomAgents")(function* (ctx: Lead, chatId: string) {
    return yield* sql<{ agentId: AvalonAgentId; name: string; domain: string }>`
      SELECT l.agent_id AS "agentId", l.name, l.domain FROM avalon_chat_members m
      JOIN avalon_leads l ON l.org_id = m.org_id AND l.agent_id = m.agent_id
      JOIN avalon_agents a ON a.org_id = m.org_id AND a.agent_id = m.agent_id
        AND a.role = 'lead' AND a.retired_at IS NULL
      WHERE m.org_id = ${ctx.orgId} AND m.chat_id = ${chatId} AND m.principal_kind = 'agent'
        AND m.left_at IS NULL
      ORDER BY m.joined_at, l.agent_id`;
  });

  /** One of these by name, else by domain; the refusal names the ones there are. */
  const pick = <T extends { readonly name: string; readonly domain: string }>(
    agents: ReadonlyArray<T>,
    to: string,
  ) => {
    const wanted = typedName(to);
    const byName = agents.filter((entry) => typedName(entry.name) === wanted);
    const matches =
      byName.length > 0 ? byName : agents.filter((entry) => typedName(entry.domain) === wanted);
    if (matches.length === 1) return Effect.succeed(matches[0]!);
    return Effect.fail(
      new AvalonChatError({
        reason: matches.length === 0 ? "not_found" : "invalid_state",
        message: `${matches.length === 0 ? "No agent here answers to that name or domain" : "Several agents answer to that"}. The agents are: ${describeAgents(agents)}. ${NOTHING} Call again with one of those names.`,
      }),
    );
  };

  const SAID_BEFORE = { messages: 6, chars: 360 };
  const GROUP_HANDOFF_REFUSAL =
    "Agents don't hand off inside a group. Suggest that the person name the other agent with @, or use avalon_take_private instead.";

  /**
   * What the group said just before this message, one line each, so "those 2" still means something
   * in the private chat: only what its author reads there, and nothing that came from outside.
   */
  const saidBefore = Effect.fn("AvalonHandoff.saidBefore")(
    function* (message: AvalonMessage) {
      if (message.author._tag !== "human") return [];
      const rows = yield* sql<{ messageId: string; body: string; name: string }>`
      SELECT avalon_messages.message_id AS "messageId", avalon_messages.body,
        COALESCE(p.display_name, a.display_name) AS name
      FROM avalon_messages
      LEFT JOIN avalon_people p ON p.org_id = avalon_messages.org_id
        AND p.person_id = avalon_messages.author_person_id
      LEFT JOIN avalon_agents a ON a.org_id = avalon_messages.org_id
        AND a.agent_id = avalon_messages.author_agent_id
      WHERE avalon_messages.org_id = ${message.orgId} AND avalon_messages.chat_id = ${message.chatId}
        AND avalon_messages.kind = 'text' AND avalon_messages.status = 'posted'
        AND trim(avalon_messages.body) <> '' AND COALESCE(p.display_name, a.display_name) IS NOT NULL
        AND ${personReads(sql, message.author.personId)}
        AND (avalon_messages.message_id = ${message.replyTo ?? ""} OR (avalon_messages.seq < ${message.seq}
          AND avalon_messages.created_at > ${DateTime.formatIso(DateTime.subtract(DateTime.makeUnsafe(message.createdAt), { days: 1 }))}))
      ORDER BY avalon_messages.message_id = ${message.replyTo ?? ""} DESC, avalon_messages.seq DESC
      LIMIT ${SAID_BEFORE.messages}`;
      const shown = yield* Effect.filter(rows, (row) =>
        Effect.map(saysOutside(message.orgId, row), (outside) => !outside),
      );
      return shown
        .toReversed()
        .map((row) => `> ${row.name}: ${cutLine(row.body, SAID_BEFORE.chars)}`);
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );

  const takePrivate = Effect.fn("AvalonHandoff.takePrivate")(function* (
    scope: McpInvocationScope,
    input: typeof TakePrivateInput.Type,
  ) {
    const ctx = yield* lead(scope);
    const ask = yield* groupAsk(ctx, input.sourceEventId);
    if (ask === undefined)
      return yield* refuse(
        "Only a person's own message in a group can be taken private. Answer it here with what everyone here may see.",
      );
    const agents = yield* roomAgents(ctx, ask.message.chatId);
    const target =
      input.agent === undefined
        ? agents.find((entry) => entry.agentId === ctx.agentId)
        : yield* pick(agents, input.agent);
    if (target === undefined) return yield* missing();
    const key = takenPrivateClientId(ask.message.messageId);
    const claimed = yield* sql`INSERT INTO avalon_handoffs
        (org_id, message_id, from_agent_id, to_agent_id, event_id, created_at)
      VALUES (${ctx.orgId}, ${key}, ${ctx.agentId}, ${target.agentId}, ${key},
        ${yield* Clock.currentTimeMillis})
      ON CONFLICT (org_id, message_id) DO NOTHING RETURNING to_agent_id`;
    if (claimed.length === 0) {
      const [record] = yield* sql<{ toAgentId: AvalonAgentId }>`SELECT to_agent_id AS "toAgentId"
        FROM avalon_handoffs WHERE org_id = ${ctx.orgId} AND message_id = ${key} ORDER BY message_id`;
      if (record?.toAgentId !== target.agentId)
        return yield* refuse(
          "This was already taken private with another agent. Say in one line that it is answered directly.",
        );
    }
    const asker = { _tag: "person" as const, orgId: ctx.orgId, personId: ask.personId };
    const direct = yield* chat.createDirect(asker, { orgId: ctx.orgId, agentId: target.agentId });
    // The person's own words, posted as theirs in their own chat: that wakes the lead there at
    // their access, from stored rows. The notice quotes what they had just read; nothing of this
    // turn goes along. Avalon's copy (its claim's key is its client id), so nothing waiting there
    // takes it as their reply.
    const before = yield* saidBefore(ask.message);
    yield* chat.notice({
      orgId: ctx.orgId,
      chatId: direct.chatId,
      audience: "chat",
      messageId: AvalonMessageId.make(`${STORED_ID.privateDash}${shortHash(key, 32)}`),
      body: [`From ${ask.room}. ${target.name} answers you here.`, ...before].join("\n"),
    });
    yield* chat.send(asker, {
      chatId: direct.chatId,
      clientMessageId: key,
      body: ask.message.body,
      replies: false,
    });
    return { person: ask.personName, agent: target.name, continued: true as const };
  }, guarded("AvalonHandoff.takePrivate"));

  const personNamedIn = Effect.fn("AvalonHandoff.personNamed")(function* (ctx: Lead, name: string) {
    const found = yield* personNamed(ctx.orgId, name).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    if (found._tag !== "found")
      return yield* new AvalonChatError({
        reason: found._tag === "none" ? "not_found" : "invalid_state",
        message: `${personMiss(name, found)} Nothing was sent.`,
      });
    return { personId: found.item.id, name: found.item.name };
  });

  const relayTo = Effect.fn("AvalonHandoff.relayTo")(function* (
    ctx: Lead,
    input: typeof RelayInput.Type,
    postTo: PostTo,
    to: Effect.Success<ReturnType<typeof personNamedIn>>,
    source: { readonly chatId: string | null },
  ) {
    const access = Effect.provideService(SqlClient.SqlClient, sql);
    const [self] = yield* sql<{ name: string; owner: AvalonPersonId; ownerChatId: AvalonChatId }>`
      SELECT l.name, a.owner_person_id AS owner, l.owner_chat_id AS "ownerChatId" FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
      WHERE l.org_id = ${ctx.orgId} AND l.agent_id = ${ctx.agentId} ORDER BY l.agent_id`;
    if (self === undefined) return yield* missing();
    const hash = shortHash(to.personId, 16);
    // Any agent's check-in that reaches them takes it (`leftOpen`).
    const next =
      input.checkIn === true ? yield* nextCheckIn(ctx.orgId, to.personId).pipe(access) : undefined;
    if (input.checkIn === true && next === undefined)
      return yield* refuse(
        `No check-in that reaches ${to.name} is on: leave out checkIn to send it now.`,
      );
    const fileIds = input.files ?? [];
    if (fileIds.length > 0 && input.checkIn === true)
      return yield* refuseFiles(
        "Files can't wait for a check-in: leave out checkIn to send them now.",
      );
    // Copies on a message that a failure later in its transaction takes back.
    const placed: Array<string> = [];
    const unplace = Effect.suspend(() =>
      Option.isSome(store) && placed.length > 0 ? store.value.remove(placed) : Effect.void,
    );
    const attach = <A, E, R>(
      post: (attachments: ReadonlyArray<AvalonAttachment>) => Effect.Effect<A, E, R>,
      kept: (posted: A) => ReadonlyArray<AvalonAttachment>,
    ) =>
      fileIds.length === 0
        ? post([]).pipe(Effect.map((posted) => ({ posted, names: [] as ReadonlyArray<string> })))
        : Option.isNone(avalonFiles)
          ? Effect.fail(unavailable())
          : sendFiles(ctx, fileIds, [to.personId], post, (posted) =>
              Effect.succeed(kept(posted)),
            ).pipe(
              Effect.tap((sent) => Effect.sync(() => placed.push(...sent.kept))),
              Effect.provideService(AvalonFiles, avalonFiles.value),
              Option.isSome(store)
                ? Effect.provideService(AvalonAttachmentStore, store.value)
                : (effect) => effect,
              access,
            );
    const sentFiles = (names: ReadonlyArray<string>) =>
      names.length === 0 ? {} : { files: names };
    const requestedIds = new Set(fileIds);
    const receiptHash = stableStringify([...requestedIds].toSorted());
    // Keep the recipient key for the per-turn nudges. Delivery also distinguishes corrections
    // and attachments, but a retry omitting some already delivered files still gets its receipt.
    const recipient = `${relayPrefix(ctx.wakeupId)}${hash}`;
    const words = shortHash(input.text, 16);
    const prefix =
      next === undefined ? `${recipient}:${words}:` : leftKind(ctx.wakeupId, hash + ":" + words);
    const delivery = next === undefined ? `${prefix}${shortHash(receiptHash, 16)}` : prefix;
    const sentPrefix = storedClientId("send", prefix);
    const previous =
      next === undefined
        ? yield* sql<{ id: string; files: string | null; receipt: string | null }>`
      SELECT CASE WHEN substr(m.client_message_id, 1, ${sentPrefix.length}) = ${sentPrefix}
        THEN substr(m.client_message_id, 6) ELSE m.message_id END AS id,
        m.attachments_json AS files, t.request_hash AS receipt
      FROM avalon_messages m LEFT JOIN avalon_lead_tool_calls t
        ON t.org_id = m.org_id AND t.wakeup_id = ${ctx.wakeupId}
        AND (t.call_key = m.message_id OR 'send:' || t.call_key = m.client_message_id)
      WHERE m.org_id = ${ctx.orgId} AND m.posting_wakeup_id = ${ctx.wakeupId}
        AND (substr(m.message_id, 1, ${prefix.length}) = ${prefix}
          OR substr(m.client_message_id, 1, ${sentPrefix.length}) = ${sentPrefix})
      ORDER BY m.seq`
        : [];
    const replay =
      previous.find((one) => one.id === delivery) ??
      previous.find(
        (one) =>
          requestedIds.size === 0 ||
          (one.receipt === null
            ? one.files !== null && one.files !== "[]"
            : relayFileSetMatches(
                requestedIds,
                Option.getOrUndefined(
                  Option.map(decodeStoredFileIds(one.receipt), (ids) => new Set(ids)),
                ),
              )),
      );
    // A pending approval remains one editable message per recipient. No correction can
    // escape that decision, including a retry after the card was answered.
    const pendingId = next === undefined ? recipient : leftKind(ctx.wakeupId, hash);
    const storedRelayFileIds = () =>
      sql<{ hash: string }>`SELECT request_hash AS hash FROM avalon_lead_tool_calls
        WHERE org_id = ${ctx.orgId} AND wakeup_id = ${ctx.wakeupId} AND call_key = ${messageId}
        LIMIT 1`.pipe(
        Effect.map(([row]) =>
          row === undefined
            ? undefined
            : Option.getOrUndefined(
                Option.map(decodeStoredFileIds(row.hash), (ids) => new Set(ids)),
              ),
        ),
      );
    const recordRelayFiles = () =>
      sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
        VALUES (${ctx.orgId}, ${ctx.wakeupId}, ${messageId}, ${receiptHash})
        ON CONFLICT DO NOTHING`.pipe(Effect.asVoid);
    const toOwnerSide =
      (yield* ownerLevel(ctx.orgId, to.personId).pipe(access)) || to.personId === self.owner;
    const sender = yield* turnAsker(ctx).pipe(access);
    const senderLevel =
      sender !== null &&
      (sender === self.owner || (yield* ownerLevel(ctx.orgId, sender).pipe(access)));
    const [senderRow] =
      sender === null
        ? []
        : yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
            WHERE org_id = ${ctx.orgId} AND person_id = ${sender} ORDER BY person_id`;
    const reach = yield* Reach.mayReach(
      ctx.orgId,
      Reach.person(to.personId),
      Reach.agent(ctx.agentId),
    ).pipe(access);
    const unreached = new AvalonChatError({
      reason: "not_allowed",
      message:
        reach === "removed"
          ? `${to.name} is no longer on the team, so nothing was sent.`
          : Reach.restrictedLine(to.name, self.name, senderLevel ? null : senderRow?.name),
    });
    if (reach !== "allowed") return yield* unreached;
    // Whoever the words are from must reach them too, whichever agent carries them.
    const fromRestricted = Effect.fn("AvalonHandoff.relay.fromRestricted")(function* (
      from: AvalonPersonId,
      name: string | undefined,
    ) {
      if (from === to.personId) return;
      const pair = yield* Reach.mayReach(
        ctx.orgId,
        Reach.person(from),
        Reach.person(to.personId),
      ).pipe(access);
      if (pair === "restricted")
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: Reach.restrictedLine(to.name, name ?? "they", name ?? null),
        });
    });
    if (sender !== null) yield* fromRestricted(AvalonPersonId.make(sender), senderRow?.name);
    const theirChat =
      to.personId === self.owner
        ? self.ownerChatId
        : (yield* chat
            .createDirect(
              { _tag: "person", orgId: ctx.orgId, personId: to.personId },
              { orgId: ctx.orgId, agentId: ctx.agentId },
            )
            .pipe(Effect.mapError(() => unreached))).chatId;
    if (theirChat === source.chatId)
      return yield* refuse(`You are answering ${to.name} in this chat: answer them here.`);
    // Still sent: it waits in their chat for when they first sign in.
    const unseen = (yield* signedIn(ctx.orgId, to.personId).pipe(access))
      ? undefined
      : `${to.name} hasn't signed in to Avalon Flow yet: it waits in their chat with you and reaches them when they do. Nobody was alerted.`;
    // Words sent after the turn read outside text say so wherever they are drawn as someone's.
    // Each reader is named what they may see of it (`renderSource`): the recipient, and this turn.
    const read = yield* outsideStamp(ctx).pipe(access);
    // After someone's own mailbox the words wait on that person's card, as after outside text,
    // and never on a check-in that would deliver them later with no tap.
    const privateFor = yield* privateTo(ctx).pipe(access);
    const kept = privateFor !== null && privateFor !== to.personId;
    const agreed =
      read === undefined || kept ? undefined : yield* agreedWords(ctx, to.personId).pipe(access);
    const asAgreed = agreed !== undefined && !fileIds.length && saysOnly(agreed.what, input.text);
    if (agreed !== undefined && !asAgreed) {
      const first = yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key,
          request_hash) VALUES (${ctx.orgId}, ${ctx.wakeupId}, ${`relay:agreed:${agreed.itemId}`}, '')
        ON CONFLICT DO NOTHING RETURNING call_key`;
      if (first.length > 0) return yield* refuse(SEND_AS_AGREED(to.name, agreed.what));
    }
    const held = (read !== undefined && !asAgreed) || kept;
    const messageId = AvalonMessageId.make(held ? pendingId : (replay?.id ?? delivery));
    const ownerTurn = (yield* effectiveAudience(ctx).pipe(access)) === "owner_only";
    const afterReading =
      read === undefined ? {} : { afterReading: renderSource(read, toOwnerSide) };
    const sentAs = read === undefined ? "" : AS_REQUEST;
    const named = read === undefined ? {} : { source: renderSource(read, ownerTurn) };
    if (ownerTurn) {
      const direct = { chatId: theirChat };
      // Whose words these are: the one person the turn acts for, drawn as sent by them.
      const sentBy =
        sender === null
          ? {}
          : {
              relay: {
                kind: "sent_by" as const,
                agentId: ctx.agentId,
                personId: AvalonPersonId.make(sender),
                ...(senderRow === undefined ? {} : { personName: senderRow.name }),
                ...afterReading,
              },
            };
      const checkInPlan =
        next === undefined || privateFor !== null
          ? {}
          : { checkIn: { at: next.fallbackAt, when: `${next.title}, ${next.when}` } };
      // After outside text the words wait on a card for the person the turn acts for,
      // whether sent immediately or left for the owner's next check-in.
      if (held) {
        const question = yield* holdRelay(ctx, {
          asker: privateFor ?? sender,
          to: { personId: to.personId, name: to.name },
          chatId: direct.chatId,
          messageId,
          body: input.text,
          relay: {
            ...(sender === null ? {} : { personId: sender }),
            ...(senderRow === undefined ? {} : { personName: senderRow.name }),
            ...afterReading,
          },
          ...(source.chatId === null ? {} : { sourceChatId: source.chatId }),
          ...checkInPlan,
        }).pipe(Effect.provideService(AvalonChatService, chat), access);
        return {
          to: to.name,
          sent: false,
          note: RELAY_WAITING(to.name, fileIds.length > 0, question),
          ...named,
        };
      }
      if (next !== undefined && privateFor === null) {
        yield* holdLine({
          orgId: ctx.orgId,
          chatId: direct.chatId,
          personId: to.personId,
          key: messageId,
          body: input.text,
          audience: "chat",
          at: next.fallbackAt,
          deferred: "check_in",
          wakeupId: ctx.wakeupId,
          agentId: ctx.agentId,
          ...sentBy,
        }).pipe(access);
        return {
          to: to.name,
          sent: true as const,
          note: `${leftNote(to.name, next, "the asker")}${sentAs}`,
          ...named,
        };
      }
      const replayOwnerRelay = Effect.fn("AvalonHandoff.relay.replayOwner")(function* () {
        const [existing] = yield* sql<{
          body: string;
          attachments: string | null;
        }>`SELECT body, attachments_json AS attachments FROM avalon_messages
          WHERE org_id = ${ctx.orgId} AND chat_id = ${direct.chatId}
            AND client_message_id = ${storedClientId("send", messageId)}
          ORDER BY seq LIMIT 1`;
        if (existing === undefined) return undefined;
        const existingAttachments = Option.getOrElse(
          decodeStoredAttachments(existing.attachments),
          () => [],
        );
        const existingNames = existingAttachments.map((one) => one.name);
        const sentFileIds = requestedIds.size === 0 ? undefined : yield* storedRelayFileIds();
        if (existing.body !== input.text || !relayFileSetMatches(requestedIds, sentFileIds))
          return yield* alreadyRelayed(to.name, existingNames);
        return {
          to: to.name,
          sent: true as const,
          note: `${
            unseen ?? `Sent in ${to.name}'s chat with you; their answer arrives there.`
          }${sentAs}`,
          ...named,
          ...sentFiles(existingNames),
        };
      });
      if (fileIds.length > 0) {
        const existingOwner = yield* replayOwnerRelay();
        if (existingOwner !== undefined) return existingOwner;
      }
      const sent = yield* Effect.gen(function* () {
        const result = yield* attach(
          (attachments) =>
            postTo(
              { ...ctx, wakeupId: AvalonWakeupId.make(ctx.wakeupId) },
              to.personId,
              {
                chatId: direct.chatId,
                clientMessageId: messageId,
                body: input.text,
                intent: "answer",
                urgent: input.urgent,
                heldWords: unseen === undefined ? "relay_delivery" : "recipient_not_signed_in",
                ...sentBy,
                ...(attachments.length === 0 ? {} : { preStoredAttachments: attachments }),
              },
              fileIds.length > 0 ? () => recordRelayFiles() : undefined,
            ),
          (posted) => (isHeld(posted) ? [] : (posted.attachments ?? [])),
        );
        return { _tag: "posted" as const, posted: result.posted };
      }).pipe(
        Effect.catchIf(
          (error) =>
            isChatError(error) &&
            error.reason === "not_allowed" &&
            error.message === "Avalon Flow message retry conflict.",
          () =>
            replayOwnerRelay().pipe(
              Effect.flatMap((replayed) =>
                replayed === undefined
                  ? Effect.fail(alreadyRelayed(to.name, []))
                  : Effect.succeed({ _tag: "replayed" as const, result: replayed }),
              ),
            ),
        ),
      );
      if (sent._tag === "replayed") return sent.result;
      const { posted } = sent;
      if (isHeld(posted))
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const [kept] = yield* sql`SELECT 1 FROM avalon_held_posts
              WHERE org_id = ${ctx.orgId} AND chat_id = ${direct.chatId} AND kind = ${messageId}`;
            if (kept !== undefined)
              yield* arrivesNote(chat, ctx, to.name, posted, messageId, "owner").pipe(access);
          }),
        );
      const postedNames = isHeld(posted) ? [] : (posted.attachments ?? []).map((one) => one.name);
      return {
        to: to.name,
        sent: true as const,
        note: `${
          unseen ??
          (isHeld(posted)
            ? `${heldUntil(to.name, posted)}; Avalon Flow delivers it in their chat with you then. Tell the asker they'll have it then; their answer arrives there.`
            : `Sent in ${to.name}'s chat with you; their answer arrives there.`)
        }${isHeld(posted) ? "" : replacedLine(to.name, posted.replaced)}${sentAs}`,
        ...named,
        ...sentFiles(postedNames),
      };
    }
    // A teammate's turn: their request or their words, to anyone in the company.
    const behind = yield* turnPeople(ctx).pipe(access);
    const askers = behind?.askers ?? [];
    // `askers` leaves out the owner level: an owner who alone asked here, after outside text,
    // gets the same Send card a teammate does.
    const asker =
      askers.length === 1
        ? askers[0]
        : askers.length === 0 && held && sender !== null
          ? AvalonPersonId.make(sender)
          : undefined;
    if (asker === undefined)
      return yield* refuse("Only one person's own request can be passed on from here.");
    if (asker !== sender)
      yield* fromRestricted(
        asker,
        (yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
          WHERE org_id = ${ctx.orgId} AND person_id = ${asker} ORDER BY person_id`)[0]?.name,
      );
    const original = yield* routedFrom(ctx, input.sourceEventId);
    if (original === "cleared")
      return yield* new AvalonChatError({
        reason: "not_found",
        message: "The message this was about has been cleared, so nothing was sent.",
      });
    // As it is sent, on one line: what is checked for its reader is exactly what they will read.
    const flat = (text: string) => text.replace(/\s+/g, " ");
    // A routed relay quotes her stored words too, so they are held to the same reader.
    if (!toOwnerSide)
      for (const text of [
        input.text,
        ...(original === undefined ? [] : [original.body]),
        ...(afterReading.afterReading === undefined ? [] : [afterReading.afterReading]),
      ]) {
        // Judged by what everyone below the owner level reading this turn may read, as a nudge is:
        // a refusal here would tell a silent reader a figure is real.
        const why = yield* unreadableBy(
          ctx.orgId,
          to.personId,
          flat(text),
          behind?.people ?? [asker],
        ).pipe(access);
        if (why !== undefined)
          return yield* refuse(
            `Not for ${to.name}: ${why}. Send it without that, or ask the owner to share it with ${to.name}.`,
          );
      }
    const [who] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
      WHERE org_id = ${ctx.orgId} AND person_id = ${asker} ORDER BY person_id`;
    const askedAlready = `The owner side was already asked about this request, so nothing more was sent. Tell ${who?.name ?? "them"} it is with them.`;
    // Before a chat is opened for it; the claim below still decides.
    if (original !== undefined) {
      const [free] = yield* sql`SELECT 1 FROM avalon_handoffs
        WHERE org_id = ${ctx.orgId} AND message_id = ${original.messageId}
          AND route_state = 'passed'
          AND (asked_message_id IS NULL OR asked_message_id = ${messageId})`;
      if (free === undefined) return yield* refuse(askedAlready);
    }
    const chatId = theirChat;
    const quoted = (text: string) => `"${flat(text).replace(/"/g, "'")}"`;
    // Nobody else can open the chat they typed it in. So their own words go whole only from the card
    // that shows them exactly what is sent; else the agent hears once that it left things out.
    const alreadyTold =
      (yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${ctx.orgId}
        AND posting_wakeup_id = ${ctx.wakeupId} AND chat_id = ${chatId}
        AND substr(message_id, 1, ${recipient.length}) = ${recipient} LIMIT 1`).length > 0;
    const typed =
      original === undefined && toOwnerSide && !alreadyTold
        ? yield* typedIn(ctx, input.sourceEventId, asker)
        : undefined;
    const isShort = typed !== undefined && leavesOut(flat(input.text), flat(typed));
    if (isShort && !held) {
      const told = yield* sql`INSERT INTO avalon_lead_tool_calls
          (org_id, wakeup_id, call_key, request_hash)
        VALUES (${ctx.orgId}, ${ctx.wakeupId}, ${`relay:left-out:${hash}`}, '1')
        ON CONFLICT DO NOTHING RETURNING call_key`;
      if (told.length > 0) return yield* refuse(LEFT_OUT(to.name));
    }
    const theirs = isShort && held ? typed : original?.body;
    // Their words, quoted and named as theirs: a request to decide, never the owner's instruction.
    // Where theirs say more, or a routed request stored them, the agent's own are named as its.
    const body =
      theirs === undefined
        ? `${who?.name ?? "A teammate"} asked ${self.name}:\n${quoted(input.text)}`
        : `${who?.name ?? "A teammate"} asked:\n${quoted(theirs)}\n${self.name} suggests: ${flat(input.text)}`;
    const where = { orgId: ctx.orgId, personId: to.personId, chatId };
    const relay = {
      kind: "sent_by" as const,
      agentId: ctx.agentId,
      personId: asker,
      ...(who === undefined ? {} : { personName: who.name }),
      ...afterReading,
    };
    // After outside text the words wait on her card (including check-in relays); a routed request is claimed for it now.
    if (held) {
      if (original !== undefined) {
        const claimed = yield* sql`UPDATE avalon_handoffs SET asked_message_id = ${messageId}
          WHERE org_id = ${ctx.orgId} AND message_id = ${original.messageId}
            AND route_state = 'passed'
            AND (asked_message_id IS NULL OR asked_message_id = ${messageId})
          RETURNING message_id`;
        if (claimed.length === 0) return yield* refuse(askedAlready);
      }
      const question = yield* holdRelay(ctx, {
        asker: privateFor ?? asker,
        to: { personId: to.personId, name: to.name },
        chatId,
        messageId,
        body,
        relay: {
          personId: asker,
          ...(who === undefined ? {} : { personName: who.name }),
          ...afterReading,
        },
        ...(source.chatId === null ? {} : { sourceChatId: source.chatId }),
        waits: true,
        ...(next === undefined || privateFor !== null
          ? {}
          : { checkIn: { at: next.fallbackAt, when: `${next.title}, ${next.when}` } }),
      }).pipe(Effect.provideService(AvalonChatService, chat), access);
      return {
        to: to.name,
        sent: false,
        note: RELAY_WAITING(to.name, fileIds.length > 0, question),
        ...named,
      };
    }
    const replayNoticeRelay = Effect.fn("AvalonHandoff.relay.replayNotice")(function* () {
      const [existing] = yield* sql<{
        chatId: string;
        authorKind: string;
        body: string;
        attachments: string | null;
      }>`SELECT chat_id AS "chatId", author_kind AS "authorKind", body,
          attachments_json AS attachments FROM avalon_messages
        WHERE org_id = ${ctx.orgId} AND message_id = ${messageId} LIMIT 1`;
      if (existing === undefined) return undefined;
      const [waiting] = yield* sql<{ personId: string }>`SELECT person_id AS "personId"
        FROM avalon_waiting WHERE org_id = ${ctx.orgId} AND message_id = ${messageId}
        ORDER BY waiting_id LIMIT 1`;
      const existingAttachments = Option.getOrElse(
        decodeStoredAttachments(existing.attachments),
        () => [],
      );
      const existingNames = existingAttachments.map((one) => one.name);
      const sentFileIds = requestedIds.size === 0 ? undefined : yield* storedRelayFileIds();
      if (
        existing.authorKind === "human" ||
        existing.chatId !== chatId ||
        existing.body !== body ||
        waiting?.personId !== to.personId ||
        !relayFileSetMatches(requestedIds, sentFileIds)
      )
        return yield* alreadyRelayed(to.name, existingNames);
      return {
        to: to.name,
        sent: true as const,
        note: `${
          unseen ??
          `It waits on ${to.name} in their chat with you, quoted as ${who?.name ?? "the asker"}'s words. Tell them it is with ${to.name}; the answer comes back through you.`
        }${sentAs}`,
        ...named,
        ...sentFiles(existingNames),
      };
    });
    // One step: the one ask about a routed request, and the message that carries it.
    const sent = sql.withTransaction(
      Effect.gen(function* () {
        if (original !== undefined) {
          const claimed = yield* sql`UPDATE avalon_handoffs SET asked_message_id = ${messageId}
            WHERE org_id = ${ctx.orgId} AND message_id = ${original.messageId}
              AND route_state = 'passed'
              AND (asked_message_id IS NULL OR asked_message_id = ${messageId})
            RETURNING message_id`;
          if (claimed.length === 0) return yield* refuse(askedAlready);
        }
        if (next !== undefined && privateFor === null) {
          yield* holdLine({
            ...where,
            key: messageId,
            body,
            audience: "chat",
            at: next.fallbackAt,
            deferred: "check_in",
            wakeupId: ctx.wakeupId,
            waits: true,
            agentId: ctx.agentId,
            relay,
          }).pipe(access);
          return {
            to: to.name,
            sent: true as const,
            note: `${leftNote(to.name, next, who?.name ?? "the asker")}${sentAs}`,
            ...named,
          };
        }
        if (fileIds.length > 0) {
          const existingNotice = yield* replayNoticeRelay();
          if (existingNotice !== undefined) return existingNotice;
        }
        const replaced =
          input.urgent === undefined
            ? 0
            : yield* urgentNow(
                {
                  ...where,
                  agentId: ctx.agentId,
                  wakeupId: ctx.wakeupId,
                  reason: input.urgent,
                },
                chat,
              ).pipe(access);
        const held = input.urgent === undefined ? yield* holdFor(where).pipe(access) : undefined;
        if (held?.why === "away" && fileIds.length > 0)
          return yield* refuseFiles(`${to.name} is away, and files can't wait for them.`);
        if (held?.why === "away") {
          const at = yield* holdLine({
            ...where,
            key: messageId,
            body,
            audience: "chat",
            at: held.at,
            quiet: held.why,
            told: unseen === undefined ? "relay_waiting" : "recipient_not_signed_in",
            wakeupId: ctx.wakeupId,
            waits: true,
            agentId: ctx.agentId,
            relay,
          }).pipe(access);
          yield* arrivesNote(chat, ctx, to.name, { ...held, at }, messageId, "chat").pipe(access);
          return {
            to: to.name,
            sent: true as const,
            note: `${
              unseen ??
              `${heldUntil(to.name, { ...held, at })}; Avalon Flow delivers it then, waiting on them in their chat with you. Tell ${who?.name ?? "the asker"} it reaches ${to.name} then; the answer comes back through you.`
            }${sentAs}`,
            ...named,
          };
        }
        // A burst alerts once: the push leaves a later one on the badge only (`AvalonPushSender`).
        const quietBurst =
          input.urgent === undefined &&
          (yield* relayBurst({
            orgId: ctx.orgId,
            chatId,
            personId: to.personId,
            agentId: ctx.agentId,
            asker,
            messageId,
          }).pipe(access));
        const outcome = yield* Effect.gen(function* () {
          const result = yield* attach(
            (attachments) =>
              chat.notice({
                orgId: ctx.orgId,
                chatId,
                audience: "chat",
                messageId,
                waitingFor: to.personId,
                body,
                from: ctx.agentId,
                relay,
                composedIn: { agentId: ctx.agentId, wakeupId: ctx.wakeupId },
                ...(attachments.length === 0 ? {} : { attachments }),
              }),
            (posted) => posted.message.attachments ?? [],
          );
          return { _tag: "posted" as const, posted: result.posted };
        }).pipe(
          Effect.catchIf(
            (error) =>
              isChatError(error) &&
              error.reason === "not_allowed" &&
              error.message === "Chat operation not allowed.",
            () =>
              replayNoticeRelay().pipe(
                Effect.flatMap((replayed) =>
                  replayed === undefined
                    ? Effect.fail(alreadyRelayed(to.name, []))
                    : Effect.succeed({ _tag: "replayed" as const, result: replayed }),
                ),
              ),
          ),
        );
        if (outcome._tag === "replayed") return outcome.result;
        const { posted } = outcome;
        if (fileIds.length > 0) yield* recordRelayFiles();
        if (!quietBurst)
          yield* queuePersonPush(
            {
              ...where,
              messageId,
              senderId: asker,
              ...(source.chatId === null ? {} : { sourceChatId: AvalonChatId.make(source.chatId) }),
              urgent: input.urgent !== undefined,
            },
            chat,
          ).pipe(access);
        return {
          to: to.name,
          sent: true as const,
          note: `${
            unseen ??
            `It waits on ${to.name} in their chat with you, quoted as ${who?.name ?? "the asker"}'s words. Tell them it is with ${to.name}; the answer comes back through you.`
          }${replacedLine(to.name, replaced)}${sentAs}`,
          ...named,
          ...sentFiles((posted.message.attachments ?? []).map((one) => one.name)),
        };
      }),
    );
    return yield* sent.pipe(Effect.onError(() => unplace));
  });

  const relay = Effect.fn("AvalonHandoff.relay")(function* (
    scope: McpInvocationScope,
    input: typeof RelayInput.Type,
    postTo: PostTo,
    observe?: (attempt: RelayAttempt) => Effect.Effect<void>,
  ) {
    const ctx = yield* lead(scope);
    const access = Effect.provideService(SqlClient.SqlClient, sql);
    if (yield* aborted(ctx).pipe(access)) return yield* refuse(SHARED_REFUSAL);
    const [source] = yield* sql<{ chatId: string | null }>`SELECT
        json_extract(json, '$.chatId') AS "chatId" FROM avalon_events WHERE org_id = ${ctx.orgId}
      AND agent_id = ${ctx.agentId} AND wakeup_id = ${ctx.wakeupId}
      AND event_id = ${input.sourceEventId} LIMIT 1`;
    if (source === undefined) return yield* missing();
    const to = yield* personNamedIn(ctx, input.to);
    return yield* relayTo(ctx, input, postTo, to, source).pipe(
      Effect.tapError((error) => (refusedOverFiles(error) ? Effect.void : report(false))),
      Effect.tap(() => report(true)),
    );

    function report(sent: boolean) {
      return (
        observe?.({
          orgId: ctx.orgId,
          wakeupId: AvalonWakeupId.make(ctx.wakeupId),
          ...to,
          sourceEventId: input.sourceEventId,
          sent,
        }) ?? Effect.void
      );
    }
  }, guarded("AvalonHandoff.relay"));

  const leads = Effect.fn("AvalonHandoff.leads")(function* (scope: McpInvocationScope) {
    const ctx = yield* lead(scope);
    const all = yield* colleagues(ctx);
    const self = all.find((entry) => entry.agentId === ctx.agentId);
    if (self === undefined) return yield* missing();
    if (
      (yield* effectiveAudience(ctx).pipe(Effect.provideService(SqlClient.SqlClient, sql))) ===
      "owner_only"
    )
      return {
        leads: all.map(({ agentId, name, domain, charter }) => ({
          name,
          domain,
          charter,
          you: agentId === ctx.agentId,
        })),
      };
    // Someone else may be reading the answer: names only, of the agents they may all message,
    // and from a group only those in it, as a hand-off there reaches only them.
    const people =
      (yield* turnPeople(ctx).pipe(Effect.provideService(SqlClient.SqlClient, sql)))?.people ?? [];
    const chats = [
      ...new Set(
        (yield* wakeEvents(ctx)).flatMap((event) =>
          event._tag === "chat.message" ||
          event._tag === "widget.action" ||
          event._tag === "chat.reaction"
            ? [event.chatId]
            : [],
        ),
      ),
    ];
    const present =
      chats.length === 0
        ? []
        : yield* sql<{ agentId: string }>`SELECT DISTINCT m.agent_id AS "agentId"
            FROM avalon_chat_members m JOIN avalon_chats c ON c.org_id = m.org_id
              AND c.chat_id = m.chat_id AND c.kind <> 'direct'
            WHERE m.org_id = ${ctx.orgId} AND m.chat_id IN ${sql.in(chats)}
              AND m.principal_kind = 'agent' AND m.left_at IS NULL
            ORDER BY m.agent_id`;
    const [group] =
      chats.length === 0
        ? []
        : yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${ctx.orgId}
            AND chat_id IN ${sql.in(chats)} AND kind <> 'direct' LIMIT 1`;
    const seen = new Set(present.map((row) => row.agentId));
    const named: Array<{ name: string; you: boolean }> = [];
    for (const entry of all) {
      let open = group === undefined || seen.has(entry.agentId);
      for (const personId of people)
        open &&= yield* Reach.reaches(
          ctx.orgId,
          Reach.person(AvalonPersonId.make(personId)),
          Reach.agent(entry.agentId),
        ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      if (open || entry.agentId === ctx.agentId)
        named.push({ name: entry.name, you: entry.agentId === ctx.agentId });
    }
    return { leads: named };
  }, guarded("AvalonHandoff.leads"));

  /** One other live lead of the owner's, by name or domain. */
  const targetOf = Effect.fnUntraced(function* (
    ctx: Lead,
    all: ReadonlyArray<Colleague>,
    to: string,
  ) {
    const others = all.filter((entry) => entry.agentId !== ctx.agentId);
    if (others.length === 0)
      return yield* refuse("There is no other agent to pass this to. Answer it yourself.");
    const wanted = typedName(to);
    const byName = others.filter((entry) => typedName(entry.name) === wanted);
    const matches =
      byName.length > 0 ? byName : others.filter((entry) => typedName(entry.domain) === wanted);
    const [target] = matches;
    if (matches.length !== 1 || target === undefined)
      return yield* new AvalonChatError({
        reason: matches.length === 0 ? "not_found" : "invalid_state",
        message: `${matches.length === 0 ? "No agent here answers to that name or domain" : "Several agents answer to that"}. The agents are: ${describeAgents(others)}. ${NOTHING} Call again with one of those names.`,
      });
    return target;
  });

  /**
   * From a check-in, a pulse fact another agent acts on: Avalon's own words for the fact, then the
   * lead's line, land in that agent's chat with the owner and wake it there. Once per fact a turn.
   */
  /**
   * What an outside read is called for each reader (`renderSource`): the person whose chat the
   * pass lands in, and this turn's own readers.
   */
  const readNames = Effect.fnUntraced(function* (
    ctx: Lead,
    read: string | undefined,
    readerId: AvalonPersonId,
  ) {
    if (read === undefined) return undefined;
    const access = Effect.provideService(SqlClient.SqlClient, sql);
    return {
      notice: renderSource(
        read,
        yield* ownerLevel(ctx.orgId, readerId).pipe(
          access,
          Effect.orElseSucceed(() => false),
        ),
      ),
      turn: renderSource(read, (yield* effectiveAudience(ctx).pipe(access)) === "owner_only"),
    };
  });

  const passFact = Effect.fnUntraced(function* (
    ctx: Lead,
    self: Colleague,
    all: ReadonlyArray<Colleague>,
    event: Extract<AvalonEvent, { _tag: "pulse" }>,
    input: typeof HandOffInput.Type,
  ) {
    const memberId = self.memberId;
    if (memberId === null) return yield* missing();
    if (input.fact === undefined)
      return yield* refuse(
        "From a check-in, pass a fact: its key from pulse_read in fact, and what the other agent should do in request.",
      );
    const now = yield* Clock.currentTimeMillis;
    const { facts } = yield* AvalonPulse.read({
      orgId: ctx.orgId,
      at: now,
      viewer: { _tag: "owner" },
      includeHandled: true,
      factKeys: new Set([input.fact]),
      limit: 1,
    }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const [fact] = facts;
    if (fact === undefined || fact.aside !== undefined)
      return yield* refuse(
        "That fact isn't open now: pulse_read lists the open ones. Nothing was passed on.",
      );
    if (fact.stage === "heads_up")
      return yield* refuse(
        `${fact.subject.key} is a renewal before its draft day: mention it, don't hand it over yet (${fact.consequence}). Nothing was passed on.`,
      );
    const target = yield* targetOf(ctx, all, input.to);
    const key = `handoff:fact:${ctx.wakeupId}:${fact.key}`;
    const id = shortHash(key, 32);
    const messageId = AvalonMessageId.make(`${STORED_ID.handoff}${id}`);
    const claimed = yield* sql`INSERT INTO avalon_handoffs
        (org_id, message_id, from_agent_id, to_agent_id, event_id, created_at, to_chat_id, wants_answer)
      VALUES (${ctx.orgId}, ${messageId}, ${ctx.agentId}, ${target.agentId}, ${`handoff-${id}`},
        ${now}, ${target.ownerChatId}, ${input.wantsAnswer ? 1 : 0})
      ON CONFLICT (org_id, message_id) DO NOTHING RETURNING to_agent_id`;
    if (claimed.length === 0) return { to: target.name, passed: true as const };
    const about =
      fact.subject.key === fact.subject.title
        ? fact.subject.title
        : `${recordName(fact.subject.key, fact.subject.number)} ${fact.subject.title}`;
    const body = passedFactBody({
      request: input.request,
      from: event.checkIn?.title,
      about,
      consequence: fact.consequence,
      key: fact.key,
    });
    const read = yield* outsideStamp(ctx).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    const named = yield* readNames(ctx, read, target.ownerPersonId);
    const { message } = yield* chat.notice({
      orgId: ctx.orgId,
      chatId: target.ownerChatId,
      audience: "owner",
      messageId,
      body,
      relay: {
        kind: "sent_by",
        agentId: ctx.agentId,
        ...(named === undefined ? {} : { afterReading: named.notice }),
      },
      composedIn: { agentId: ctx.agentId, wakeupId: ctx.wakeupId },
      silent: true,
    });
    yield* queue.enqueue({
      _tag: "chat.message",
      orgId: ctx.orgId,
      eventId: AvalonEventId.make(`handoff-${id}`),
      agentId: target.agentId,
      receivedAt: DateTime.makeUnsafe(message.createdAt),
      dedupeKey: key,
      provenance: {
        _tag: "agent",
        agentId: ctx.agentId,
        memberId,
        ownerPersonId: self.ownerPersonId,
        threadId: ctx.threadId,
      },
      chatId: target.ownerChatId,
      messageId: message.messageId,
      origin: { agentId: ctx.agentId, chatId: self.ownerChatId },
    });
    // A check-in that showed outside text passes it on marked, like any hand-off.
    yield* stampEvent(ctx.orgId, `handoff-${id}`, read).pipe(
      Effect.andThen(carryPrivacy(ctx, `handoff-${id}`)),
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    return {
      to: target.name,
      passed: true as const,
      ...(named === undefined
        ? {}
        : {
            note: `Passed to ${target.name} as a request, with its source: a task ${target.name} makes from it is saved, money waits to be kept.`,
            source: named.turn,
          }),
    };
  });

  /** `chatId` as an owner-level person's own direct chat with this lead, else undefined. */
  const homeOf = Effect.fnUntraced(function* (ctx: Lead, self: Colleague, chatId: AvalonChatId) {
    if (chatId === self.ownerChatId) return { chatId, personId: self.ownerPersonId };
    const [direct] = yield* sql<{ personId: AvalonPersonId }>`SELECT m.person_id AS "personId"
      FROM avalon_chats c JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
        AND m.principal_kind = 'person' AND m.left_at IS NULL AND m.person_id IS NOT NULL
      WHERE c.org_id = ${ctx.orgId} AND c.chat_id = ${chatId} AND c.kind = 'direct'
        AND c.archived_at IS NULL AND c.direct_key = m.person_id || ':' || ${ctx.agentId}
      ORDER BY m.person_id LIMIT 1`;
    if (direct === undefined) return undefined;
    const level = yield* ownerLevel(ctx.orgId, direct.personId).pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
    );
    return level ? { chatId, personId: direct.personId } : undefined;
  });

  const handOff = Effect.fn("AvalonHandoff.handOff")(function* (
    scope: McpInvocationScope,
    input: typeof HandOffInput.Type,
  ) {
    const ctx = yield* lead(scope);
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const access = Effect.provideService(SqlClient.SqlClient, sql);
        if (yield* aborted(ctx).pipe(access)) return yield* refuse(SHARED_REFUSAL);
        // Others read this turn: only a teammate's own direct-chat request goes on at their access;
        // agents never hand off inside a group.
        if (
          (yield* effectiveAudience(ctx).pipe(Effect.provideService(SqlClient.SqlClient, sql))) !==
          "owner_only"
        ) {
          const ask = yield* directAsk(ctx, input.sourceEventId);
          if (ask !== undefined) return yield* passOn(ctx, ask, input);
          const group = yield* groupAsk(ctx, input.sourceEventId);
          return yield* refuse(
            group !== undefined
              ? GROUP_HANDOFF_REFUSAL
              : "Only a person's own message in their direct chat with you can be passed on. Answer what everyone here may see.",
          );
        }
        const all = yield* colleagues(ctx);
        const self = all.find((entry) => entry.agentId === ctx.agentId);
        if (self === undefined || self.memberId === null) return yield* missing();
        const [stored] = yield* sql<{ json: string }>`SELECT json FROM avalon_events
          WHERE org_id = ${ctx.orgId} AND agent_id = ${ctx.agentId} AND wakeup_id = ${ctx.wakeupId}
            AND event_id = ${input.sourceEventId} ORDER BY event_id`;
        if (stored === undefined) return yield* missing();
        const event = yield* decodeEvent(stored.json);
        if (event._tag === "pulse") return yield* passFact(ctx, self, all, event, input);
        // The owner's or a co-owner's own chat with this lead; agents do not summon other agents
        // inside a group, even an owner-only group.
        const home =
          event._tag === "chat.message"
            ? yield* homeOf(ctx, self, event.chatId)
            : { chatId: self.ownerChatId, personId: self.ownerPersonId };
        if (home === undefined) return yield* refuse(GROUP_HANDOFF_REFUSAL);
        // One hop: what was passed on is answered where it landed, so two leads can't trade it.
        if (event._tag === "chat.message" && event.origin !== undefined)
          return yield* refuse(ONE_HOP);
        // Only the owner's own words in this lead's own chat with them: the owner could have
        // written to the other lead directly, so passing it on reaches nothing new.
        const [asked] =
          event._tag !== "chat.message"
            ? []
            : yield* sql<{ body: string }>`SELECT m.body FROM avalon_messages m
                WHERE m.org_id = ${ctx.orgId} AND m.message_id = ${event.messageId}
                  AND m.chat_id = ${event.chatId} AND m.chat_id = ${home.chatId}
                  AND ${typedBy(sql, "m", home.personId, home.chatId)}
                  AND m.kind = 'text' AND m.status = 'posted'
                ORDER BY m.message_id`;
        if (asked === undefined || event._tag !== "chat.message")
          return yield* refuse(
            "A request can be passed on only when the owner wrote it to you in your own chat with them. Say in one line which agent owns it instead.",
          );
        // What the lead adds was written with all of this wake-up in view, so it carries only
        // when the owner alone set it off.
        if (!(yield* wakeEvents(ctx)).every((entry) => fromOwnerAlone(entry, home)))
          return yield* refuse(
            "Something from outside your own chat with the owner came in with this, so it can't be passed on now. Say in one line which agent owns it instead.",
          );
        const target = yield* targetOf(ctx, all, input.to);
        /** Where this owner message already went: there again is the same hand-off, else refused. */
        const already = Effect.fnUntraced(function* () {
          const [record] = yield* sql<{
            toAgentId: AvalonAgentId;
          }>`SELECT to_agent_id AS "toAgentId"
            FROM avalon_handoffs WHERE org_id = ${ctx.orgId} AND message_id = ${event.messageId}
            ORDER BY message_id`;
          if (record === undefined) return undefined;
          if (record.toAgentId === target.agentId)
            return { to: target.name, passed: true as const };
          const went = all.find((entry) => entry.agentId === record.toAgentId)?.name;
          return yield* refuse(
            `This was already passed on${went === undefined ? "" : ` to ${went}`}, and a request goes to one agent only. Tell the owner where it went instead.`,
          );
        });
        const before = yield* already();
        if (before !== undefined) return before;
        // A co-owner's request lands in their own chat with the other lead, as the owner's in hers.
        const toChatId =
          home.chatId === self.ownerChatId
            ? target.ownerChatId
            : (yield* chat.createDirect(
                { _tag: "person", orgId: ctx.orgId, personId: home.personId },
                { orgId: ctx.orgId, agentId: target.agentId },
              )).chatId;
        const dedupeKey = `handoff:${event.messageId}`;
        const id = shortHash(dedupeKey, 32);
        // The lead's own words, then the owner's whole, quoted, so neither passes for the other.
        const note = input.request.replace(/\s+/g, " ");
        const quoted = `The owner wrote: "${asked.body}"`;
        const adds = typedName(note) === typedName(asked.body) ? [] : [note];
        const body = [...adds, quoted].join("\n");
        // The other lead is shown no more than this of a message; Avalon won't pass on part of one.
        if (body.length > messageBodyLimit)
          return yield* refuse(
            quoted.length > messageBodyLimit
              ? "The owner's message is too long for another agent to be shown whole, and Avalon Flow won't pass on part of it. Say in one line which agent owns it, so the owner can send it there."
              : "With what you add, this is too long for another agent to be shown whole. Add less and call again.",
          );
        // One hand-off per owner message, whatever words, lead name or wake-up a retry uses. The
        // row is claimed before anything is posted, so a second destination never gets it.
        const claimed = yield* sql<{ toAgentId: AvalonAgentId }>`INSERT INTO avalon_handoffs
            (org_id, message_id, from_agent_id, to_agent_id, event_id, created_at, to_chat_id, wants_answer)
          VALUES (${ctx.orgId}, ${event.messageId}, ${ctx.agentId}, ${target.agentId},
            ${`handoff-${id}`}, ${yield* Clock.currentTimeMillis}, ${toChatId},
            ${input.wantsAnswer ? 1 : 0})
          ON CONFLICT (org_id, message_id) DO NOTHING RETURNING to_agent_id AS "toAgentId"`;
        if (claimed.length === 0) return (yield* already()) ?? (yield* unavailable());
        const read = yield* outsideStamp(ctx).pipe(Effect.provideService(SqlClient.SqlClient, sql));
        const named = yield* readNames(ctx, read, home.personId);
        const { message } = yield* chat.notice({
          orgId: ctx.orgId,
          chatId: toChatId,
          audience: "owner",
          messageId: AvalonMessageId.make(`${STORED_ID.handoff}${id}`),
          body,
          relay: {
            kind: "sent_by",
            agentId: ctx.agentId,
            ...(named === undefined ? {} : { afterReading: named.notice }),
          },
          composedIn: { agentId: ctx.agentId, wakeupId: ctx.wakeupId },
          silent: true,
        });
        yield* queue.enqueue({
          _tag: "chat.message",
          orgId: ctx.orgId,
          eventId: AvalonEventId.make(`handoff-${id}`),
          agentId: target.agentId,
          receivedAt: DateTime.makeUnsafe(message.createdAt),
          dedupeKey,
          // The passing lead said it, so what the other lead remembers of it is agent-trust.
          provenance: {
            _tag: "agent",
            agentId: ctx.agentId,
            memberId: self.memberId,
            ownerPersonId: self.ownerPersonId,
            threadId: ctx.threadId,
          },
          chatId: toChatId,
          messageId: message.messageId,
          origin: { agentId: ctx.agentId, chatId: home.chatId },
        });
        // Passed on after an outside read: the other lead's turn starts outside-read too.
        yield* stampEvent(ctx.orgId, `handoff-${id}`, read).pipe(
          Effect.andThen(carryPrivacy(ctx, `handoff-${id}`)),
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        return {
          to: target.name,
          passed: true as const,
          ...(named === undefined
            ? {}
            : {
                note: `Passed to ${target.name} as a request, with its source: a task ${target.name} makes from it is saved, money waits to be kept.`,
                source: named.turn,
              }),
        };
      }),
    );
  }, guarded("AvalonHandoff.handOff"));

  /** A copied answer's last line when its turn left a card open in its own chat: where it is. */
  const cardElsewhere = Effect.fn("AvalonHandoff.cardElsewhere")(function* (
    input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: string;
    },
    handoff: {
      readonly toChatId: AvalonChatId;
      readonly noticeSeq: number;
      readonly leadName: string | null;
    },
  ) {
    const cards = yield* sql<{ type: string; state: string; updatedAt: string }>`SELECT w.type,
        w.state_json AS state, w.updated_at AS "updatedAt"
      FROM avalon_widgets w JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
        AND m.posting_wakeup_id = ${input.wakeupId}
      WHERE w.org_id = ${input.orgId} AND w.chat_id = ${handoff.toChatId}
        AND w.type IN ('choice', 'approval') AND w.closed_at IS NULL
        AND m.author_agent_id = ${input.agentId} AND m.seq > ${handoff.noticeSeq}
      ORDER BY m.seq`;
    const now = yield* Clock.currentTimeMillis;
    const open = cards.some(
      (card) =>
        card.type !== "choice" ||
        !choiceExpired({ updatedAt: card.updatedAt, state: JSON.parse(card.state) }, now),
    );
    return !open || handoff.leadName === null
      ? ""
      : `\n\nAnswer on the card in your chat with ${handoff.leadName}.`;
  });

  const reportBack = Effect.fn("AvalonHandoff.reportBack")(
    function* (input: {
      readonly failedEventIds?: ReadonlyArray<AvalonEventId>;
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: string;
    }) {
      const failed = input.failedEventIds ?? [];
      const exhausted =
        failed.length === 0 ? sql`0` : sql`e.event_id IN ${sql.in(failed)} AND e.state = 'failed'`;
      const owed = yield* sql<{
        failed: number;
        completed: number;
        leadName: string | null;
        messageId: string;
        fromAgentId: AvalonAgentId;
        toChatId: AvalonChatId;
        noticeSeq: number;
        wantsAnswer: number | null;
        askedChatId: AvalonChatId | null;
      }>`SELECT e.state = 'failed' AS failed,
          e.state = 'done' AND EXISTS (SELECT 1 FROM avalon_wakeups w
            WHERE w.org_id = e.org_id AND w.wakeup_id = e.wakeup_id AND w.status = 'completed'
              AND w.ending IS NOT 'skipped') AS completed,
          (SELECT name FROM avalon_leads WHERE org_id = h.org_id AND agent_id = h.to_agent_id) AS "leadName",
          h.message_id AS "messageId", h.from_agent_id AS "fromAgentId",
          h.to_chat_id AS "toChatId", h.wants_answer AS "wantsAnswer",
          (SELECT c.chat_id FROM avalon_chats c JOIN avalon_chat_members m ON m.org_id = c.org_id
              AND m.chat_id = c.chat_id AND m.agent_id = h.from_agent_id AND m.left_at IS NULL
            WHERE c.org_id = h.org_id AND c.archived_at IS NULL
              AND c.chat_id = json_extract(e.json, '$.origin.chatId')) AS "askedChatId",
          COALESCE((SELECT n.seq FROM avalon_messages n WHERE n.org_id = h.org_id
            AND n.message_id = json_extract(e.json, '$.messageId')), 0) AS "noticeSeq"
        FROM avalon_handoffs h JOIN avalon_events e ON e.org_id = h.org_id AND e.event_id = h.event_id
        WHERE h.org_id = ${input.orgId} AND h.to_agent_id = ${input.agentId}
          AND (e.wakeup_id = ${input.wakeupId} OR (${exhausted})) AND h.reply_message_id IS NULL
          AND h.to_chat_id IS NOT NULL
        ORDER BY h.created_at`;
      for (const handoff of owed) {
        const answers = yield* sql<{
          messageId: AvalonMessageId;
          body: string;
        }>`SELECT a.message_id AS "messageId", a.body FROM avalon_messages a
          WHERE a.org_id = ${input.orgId} AND a.chat_id = ${handoff.toChatId}
            AND a.posting_wakeup_id = ${input.wakeupId}
            AND a.author_kind = 'agent' AND a.author_agent_id = ${input.agentId}
            AND a.status = 'posted' AND a.kind = 'text' AND a.seq > ${handoff.noticeSeq}
            AND ${answerMessage(sql, input.wakeupId)}
          ORDER BY a.seq`;
        const reply = answers.at(-1);
        const body = answers
          .map((row) => row.body)
          .filter((text) => text.trim())
          .join("\n\n");
        const where = reply === undefined ? "" : yield* cardElsewhere(input, handoff);
        if (reply === undefined || (!body && !where)) {
          if (
            (handoff.failed || handoff.completed) &&
            handoff.wantsAnswer !== 0 &&
            handoff.askedChatId !== null
          ) {
            const id = AvalonMessageId.make(
              `${STORED_ID.handoffFailed}${shortHash(handoff.messageId, 32)}`,
            );
            yield* sql.withTransaction(
              Effect.gen(function* () {
                const claimed = yield* sql`UPDATE avalon_handoffs SET reply_message_id = ${id}
                WHERE org_id = ${input.orgId} AND message_id = ${handoff.messageId}
                  AND reply_message_id IS NULL RETURNING message_id`;
                if (claimed.length === 0) return;
                yield* chat.notice({
                  orgId: input.orgId,
                  chatId: handoff.askedChatId!,
                  audience: "owner",
                  messageId: id,
                  body: handoff.failed
                    ? "The agent couldn’t finish this request. Please try again."
                    : "No answer came back from the agent.",
                });
              }),
            );
          }
          continue;
        }
        const message = yield* repo.getMessage({ orgId: input.orgId, messageId: reply.messageId });
        if (Option.isNone(message) || message.value.author._tag !== "agent") continue;
        const author = message.value.author;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const claimed =
              yield* sql`UPDATE avalon_handoffs SET reply_message_id = ${reply.messageId}
              WHERE org_id = ${input.orgId} AND message_id = ${handoff.messageId}
                AND reply_message_id IS NULL RETURNING message_id`;
            if (claimed.length === 0 || handoff.wantsAnswer === 0) return;
            const [asker] = yield* sql<{
              ownerChatId: AvalonChatId;
              ownerPersonId: AvalonPersonId;
            }>`SELECT l.owner_chat_id AS "ownerChatId", a.owner_person_id AS "ownerPersonId"
              FROM avalon_leads l JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
                AND a.retired_at IS NULL
              WHERE l.org_id = ${input.orgId} AND l.agent_id = ${handoff.fromAgentId}`;
            if (asker === undefined) return;
            // Back where it was asked: the owner's or a co-owner's own chat with the asking lead.
            const backChat = handoff.askedChatId ?? asker.ownerChatId;
            // Keyed by the answer, not the hand-off: one reply to several hand-offs is one relay.
            const key = `handoff-back:${reply.messageId}:${backChat}`;
            const id = shortHash(key, 32);
            // An answer written after its turn read outside text goes back marked, like a hand-off.
            const read = yield* outsideStamp(input).pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
            );
            const afterReading =
              read === undefined
                ? {}
                : {
                    afterReading: renderSource(
                      read,
                      yield* ownerLevel(input.orgId, asker.ownerPersonId).pipe(
                        Effect.provideService(SqlClient.SqlClient, sql),
                        Effect.orElseSucceed(() => false),
                      ),
                    ),
                  };
            const { message: back } = yield* chat.notice({
              orgId: input.orgId,
              chatId: backChat,
              audience: "owner",
              messageId: AvalonMessageId.make(`${STORED_ID.handoffBack}${id}`),
              body:
                cutText(body, messageBodyLimit - where.length, {
                  mark: `… See the full answer in your chat with ${handoff.leadName ?? "the other agent"}.`,
                }) + where,
              relay: { kind: "reply_from", agentId: input.agentId, ...afterReading },
              composedIn: { agentId: input.agentId, wakeupId: input.wakeupId },
              silent: true,
            });
            // The asking lead's turn that handed the message on: this answer is its result.
            const asked = yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT DISTINCT
                wakeup_id AS "wakeupId" FROM avalon_events
              WHERE org_id = ${input.orgId} AND agent_id = ${handoff.fromAgentId}
                AND wakeup_id IS NOT NULL AND tag = 'chat.message'
                AND json_extract(json, '$.messageId') = ${handoff.messageId}
              ORDER BY wakeup_id`;
            yield* queue
              .enqueue({
                _tag: "chat.message",
                orgId: input.orgId,
                eventId: AvalonEventId.make(`handoff-back-${id}`),
                agentId: handoff.fromAgentId,
                receivedAt: DateTime.makeUnsafe(back.createdAt),
                dedupeKey: key,
                provenance: author,
                chatId: backChat,
                messageId: back.messageId,
                origin: { agentId: handoff.fromAgentId, chatId: backChat },
                ...(asked.length === 0 ? {} : { askedIn: asked.map((row) => row.wakeupId) }),
              })
              .pipe(
                Effect.tap(() =>
                  stampEvent(input.orgId, `handoff-back-${id}`, read).pipe(
                    Effect.andThen(carryPrivacy(input, `handoff-back-${id}`)),
                    Effect.provideService(SqlClient.SqlClient, sql),
                  ),
                ),
                Effect.catchTags({
                  AvalonEventQueueConflict: () => Effect.void,
                  AvalonEventQueueRetiredAgent: () => Effect.void,
                  AvalonEventQueueUnknownAgent: () => Effect.void,
                }),
              );
          }),
        );
      }
    },
    Effect.catchCause((cause) => Effect.logError("Avalon hand-off report-back failed", { cause })),
  );

  const workDone = Effect.fn("AvalonHandoff.workDone")(
    function* (input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
      readonly wakeupId: string;
      readonly owed: ReadonlyArray<{ readonly eventId: string; readonly personId: AvalonPersonId }>;
    }) {
      const prefix = relayPrefix(input.wakeupId);
      for (const { eventId, personId } of input.owed) {
        const [direct] = yield* sql<{
          chatId: AvalonChatId;
          name: string;
        }>`SELECT c.chat_id AS "chatId",
            l.name FROM avalon_chats c JOIN avalon_leads l ON l.org_id = c.org_id
              AND l.agent_id = ${input.agentId}
          WHERE c.org_id = ${input.orgId} AND c.kind = 'direct' AND c.archived_at IS NULL
            AND c.direct_key = ${`${personId}:${input.agentId}`}`;
        if (direct === undefined) continue;
        const sent = yield* sql`SELECT 1 FROM avalon_messages WHERE org_id = ${input.orgId}
            AND chat_id = ${direct.chatId} AND (substr(message_id, 1, ${prefix.length}) = ${prefix}
              OR substr(client_message_id, 1, ${prefix.length + 5}) = ${`send:${prefix}`})
          UNION ALL SELECT 1 FROM avalon_held_posts WHERE org_id = ${input.orgId}
            AND chat_id = ${direct.chatId} AND substr(kind, 1, ${prefix.length}) = ${prefix}
          LIMIT 1`;
        if (sent.length > 0) continue;
        if (
          !(yield* Reach.reaches(
            input.orgId,
            Reach.person(personId),
            Reach.agent(input.agentId),
          ).pipe(Effect.provideService(SqlClient.SqlClient, sql)))
        )
          continue;
        const id = shortHash(`${eventId}:${personId}`, 32);
        yield* chat.notice({
          orgId: input.orgId,
          chatId: direct.chatId,
          audience: "chat",
          messageId: AvalonMessageId.make(`${STORED_ID.workDone}${id}`),
          body: `The work ${direct.name} started for your request is finished; the owner's side has the result.`,
        });
      }
    },
    Effect.catchCause((cause) => Effect.logError("Avalon finished-work line failed", { cause })),
  );

  return AvalonHandoff.of({ leads, handOff, takePrivate, relay, reportBack, workDone });
});

export const layer = Layer.effect(AvalonHandoff, make);
