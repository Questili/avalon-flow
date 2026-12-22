import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  type AvalonPersonId,
  type AvalonOrgId,
  AvalonWidgetId,
  AVALON_TEXT_LOCALE,
  avalonWhenFormat,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatHub } from "../../chat/AvalonChatHub.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { AvalonChatRepository } from "../../chat/AvalonChatRepository.ts";
import { AvalonFloor } from "../../floor/AvalonFloor.ts";
import { ownerOnlyChat } from "../../lead/Audience.ts";
import { wakeEvent } from "../../lead/ChatWake.ts";
import { AvalonEventQueue } from "../../lead/AvalonEventQueue.ts";
import { mayActForAgentOwner, ownsAgent } from "../../people/AvalonAccess.ts";
import { formatMoney } from "../money.ts";
import { factsOf, type Settled } from "./statementReading.ts";

/**
 * The owner's tap on a statement card reaches its lead as the owner's own message, as a choice
 * card's answer does. It names the statement by Avalon's id, account digits and period only: a file
 * name or the bank's words in it would read as the owner's.
 */

const encodeTap = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

export type StatementTap = "unlock" | "confirm" | "undo" | "read_again";
const LABELS: Readonly<Record<StatementTap, string>> = {
  unlock: "Unlock",
  confirm: "Confirm",
  undo: "Undo",
  read_again: "Read again",
};

/** What a read came to, in numbers, for the lead. */
export const settledLine = (settled: Settled) => {
  if (settled._tag === "reading")
    return settled.scanned
      ? `It is a scan of ${settled.pages} page${settled.pages === 1 ? "" : "s"} with no text: read its rows from the page images with statement_read.`
      : `Avalon Flow's own table reading didn't prove out, so its ${settled.pages} page${settled.pages === 1 ? "" : "s"} wait for you to read with statement_read.`;
  const { statement } = settled.review;
  const groups = [...settled.review.matches.values()];
  const count = (group: string) => groups.filter((one) => one.group === group).length;
  const recorded = statement.rows.length - groups.length;
  const credits = statement.rows.filter((row) => row.direction === "credit");
  const total = (rows: typeof credits) =>
    formatMoney({
      minor: rows.reduce((sum, row) => sum + row.amountMinor, 0),
      currency: statement.currency,
    });
  return [
    `${statement.rows.length} rows read (${credits.length} in, ${total(credits)}; ${statement.rows.length - credits.length} out, ${total(statement.rows.filter((row) => row.direction === "debit"))}).`,
    statement.check.line,
    `On its review card: ${count("matched")} matched, ${count("choose")} to choose, ${count("unmatched")} unmatched${recorded === 0 ? "" : `, ${recorded} already recorded`}.`,
  ].join(" ");
};

const DAY = avalonWhenFormat("dateYear", { zone: "UTC", locale: AVALON_TEXT_LOCALE });
const day = (date: string) => DAY.format(Date.parse(`${date}T00:00:00Z`));
/** The statement's account digits and period, as Avalon read them: digits and days only. */
const aboutOf = (stored: {
  readonly account: string | null;
  readonly reviewJson: string | null;
  readonly pagesJson: string | null;
}) => {
  const facts = factsOf(stored);
  const account = /^\d{4}$/.test(facts.account ?? "") ? `••${facts.account}` : undefined;
  const period =
    facts.from === null || facts.to === null ? undefined : `${day(facts.from)} to ${day(facts.to)}`;
  const said = [account, period].filter((one) => one !== undefined);
  return said.length === 0 ? "" : ` (${said.join(", ")})`;
};

/**
 * Posts the owner's tap on a statement card, opening the chat's floor so the lead may answer. A
 * chat shared since the card was posted gets none of it: the lead's own chat with the owner does.
 * A statement with no card yet (`widgetId` null) is told only there, written for the owner alone.
 */
