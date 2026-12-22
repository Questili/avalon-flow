import type { AvalonBlockRuleId } from "@t3tools/contracts";
import * as AvalonBlocks from "../blocks/AvalonBlocks.ts";
import { choiceCardState } from "../widgets/choiceCard.ts";
import {
  AvalonChatError,
  formatAvalonMoney,
  type AvalonChartUnit,
  type AvalonAgentIntent,
  type AvalonAttachment,
  AvalonChatId,
  type AvalonMessage,
  type AvalonMessageRelay,
  AvalonMessageId,
  type AvalonMessagesSendInput,
  type AvalonReaction,
  type AvalonReactionEmoji,
  type AvalonWidget,
  AvalonWidgetId,
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import type { AgentIdentity } from "../chat/AvalonIdentity.ts";
import {
  AUDIENCE_MOVED,
  PRIVATE_DESTINATION,
  PRIVATE_UNOPENED,
  SHARED_ELSEWHERE,
  TASK_CHAT_OUTSIDER,
  SHARED_OTHER_CHAT,
  OTHERS_CHAT,
  behindAllIn,
  ownerAlone,
  SHARED_REFUSAL,
  aborted,
  askedIn,
  destination,
  effectiveAudience,
  turnAsker,
  turnChat,
  turnPeople,
} from "./Audience.ts";
import * as AvalonLevels from "./AvalonLevels.ts";
import { directKey } from "./LeadAccess.ts";
import { chatMessagesShown, OUTSIDE_ASK, outsideStamp } from "./OutsideContent.ts";
import { readablePrivately } from "../connections/privateCarry.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { mailboxPerson } from "../connections/turnMailbox.ts";
import { holds } from "../people/handoverRows.ts";
import { queuePersonPush } from "../push/personPost.ts";
import { urgentNow } from "../triggers/quietHold.ts";
import { unreadableBy } from "../work/teamView.ts";

/** A message as read, with where its words came from when a turn wrote it after an outside read. */
export type ReadMessage = AvalonMessage & { readonly afterReading?: string | undefined };
type PostInput = AvalonMessagesSendInput & {
  readonly intent: AvalonAgentIntent;
  readonly placeReplyFigures?: true | "named";
  readonly reply?: true;
  readonly silent?: true;
  /** Copies of Files items the caller checked everyone it reaches may open (`chatFiles.ts`). */
  readonly preStoredAttachments?: ReadonlyArray<AvalonAttachment>;
};
/** One answer for any words a colleague may not read: never which, nor whether it exists. */
const UNREADABLE_FOR_THEM = {
  reason: "not_allowed" as const,
  message:
    "Nothing was sent: those words carry something they may not read. Send it with plain words only.",
};
type PostToInput = PostInput & {
  /** Why it should alert through quiet hours: logged, and its push rings now. */
  readonly urgent?: string | undefined;
  readonly heldWords?: "relay_delivery" | "recipient_not_signed_in" | undefined;
  /** Another person's words the agent passes on (`avalon_relay`), drawn as sent by them. */
  readonly relay?: AvalonMessageRelay | undefined;
  /**
   * The people behind a shared turn, which may write there too: the person's own chat, its route
   * checked by the caller, in words that person may read, judged only by what these people see.
   */
  readonly sharedBy?: ReadonlyArray<AvalonPersonId> | undefined;
};
/**
 * A message for a person that waits, stored, for their quiet hours to end or their working
 * hours to start (`why`), and is delivered by `deliverHeld`.
 */
export type HeldPost = {
  readonly _tag: "held";
  readonly at: number;
  readonly zone: string;
  readonly why: "quiet" | "off" | "away";
};
export const isHeld = (posted: AvalonMessage | HeldPost): posted is HeldPost =>
  "_tag" in posted && posted._tag === "held";
type WidgetInput = Parameters<AvalonChatService["Service"]["upsertWidget"]>[1];
type AskInput = Parameters<AvalonChatService["Service"]["ask"]>[1];
type AskToInput = AskInput & {
  readonly urgent?: true;
  readonly requestedBy?: { readonly personId: AvalonPersonId; readonly chatId: AvalonChatId };
  readonly revise?: Pick<
    Parameters<AvalonChatService["Service"]["reviseChoice"]>[0],
    "widgetId" | "expectedRevision"
  >;
};
type ChartInput = Parameters<AvalonChatService["Service"]["chart"]>[1];
type VisualInput = Parameters<AvalonChatService["Service"]["visual"]>[1];
type UiInput = Parameters<AvalonChatService["Service"]["stageUi"]>[1] & {
  /** Every word and number the figure shows as written (`compileUi`). */
  readonly literals: ReadonlyArray<string>;
};
type ReadInput = Parameters<AvalonChatService["Service"]["read"]>[1];

/**
 * A lead's posts, cards, questions and reactions behind its permission in the chat: below L1 it
 * is refused, except in its own direct chat with its owner, where it always talks.
 */
/** The gate's refusal of a write below its level, outside the lead's own chat with its owner. */
export const CANT_POST = "You can't post in this chat. Nothing was sent.";

export class AvalonLevelGate extends Context.Service<
  AvalonLevelGate,
  {
    /** `bind` runs in the post's own transaction: what the message settles commits with it. */
    readonly post: (
      agent: AgentIdentity,
      input: PostInput,
      bind?: (message: AvalonMessage) => Effect.Effect<void, SqlError.SqlError>,
      /** Writes the chat into being first, in the check's transaction: a refusal undoes it. */
      open?: Effect.Effect<void, AvalonChatError>,
    ) => Effect.Effect<AvalonMessage, AvalonChatError>;
    readonly postReply: (
      agent: AgentIdentity,
      chatId: AvalonChatId,
      parts: ReadonlyArray<Omit<PostInput, "chatId">>,
      bind: (messages: ReadonlyArray<AvalonMessage>) => Effect.Effect<void, SqlError.SqlError>,
    ) => Effect.Effect<ReadonlyArray<AvalonMessage>, AvalonChatError>;
    /**
     * A message written for one teammate, in their own direct chat with the lead. An owner-level
     * turn may send it, though they are not the owner, when its text holds nothing they can't
     * see (`unreadableBy`): a nudge, a relayed answer, a question about their work. Posts
     * immediately; quiet hours only mute alerts.
     */
    readonly postTo: (
      agent: AgentIdentity,
      personId: AvalonPersonId,
      input: PostToInput,
      bind?: (message: AvalonMessage) => Effect.Effect<void, SqlError.SqlError>,
    ) => Effect.Effect<
      (AvalonMessage & { readonly replaced?: number }) | HeldPost,
      AvalonChatError
    >;
    /** Adds to an existing message under the same gate as a post. */
    readonly extend: (
      agent: AgentIdentity,
      input: Parameters<AvalonChatService["Service"]["extendReply"]>[1],
      bind?: (message: AvalonMessage) => Effect.Effect<void, SqlError.SqlError>,
    ) => Effect.Effect<AvalonMessage, AvalonChatError>;
    readonly upsertWidget: (
      agent: AgentIdentity,
      input: WidgetInput,
    ) => Effect.Effect<AvalonWidget, AvalonChatError>;
    /**
     * `avalon_ask`'s choice card, gated like a post: it is the lead's reply too. `bind` runs in the
     * card's own transaction, so no tap reaches the card before what it answers knows it.
     */
    readonly ask: (
      agent: AgentIdentity,
      input: AskInput,
      bind?: (widget: AvalonWidget) => Effect.Effect<void, SqlError.SqlError>,
    ) => Effect.Effect<AvalonWidget, AvalonChatError>;
    /**
     * A question card for one person in their own direct chat with the lead (`askPerson.ts`),
     * under every check `ask` makes, posted even in their quiet hours (its push is the chat's own).
     * A shared turn may post there too, its route checked by the caller; a turn that read outside
     * text, into no chat but its own (`OUTSIDE_ASK`).
     */
    readonly askTo: (
      agent: AgentIdentity,
      personId: AvalonPersonId,
      input: AskToInput,
      bind: (widget: AvalonWidget | null) => Effect.Effect<void, SqlError.SqlError>,
    ) => Effect.Effect<AvalonWidget, AvalonChatError>;
    /**
     * `askTo` for a person's own press on a card in their chat with the lead (`draftCards`): no
     * turn of the lead's is running or borrowed, so the caller has checked the press itself.
     * The destination's level, their own direct chat and their quiet hours are checked as for
     * `askTo`.
     */
    readonly askToOnPress: (
      agent: AgentIdentity,
      personId: AvalonPersonId,
      input: AskInput,
      bind: (widget: AvalonWidget | null) => Effect.Effect<void, SqlError.SqlError>,
    ) => Effect.Effect<AvalonWidget, AvalonChatError>;
    /** A doc card, gated like a post. */
    /** Closes the agent's own unanswered choice cards that a newer card replaced. */
    readonly closeReplaced: (
      agent: Turn,
      widgetIds: ReadonlyArray<string>,
      /** The newer card that replaces them. */
      by?: AvalonWidgetId,
    ) => Effect.Effect<void, AvalonChatError>;
    readonly showCard: (
      agent: AgentIdentity,
      input: Parameters<AvalonChatService["Service"]["showCard"]>[1],
    ) => Effect.Effect<AvalonWidget, AvalonChatError>;
    /** `avalon_chart`'s chart card, gated like a post: it says what the reply could have in text. */
    readonly chart: (
      agent: AgentIdentity,
      input: ChartInput,
    ) => Effect.Effect<AvalonWidget | { readonly figure: string }, AvalonChatError>;
    /** `avalon_visual`'s card, gated like a post. */
    readonly visual: (
      agent: AgentIdentity,
      input: VisualInput,
    ) => Effect.Effect<AvalonWidget | { readonly figure: string }, AvalonChatError>;
    /**
     * `avalon_ui`'s figure, gated like a post: what it shows as written is checked against everyone
     * behind the turn. Its Space rows are read later for each viewer with their own rights.
     */
    readonly ui: (
      agent: AgentIdentity,
      input: UiInput,
    ) => Effect.Effect<{ readonly figure: string }, AvalonChatError>;
    /** `avalon_picture`'s image, gated like a post; `seen` is what it shows, checked like a visual's. */
    readonly picture: (
      agent: AgentIdentity,
      input: Parameters<AvalonChatService["Service"]["picture"]>[1] & { readonly seen: string },
    ) => Effect.Effect<
      Effect.Success<ReturnType<AvalonChatService["Service"]["picture"]>>,
      AvalonChatError
    >;
    /** Before `avalon_picture` makes anything: where it goes takes it, gated like a post. */
    readonly pictureRoom: (
      agent: AgentIdentity,
      input: Parameters<AvalonChatService["Service"]["pictureRoom"]>[1] & { readonly seen: string },
    ) => Effect.Effect<number, AvalonChatError>;
    readonly settleFigures: (
      ...args: Parameters<AvalonChatService["Service"]["settleFigures"]>
    ) => Effect.Effect<void, AvalonChatError>;
    readonly setChoiceOutcome: (
      agent: AgentIdentity,
      input: Parameters<AvalonChatService["Service"]["setChoiceOutcome"]>[1],
      bind: () => Effect.Effect<void, SqlError.SqlError>,
    ) => Effect.Effect<boolean, AvalonChatError>;
    /** `avalon_react`: the lead's reaction, gated like a post since it can stand for its reply. */
    readonly react: (
      agent: AgentIdentity,
      input: {
        readonly chatId: AvalonChatId;
        readonly messageId: AvalonMessageId;
        readonly emoji: AvalonReactionEmoji;
      },
    ) => Effect.Effect<AvalonReaction, AvalonChatError>;
    /**
     * `message_withdraw` and `message_replace`: a change to the lead's own message in `chatId`,
     * gated as a post there would be, run in the gate's transaction.
     */
    readonly amend: <A>(
      agent: AgentIdentity,
      chatId: AvalonChatId,
      change: Effect.Effect<A, AvalonChatError>,
    ) => Effect.Effect<A, AvalonChatError>;
    /** `avalon_chat_read`: a turn someone besides the owner reads reads only the chat it was asked in. */
    readonly read: (
      agent: AgentIdentity,
      input: ReadInput,
    ) => Effect.Effect<ReadonlyArray<ReadMessage>, AvalonChatError>;
  }
>()("t3/avalon/lead/LevelGate/AvalonLevelGate") {}

const isChatError = Schema.is(AvalonChatError);
type Turn = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: string;
};
/** An owner-only turn tried to write where someone else reads; nothing is written there. */
class PrivateDestination extends Schema.TaggedError<PrivateDestination>()("PrivateDestination", {
  orgId: AvalonOrgId,
  agentId: AvalonAgentId,
  wakeupId: Schema.String,
}) {}
const isPrivateDestination = Schema.is(PrivateDestination);
const isLevelRefused = Schema.is(AvalonLevels.AvalonLevelRefused);

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* AvalonChatService;

  // The lead's own direct chat with its owner, read from stored rows only.
  const isOwnerChat = Effect.fn("AvalonLevelGate.isOwnerChat")(
    function* (agent: AgentIdentity, chatId: AvalonChatId) {
      const rows = yield* sql<{ chatId: string }>`
        SELECT c.chat_id AS "chatId" FROM avalon_leads l
        JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
        JOIN avalon_chats c ON c.org_id = l.org_id AND c.chat_id = l.owner_chat_id
        WHERE l.org_id = ${agent.orgId} AND l.agent_id = ${agent.agentId}
          AND a.role = 'lead' AND a.retired_at IS NULL
          AND c.kind = 'direct' AND c.chat_id = ${chatId}
        ORDER BY l.agent_id`;
      return rows.length > 0;
    },
    Effect.mapError(toPersistenceSqlError("AvalonLevelGate.isOwnerChat")),
  );

  // The running wake-up of the calling lead thread; the reply bridge names its own.
  /**
   * A page in a turn others read carries only figures every one of them may see, as a message
   * to each would; the page's text and data are read as its words.
   */
  const everyoneSees = Effect.fn("AvalonLevelGate.everyoneSees")(
    function* (agent: AgentIdentity, text: string) {
      const turn = yield* turnOf(agent);
      if (turn === undefined || (yield* effectiveAudience(turn)) !== "shared") return;
      for (const person of (yield* turnPeople(turn))?.people ?? [])
        if ((yield* unreadableBy(agent.orgId, AvalonPersonId.make(person), text)) !== undefined)
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message:
              "Nothing was posted: this picture has figures not everyone in this chat may see. Make it from what they all see, or show it to the owner in their own chat.",
          });
    },
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.mapError((error) =>
      isChatError(error)
        ? error
        : new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
    ),
  );

  const turnOf = Effect.fn("AvalonLevelGate.turnOf")(
    function* (agent: AgentIdentity) {
      const known = agent.wakeupId ?? agent.turnWakeupId;
      if (known !== undefined)
        return { orgId: agent.orgId, agentId: agent.agentId, wakeupId: known };
      const [row] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
        FROM avalon_wakeups WHERE org_id = ${agent.orgId} AND agent_id = ${agent.agentId}
          AND thread_id = ${agent.threadId} AND status = 'running'
        ORDER BY wakeup_id`;
      return row === undefined
        ? undefined
        : { orgId: agent.orgId, agentId: agent.agentId, wakeupId: row.wakeupId };
    },
    Effect.mapError(toPersistenceSqlError("AvalonLevelGate.turnOf")),
  );

  const notAllowed = new AvalonChatError({ reason: "not_allowed", message: CANT_POST });

  const chatRules = new Map<string, AvalonBlockRuleId>([
    [AUDIENCE_MOVED, "level.audience_moved"],
    [SHARED_ELSEWHERE, "level.shared_destination"],
    [SHARED_OTHER_CHAT, "level.shared_read"],
    [OTHERS_CHAT, "level.private_read"],
    [SHARED_REFUSAL, "tool.shared"],
    [OUTSIDE_ASK, "level.outside_ask"],
    [UNREADABLE_FOR_THEM.message, "level.unreadable"],
    ["The floor is not granted.", "floor.not_granted"],
    ["Agent notice limit reached.", "floor.notice_limit"],
  ]);
  const recordGate = Effect.fn("AvalonLevelGate.recordRefusal")(
    function* (
      agent: AgentIdentity,
      error: unknown,
      attempted: "chat_read" | "chat_write",
      chatId: AvalonChatId,
    ) {
      let rule: AvalonBlockRuleId | undefined;
      if (isPrivateDestination(error)) rule = "level.private_destination";
      else if (error === notAllowed || isLevelRefused(error)) rule = "level.post";
      else if (isChatError(error)) {
        const message = error.message;
        rule = chatRules.get(message);
        if (
          rule === undefined &&
          message.startsWith("Nothing was sent: ") &&
          message.endsWith("Send it again without that, or ask the owner to share it with them.")
        )
          rule = "level.unreadable";
      }
      if (rule === undefined) return;
      const turn = yield* turnOf(agent);
      yield* AvalonBlocks.record({
        orgId: agent.orgId,
        agentId: agent.agentId,
        chatId,
        wakeupId: turn?.wakeupId,
        personId: turn === undefined ? undefined : yield* AvalonBlocks.turnAsker(turn),
        rule,
        detail: rule === "tool.shared" ? "shared" : undefined,
        attempted,
        place: "chat",
      });
    },
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.catchCause(() =>
      Effect.logWarning("Avalon Flow couldn't identify a blocked chat action", { dropped: 1 }),
    ),
  );

  // Said once per wake-up in the lead's owner chat, so a routine's lost post isn't silent.
  const tellOwner = Effect.fn("AvalonLevelGate.tellOwner")(
    function* (turn: Turn, chatId: AvalonChatId) {
      const [row] = yield* sql<{ ownerChatId: string; name: string; title: string | null }>`
        SELECT l.owner_chat_id AS "ownerChatId", l.name, c.title FROM avalon_leads l
        JOIN avalon_chats c ON c.org_id = l.org_id AND c.chat_id = ${chatId}
        WHERE l.org_id = ${turn.orgId} AND l.agent_id = ${turn.agentId}
        ORDER BY l.agent_id`;
      if (row === undefined) return false;
      yield* chat.notice({
        orgId: turn.orgId,
        chatId: AvalonChatId.make(row.ownerChatId),
        messageId: AvalonMessageId.make(`${STORED_ID.privateDestination}${turn.wakeupId}`),
        audience: "owner",
        body: `${row.name} couldn't post in ${row.title ?? "a group"}: other people are in it.`,
      });
      return true;
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon could not tell the owner about a withheld post", { cause }).pipe(
        Effect.as(true),
      ),
    ),
  );

  /**
   * Runs `allowed` in one transaction with the check; refuses below L1 outside the owner's DM.
   * The level is the lower of the target chat's and the asking wake-up's, so a chat can't post
   * through the lead where it couldn't itself.
   */
  /** Whether `chatId` is this person's own direct chat with the lead, and they are in it. */
  const theirDirect = Effect.fn("AvalonLevelGate.theirDirect")(
    function* (agent: AgentIdentity, personId: AvalonPersonId, chatId: AvalonChatId) {
      const rows = yield* sql`SELECT 1 FROM avalon_chats c
        JOIN avalon_chat_members m ON m.org_id = c.org_id AND m.chat_id = c.chat_id
          AND m.principal_kind = 'person' AND m.person_id = ${personId} AND m.left_at IS NULL
        WHERE c.org_id = ${agent.orgId} AND c.chat_id = ${chatId} AND c.kind = 'direct'
          AND c.direct_key = ${directKey(personId, agent.agentId)}
        LIMIT 1`;
      return rows.length > 0;
    },
    Effect.mapError(toPersistenceSqlError("AvalonLevelGate.theirDirect")),
  );

  const gated = <A, E>(
    operation: string,
    agent: AgentIdentity,
    chatId: AvalonChatId,
    allowed: Effect.Effect<A, E>,
    to?: {
      readonly personId: AvalonPersonId;
      readonly text: string;
      /** A shared turn may write there too: the person's own chat, its route checked already. */
      readonly outside?: true;
      /** The people behind that turn: words are judged only by what they all see. */
      readonly sharedBy?: ReadonlyArray<AvalonPersonId>;
    },
    open?: Effect.Effect<void, AvalonChatError>,
  ): Effect.Effect<A, AvalonChatError> =>
    // A turn found shared stays shared: settled before the write's transaction, which a
    // refusal rolls back. The destination is checked again inside it.
    turnOf(agent).pipe(
      Effect.flatMap((turn) =>
        turn === undefined
          ? Effect.void
          : effectiveAudience(turn).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      ),
      Effect.ignore,
      Effect.andThen(
        sql
          .withTransaction(
            Effect.gen(function* () {
              if (open !== undefined) yield* open;
              const target = yield* AvalonLevels.effectiveLevel({
                orgId: agent.orgId,
                agentId: agent.agentId,
                chatId,
              }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
              const level =
                agent.wakeupId === undefined
                  ? target
                  : AvalonLevels.lowest(
                      target,
                      yield* AvalonLevels.wakeupLevel({
                        orgId: agent.orgId,
                        agentId: agent.agentId,
                        wakeupId: agent.wakeupId,
                      }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
                    );
              if (!AvalonLevels.atLeast(level, "L1") && !(yield* isOwnerChat(agent, chatId)))
                return yield* notAllowed;
              // Only task-key posts carry an opener. Recheck the actual destination after it runs.
              const turn = yield* turnOf(agent);
              if (turn === undefined) return yield* notAllowed;
              const where = yield* destination(turn, chatId, open !== undefined).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
              );
              if (where === "moved" || where === "aborted")
                return yield* new AvalonChatError({
                  reason: "not_allowed",
                  message: AUDIENCE_MOVED,
                });
              if (where === "elsewhere" && to?.outside !== true)
                return yield* new AvalonChatError({
                  reason: "not_allowed",
                  message: SHARED_ELSEWHERE,
                });
              if (where === "outsider")
                return yield* new AvalonChatError({
                  reason: "not_allowed",
                  message: TASK_CHAT_OUTSIDER,
                });
              // A message for a person goes only to their own direct chat: it skips the floor.
              if (to !== undefined && !(yield* theirDirect(agent, to.personId, chatId)))
                return where === "private"
                  ? yield* new PrivateDestination(turn)
                  : yield* notAllowed;
              // Into someone's own chat, from a turn others read: only words that person may read,
              // compared only with what the people behind it see, and refused in words that never
              // say what matched, so a guess learns nothing.
              if (where === "elsewhere" && to?.sharedBy !== undefined) {
                const why = yield* unreadableBy(
                  agent.orgId,
                  to.personId,
                  to.text,
                  to.sharedBy,
                ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
                if (why !== undefined) return yield* new AvalonChatError(UNREADABLE_FOR_THEM);
              }
              if (where === "private") {
                if (to === undefined) return yield* new PrivateDestination(turn);
                const why = yield* unreadableBy(agent.orgId, to.personId, to.text).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                );
                if (why !== undefined)
                  return yield* new AvalonChatError({
                    reason: "not_allowed",
                    message: `Nothing was sent: ${why}. Send it again without that, or ask the owner to share it with them.`,
                  });
              }
              return yield* allowed;
            }),
          )
          .pipe(
            Effect.tapError((error) => recordGate(agent, error, "chat_write", chatId)),
            Effect.catch((error) =>
              isPrivateDestination(error)
                ? tellOwner(error, chatId).pipe(
                    // A chat `open` wrote was rolled back with the refusal: nothing to tell.
                    Effect.flatMap((told) =>
                      Effect.fail(
                        new AvalonChatError({
                          reason: "not_allowed",
                          message: told ? PRIVATE_DESTINATION : PRIVATE_UNOPENED,
                        }),
                      ),
                    ),
                  )
                : isChatError(error)
                  ? Effect.fail(error)
                  : isLevelRefused(error)
                    ? Effect.fail(notAllowed)
                    : Effect.logError(`Avalon ${operation} failed`, error).pipe(
                        Effect.andThen(
                          Effect.fail(
                            new AvalonChatError({
                              reason: "unavailable",
                              message: "Avalon Flow is unavailable.",
                            }),
                          ),
                        ),
                      ),
            ),
          ),
      ),
    );

  /**
   * After an outside read a turn asks into no chat but its own, as `AvalonAsks.open` refuses, except
   * a books holder's own chat when they asked or nobody did (`unconfirmedFacts.propose`).
   */
  const notAfterOutside = Effect.fn("AvalonLevelGate.notAfterOutside")(
    function* (agent: AgentIdentity, chatId: AvalonChatId, personId: AvalonPersonId) {
      if (agent.wakeupId === undefined) return;
      const turn = { orgId: agent.orgId, agentId: agent.agentId, wakeupId: agent.wakeupId };
      if ((yield* outsideStamp(turn)) === undefined) return;
      if ((yield* turnChat(turn))?.chatId === chatId) return;
      const asker = yield* turnAsker(turn);
      if (
        (yield* privateTo(turn)) === null &&
        (asker === null || asker === personId) &&
        (yield* holds(agent.orgId, personId, "books"))
      )
        return;
      return yield* new AvalonChatError({ reason: "invalid_state", message: OUTSIDE_ASK });
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );

  /** Avalon's question card for one person, posted now, in their quiet hours too. */
  const askHeld = Effect.fn("AvalonLevelGate.askHeld")(
    function* (
      agent: AgentIdentity,
      personId: AvalonPersonId,
      input: AskToInput,
      bind: (widget: AvalonWidget | null) => Effect.Effect<void, SqlError.SqlError>,
    ) {
      if (input.revise === undefined) {
        const widget = yield* chat.ask({ ...agent, hostPosted: true }, { ...input, forChat: true });
        yield* bind(widget);
        if (input.requestedBy !== undefined && input.requestedBy.personId !== personId)
          yield* queuePersonPush(
            {
              ...widget,
              personId,
              senderId: input.requestedBy.personId,
              sourceChatId: input.requestedBy.chatId,
              urgent: input.urgent === true,
            },
            chat,
          );
        return widget;
      }
      yield* input.recheck ?? Effect.void;
      return yield* chat.reviseChoice({
        orgId: agent.orgId,
        ...input.revise,
        state: choiceCardState(input),
        rebind: bind,
      });
    },
    Effect.provideService(SqlClient.SqlClient, sql),
  );

  const read = Effect.fn("AvalonLevelGate.read")(
    function* (agent: AgentIdentity, input: ReadInput) {
      const turn = yield* turnOf(agent);
      if (turn === undefined) return yield* notAllowed;
      if (yield* aborted(turn).pipe(Effect.provideService(SqlClient.SqlClient, sql)))
        return yield* new AvalonChatError({ reason: "not_allowed", message: SHARED_REFUSAL });
      const shared =
        (yield* effectiveAudience(turn).pipe(Effect.provideService(SqlClient.SqlClient, sql))) ===
        "shared";
      if (
        shared &&
        !(yield* askedIn(turn, input.chatId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(toPersistenceSqlError("AvalonLevelGate.read")),
        ))
      )
        return yield* new AvalonChatError({ reason: "not_allowed", message: SHARED_OTHER_CHAT });
      // A co-owner's owner-tier turn reads the chats they are in, never the owner's own.
      if (
        !shared &&
        !(yield* ownerAlone(turn).pipe(Effect.provideService(SqlClient.SqlClient, sql))) &&
        !(yield* behindAllIn(turn, input.chatId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        return yield* new AvalonChatError({ reason: "not_allowed", message: OTHERS_CHAT });
      const found = yield* chat.read(agent, input);
      return yield* Effect.gen(function* () {
        // What a turn private to someone posted stays theirs.
        const messages = yield* readablePrivately(turn, found);
        const labels = yield* chatMessagesShown(
          turn,
          messages.map((message) => message.messageId),
          (yield* mailboxPerson(turn)) ?? undefined,
          (yield* askedIn(turn, input.chatId))
            ? { agentId: turn.agentId, chatId: input.chatId }
            : undefined,
        );
        return messages.map((message): ReadMessage => {
          const afterReading = labels.get(message.messageId);
          return afterReading === undefined ? message : { ...message, afterReading };
        });
      }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    },
    (effect, agent, input) =>
      effect.pipe(Effect.tapError((error) => recordGate(agent, error, "chat_read", input.chatId))),
    Effect.catchIf(
      (error) => !isChatError(error),
      (error) =>
        Effect.logError("Avalon gated read failed", error).pipe(
          Effect.andThen(
            Effect.fail(
              new AvalonChatError({
                reason: "unavailable",
                message: "Avalon Flow is unavailable.",
              }),
            ),
          ),
        ),
    ),
  );

  return AvalonLevelGate.of({
    read,
    // oxlint-disable-next-line effecttsgo/effect-fn-opportunity -- generic in what the change returns; `gated` spans it.
    amend: (agent, chatId, change) => gated("gated change", agent, chatId, change),
    post: Effect.fn("AvalonLevelGate.post")((agent, input, bind, open) =>
      gated(
        "gated post",
        agent,
        input.chatId,
        bind === undefined
          ? chat.send(agent, input)
          : chat.send(agent, input).pipe(Effect.tap(bind)),
        undefined,
        open,
      ),
    ),
    postReply: Effect.fn("AvalonLevelGate.postReply")((agent, chatId, parts, bind) =>
      gated(
        "gated reply group",
        agent,
        chatId,
        Effect.forEach(parts, (part) => chat.send(agent, { ...part, chatId })).pipe(
          Effect.tap(bind),
        ),
      ),
    ),
    // Words, and files only as `chatFiles.ts` let them through: no doc reference, which could
    // carry what the text check can't read.
    postTo: Effect.fn("AvalonLevelGate.postTo")((agent, personId, input, bind) =>
      gated(
        "gated message",
        agent,
        input.chatId,
        Effect.gen(function* () {
          const where = { orgId: agent.orgId, personId, chatId: input.chatId };
          const replaced =
            input.urgent === undefined
              ? 0
              : yield* urgentNow(
                  {
                    ...where,
                    agentId: agent.agentId,
                    wakeupId: agent.wakeupId,
                    reason: input.urgent,
                  },
                  chat,
                );
          const turn = yield* turnOf(agent);
          const senderId =
            input.relay?.personId ?? (turn === undefined ? null : yield* turnAsker(turn));
          const sent = yield* chat.send(agent, {
            chatId: input.chatId,
            clientMessageId: input.clientMessageId,
            body: input.body,
            intent: input.intent,
            forChat: true,
            ...(input.relay === undefined ? {} : { relay: input.relay }),
            ...(input.preStoredAttachments === undefined
              ? {}
              : { preStoredAttachments: input.preStoredAttachments }),
          });
          if (bind !== undefined) yield* bind(sent);
          if (senderId !== null && senderId !== personId) {
            const source = turn === undefined ? undefined : yield* turnChat(turn);
            yield* queuePersonPush(
              {
                ...where,
                senderId,
                messageId: sent.messageId,
                urgent: input.urgent !== undefined,
                ...(source === undefined ? {} : { sourceChatId: AvalonChatId.make(source.chatId) }),
              },
              chat,
            );
          }
          return replaced === 0 ? sent : { ...sent, replaced };
        }).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
        {
          personId,
          text: input.body,
          ...(input.sharedBy === undefined ? {} : { outside: true, sharedBy: input.sharedBy }),
        },
      ),
    ),
    extend: Effect.fn("AvalonLevelGate.extend")((agent, input, bind) =>
      gated(
        "gated reply",
        agent,
        input.chatId,
        bind === undefined
          ? chat.extendReply(agent, input)
          : chat.extendReply(agent, input).pipe(Effect.tap(bind)),
      ),
    ),
    upsertWidget: Effect.fn("AvalonLevelGate.upsertWidget")((agent, input) =>
      gated("gated widget upsert", agent, input.chatId, chat.upsertWidget(agent, input)),
    ),
    ask: Effect.fn("AvalonLevelGate.ask")((agent, input, bind) =>
      gated(
        "gated ask",
        agent,
        input.chatId,
        bind === undefined ? chat.ask(agent, input) : chat.ask(agent, input).pipe(Effect.tap(bind)),
      ),
    ),
    closeReplaced: Effect.fn("AvalonLevelGate.closeReplaced")(
      function* (agent, widgetIds, by) {
        for (const widgetId of widgetIds)
          yield* chat.closeReplaced({
            orgId: agent.orgId,
            widgetId: AvalonWidgetId.make(widgetId),
            ...(by === undefined ? {} : { by }),
          });
      },
      Effect.catchIf(
        (error) => !isChatError(error),
        (error) =>
          Effect.logError("Avalon closing a replaced card failed", error).pipe(
            Effect.andThen(
              Effect.fail(
                new AvalonChatError({
                  reason: "unavailable",
                  message: "Avalon Flow is unavailable.",
                }),
              ),
            ),
          ),
      ),
    ),
    askTo: Effect.fn("AvalonLevelGate.askTo")((agent, personId, input, bind) =>
      gated(
        "gated ask to",
        agent,
        input.chatId,
        notAfterOutside(agent, input.chatId, personId).pipe(
          Effect.andThen(askHeld(agent, personId, input, bind)),
        ),
        {
          personId,
          text: [input.question, input.detail ?? "", ...input.options.map((one) => one.label)].join(
            "\n",
          ),
          outside: true,
        },
      ),
    ),
    askToOnPress: Effect.fn("AvalonLevelGate.askToOnPress")((agent, personId, input, bind) =>
      sql
        .withTransaction(
          Effect.gen(function* () {
            const level = yield* AvalonLevels.effectiveLevel({
              orgId: agent.orgId,
              agentId: agent.agentId,
              chatId: input.chatId,
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
            if (!AvalonLevels.atLeast(level, "L1") && !(yield* isOwnerChat(agent, input.chatId)))
              return yield* notAllowed;
            if (!(yield* theirDirect(agent, personId, input.chatId))) return yield* notAllowed;
            return yield* askHeld(agent, personId, input, bind);
          }),
        )
        .pipe(
          Effect.catch((error) =>
            isChatError(error)
              ? Effect.fail(error)
              : isLevelRefused(error)
                ? Effect.fail(notAllowed)
                : Effect.logError("Avalon ask on a press failed", error).pipe(
                    Effect.andThen(
                      Effect.fail(
                        new AvalonChatError({
                          reason: "unavailable",
                          message: "Avalon Flow is unavailable.",
                        }),
                      ),
                    ),
                  ),
          ),
        ),
    ),
    showCard: Effect.fn("AvalonLevelGate.showCard")((agent, input) =>
      gated("gated card", agent, input.chatId, chat.showCard(agent, input)),
    ),
    settleFigures: Effect.fn("AvalonLevelGate.settleFigures")((agent, chatId, intent) =>
      gated("gated figures", agent, chatId, chat.settleFigures(agent, chatId, intent)),
    ),
    setChoiceOutcome: Effect.fn("AvalonLevelGate.setChoiceOutcome")((agent, input, bind) =>
      gated(
        "gated choice outcome",
        agent,
        input.chatId,
        chat
          .setChoiceOutcome(agent, input)
          .pipe(Effect.tap((saved) => (saved ? bind() : Effect.void))),
      ),
    ),
    chart: Effect.fn("AvalonLevelGate.chart")(function* (agent, input) {
      const label = (unit: AvalonChartUnit, value: number | null) =>
        value === null
          ? ""
          : unit.kind === "money"
            ? formatAvalonMoney(Math.round(value), unit.currency)
            : String(value);
      const words = [
        input.title,
        input.caption,
        ...(input.labels ?? []),
        ...(input.series ?? []).flatMap((series) => [
          series.name,
          ...series.values.map((value) => label(input.unit, value)),
        ]),
        ...(input.comparison === undefined
          ? []
          : [
              input.comparison.name,
              ...input.comparison.values.map((value) => label(input.unit, value)),
            ]),
        ...(input.target === undefined
          ? []
          : [input.target.name, label(input.unit, input.target.value)]),
        input.scatter?.xName,
        input.scatter?.yName,
        ...(input.scatter?.series ?? []).flatMap((series) => [
          series.name,
          ...series.points.flatMap((point) => [
            point.label,
            label(input.scatter?.xUnit ?? { kind: "count" }, point.x),
            label(input.unit, point.y),
          ]),
        ]),
      ];
      yield* everyoneSees(agent, words.join("\n"));
      return yield* gated("gated chart", agent, input.chatId, chat.chart(agent, input));
    }),
    visual: Effect.fn("AvalonLevelGate.visual")(function* (agent, input) {
      yield* everyoneSees(agent, `${input.title}\n${input.html.replace(/<[^>]*>/g, " ")}`);
      return yield* gated("gated visual", agent, input.chatId, chat.visual(agent, input));
    }),
    ui: Effect.fn("AvalonLevelGate.ui")(function* (agent, { literals, ...input }) {
      yield* everyoneSees(agent, literals.join("\n"));
      return yield* gated("gated ui", agent, input.chatId, chat.stageUi(agent, input));
    }),
    picture: Effect.fn("AvalonLevelGate.picture")(function* (agent, { seen, ...input }) {
      yield* everyoneSees(agent, seen);
      return yield* gated("gated picture", agent, input.chatId, chat.picture(agent, input));
    }),
    pictureRoom: Effect.fn("AvalonLevelGate.pictureRoom")(function* (agent, { seen, ...input }) {
      yield* everyoneSees(agent, seen);
      return yield* gated(
        "gated picture room",
        agent,
        input.chatId,
        chat.pictureRoom(agent, input),
      );
    }),
    react: Effect.fn("AvalonLevelGate.react")((agent, input) =>
      gated("gated reaction", agent, input.chatId, chat.react(agent, { ...input, on: true })),
    ),
  });
});

export const layer = Layer.effect(AvalonLevelGate, make);