export const tellLead = Effect.fn("AvalonStatements.tellLead")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly statementId: string;
  readonly widgetId: string | null;
  readonly tap: StatementTap;
  readonly personId?: AvalonPersonId;
  readonly outcome: string;
}) {
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const floor = yield* AvalonFloor;
  const sql = yield* SqlClient.SqlClient;
  const found =
    input.widgetId === null
      ? undefined
      : yield* repo.getWidget({
          orgId: input.orgId,
          widgetId: AvalonWidgetId.make(input.widgetId),
        });
  if (found !== undefined && Option.isNone(found))
    return yield* invalid("The statement's card is gone.");
  const card = found === undefined ? undefined : Option.getOrUndefined(found);
  const [owner] = yield* sql<{
    personId: AvalonPersonId;
    agentId: AvalonAgentId;
    account: string | null;
    reviewJson: string | null;
    pagesJson: string | null;
  }>`SELECT a.owner_person_id AS "personId", s.agent_id AS "agentId", s.account,
      s.review_json AS "reviewJson", s.pages_json AS "pagesJson"
    FROM avalon_bank_statements s
    JOIN avalon_agents a ON a.org_id = s.org_id AND a.agent_id = s.agent_id
    WHERE s.org_id = ${input.orgId} AND s.statement_id = ${input.statementId}`;
  if (owner === undefined) return yield* invalid("The statement is gone.");
  const personId = input.personId ?? owner.personId;
  const anotherOwner = !ownsAgent({ ownerPersonId: owner.personId }, personId);
  if (anotherOwner && !(yield* mayActForAgentOwner(input.orgId, personId, owner.personId)))
    return yield* invalid("That person can't answer this statement for this agent.");
  const memberIn = (chatId: string) =>
    sql<{ memberId: string }>`SELECT member_id AS "memberId" FROM avalon_chat_members
      WHERE org_id = ${input.orgId} AND chat_id = ${chatId} AND principal_kind = 'person'
        AND person_id = ${personId} AND left_at IS NULL ORDER BY member_id`;
  const shared =
    card !== undefined &&
    !(yield* ownerOnlyChat(
      { orgId: input.orgId, agentId: AvalonAgentId.make(owner.agentId) },
      card.chatId,
    ));
  const onCard = card !== undefined && !shared && !anotherOwner;
  let target = onCard ? card.chatId : undefined;
  if (anotherOwner) {
    const service = yield* Effect.serviceOption(AvalonChatService);
    const noPrivateChat = invalid("This agent has no private chat with you.");
    if (Option.isNone(service)) return yield* noPrivateChat;
    const direct = yield* service.value.createDirect(
      { _tag: "person", orgId: input.orgId, personId },
      { orgId: input.orgId, agentId: owner.agentId },
    );
    if (!(yield* ownerOnlyChat({ orgId: input.orgId, agentId: owner.agentId }, direct.chatId)))
      return yield* noPrivateChat;
    target = direct.chatId;
  } else if (target === undefined) {
    const [own] = yield* sql<{
      chatId: AvalonChatId;
    }>`SELECT owner_chat_id AS "chatId" FROM avalon_leads
      WHERE org_id = ${input.orgId} AND agent_id = ${owner.agentId}`;
    target = own?.chatId;
  }
  if (target === undefined || (shared && target === card?.chatId))
    return yield* invalid(
      "The statement's chat is shared now, and its agent has no chat with you alone.",
    );
  const [member] = yield* memberIn(target);
  if (member === undefined) return yield* invalid("The owner isn't in that chat.");
  const chatId = AvalonChatId.make(target);
  const chat = yield* repo.getChat({ orgId: input.orgId, chatId });
  if (Option.isNone(chat)) return yield* invalid("The statement's chat is gone.");
  const now = yield* Clock.currentTimeMillis;
  const body = yield* encodeTap({
    ...(card === undefined ? {} : { widgetId: card.widgetId, revision: card.revision }),
    actionId: input.tap,
    text: `${shared ? "The chat this statement was sent in is shared now, so this is here instead. " : ""}Tapped "${LABELS[input.tap]}" on statement ${input.statementId}${aboutOf(owner)}. ${input.outcome}`.slice(
      0,
      3_000,
    ),
  });
  const message = yield* repo.insertMessage({
    orgId: input.orgId,
    audience: onCard ? "chat" : "owner",
    chatId,
    messageId: AvalonMessageId.make(
      `${STORED_ID.statementTap}${input.statementId}:${input.tap}:${now}`,
    ),
    author: {
      _tag: "human",
      personId,
      memberId: AvalonMemberId.make(member.memberId),
    },
    kind: "widget_action",
    body,
    intent: null,
    mentions: [],
    replyTo: onCard ? card.messageId : null,
    widgetId: onCard ? card.widgetId : null,
    floorRunId: null,
    status: "posted",
    sentBy: null,
    clientMessageId: null,
    createdAt: DateTime.formatIso(DateTime.makeUnsafe(now)),
    editedAt: null,
  });
  yield* floor.open(message, chat.value);
  yield* sql.afterCommit(hub.publish({ type: "message.posted", orgId: input.orgId, message }));
  return { message, agentId: AvalonAgentId.make(owner.agentId), event: input.tap };
});

/** A tap's wake-up, queued by a writer whose hub no `ChatWake` listens to, such as the host CLI. */
export const queueTap = Effect.fn("AvalonStatements.queueTap")(function* (
  told: Effect.Success<ReturnType<typeof tellLead>>,
) {
  const queue = yield* AvalonEventQueue;
  return yield* queue.enqueue(wakeEvent(told.message, told.agentId, told.event));
});
