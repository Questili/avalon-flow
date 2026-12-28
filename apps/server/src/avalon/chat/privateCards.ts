import {
  decodeAvalonAskBlocks,
  AVALON_DOC_CARD,
  AvalonChoiceCardState,
  avalonChoiceActionNote,
  type AvalonAskId,
  type AvalonAskRefAsked,
  type AvalonSendCard,
  type AvalonChatId,
  type AvalonMessage,
  type AvalonOrgId,
  type AvalonHandoverThing,
  AvalonPersonId,
  type AvalonWidget,
  type AvalonWidgetId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { iso } from "../dayText.ts";
import { isOwnerLevelSql, ownerLevel } from "../people/AvalonAccess.ts";
import { holders, holds } from "../people/handoverRows.ts";
import { CardPlan, cardHandover, isMailAskPlan, isMoneyAskPlan } from "../widgets/cardPlans.ts";
import { ownAmounts } from "../spaceEngine/service/ownAmounts.ts";
import { unreadableBy } from "../work/teamView.ts";
import { openToAll } from "../docs/homes.ts";
import { actorCanSeeChat, readableMemberForPerson } from "./memberAccess.ts";
import { LATER_TEAMMATE } from "./laterTeammate.ts";
import { cardNamesShut } from "./refNames.ts";
import { sensitiveDocs } from "./privateDocs.ts";
import { chatShared, historyFloor, readableBy, readableFrom, taskViewerFloor } from "./sharing.ts";

const decodeChoiceCard = Schema.decodeUnknownOption(AvalonChoiceCardState);
const decodeChoiceJson = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonChoiceCardState));
const decodePlanJson = Schema.decodeUnknownOption(Schema.fromJsonString(CardPlan));
const decodeStringsJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);

type ChoiceCard = AvalonChoiceCardState;
type StoredEnding = "answered" | "withdrawn" | "replaced" | "expired" | "moot";

interface AskRowMeta {
  readonly askId: AvalonAskId;
  readonly widgetId: AvalonWidgetId;
  readonly recipient: "person" | "owner_level";
  readonly personId: AvalonPersonId;
  readonly agentName: string;
  readonly personName: string;
  readonly aboutJson: string;
  readonly ending: string | null;
  readonly endedAt: number | null;
  readonly expiresAt: number;
}

const isStoredEnding = (value: string | null): value is StoredEnding =>
  value === "answered" ||
  value === "withdrawn" ||
  value === "replaced" ||
  value === "expired" ||
  value === "moot";

const cardVisibleText = (
  card: ChoiceCard,
  about: ReadonlyArray<string>,
  plans: ReadonlyArray<CardPlan>,
  without: (text: string) => string = (text) => text,
) => {
  const parts: Array<string> = [card.question, ...about];
  if (card.detail != null) {
    // The server put its buttons' lines under the detail (`choiceCardState`): each is its own text.
    const note = avalonChoiceActionNote(card.options);
    const noted = note !== "" && card.detail.endsWith(note);
    parts.push(noted ? card.detail.slice(0, -note.length).trimEnd() : card.detail);
    if (noted) parts.push(...card.options.map((option) => option.action?.line ?? ""));
  }
  if (card.draft !== undefined) parts.push(card.draft);
  if (card.whileOpen !== undefined) parts.push(card.whileOpen);
  if (card.askedBy !== undefined) parts.push(card.askedBy);
  if (card.answerWords !== undefined) parts.push(card.answerWords);
  if (card.outcome !== undefined) {
    parts.push(card.outcome.title, card.outcome.text);
  }
  for (const option of card.options) parts.push(option.label);
  for (const plan of plans) {
    if ("key" in plan && typeof plan.key === "string") parts.push(plan.key);
    if ("title" in plan && typeof plan.title === "string") parts.push(plan.title);
  }
  const blocks = decodeAvalonAskBlocks(card.blocks);
  if (blocks !== null) {
    for (const block of blocks.show) {
      if ("fallback" in block && typeof block.fallback === "string") parts.push(block.fallback);
      if ("text" in block && typeof block.text === "string") parts.push(block.text);
      if ("name" in block && typeof block.name === "string") parts.push(block.name);
      if ("label" in block && typeof block.label === "string") parts.push(block.label);
      if ("value" in block && typeof block.value === "string") parts.push(block.value);
      if ("rows" in block && Array.isArray(block.rows)) {
        for (const row of block.rows) {
          parts.push(row.label, row.value);
          if (row.was !== undefined) parts.push(row.was);
        }
      }
    }
    for (const block of blocks.ask) {
      if ("fallback" in block && typeof block.fallback === "string") parts.push(block.fallback);
      if ("label" in block && typeof block.label === "string") parts.push(block.label);
      if ("value" in block && typeof block.value === "string") parts.push(block.value);
    }
    for (const block of blocks.buttons) {
      parts.push(block.label);
      if (block.line !== undefined) parts.push(block.line);
    }
    if (blocks.status !== undefined) parts.push(blocks.status.text);
  }
  return parts.map(without).filter(Boolean).join("\n");
};

const cardRecordIds = (card: ChoiceCard, plans: ReadonlyArray<CardPlan>) => {
  const ids = new Set<string>();
  if (card.draftDoc !== undefined) ids.add(card.draftDoc.recordId);
  for (const plan of plans) {
    if ("recordId" in plan && typeof plan.recordId === "string") ids.add(plan.recordId);
    if (plan.kind === "space_act") for (const row of plan.revs) if (row.target) ids.add(row.id);
  }
  return [...ids];
};

const isMoneyOrMail = (card: ChoiceCard, plans: ReadonlyArray<CardPlan>) =>
  card.send !== undefined || plans.some((plan) => isMoneyAskPlan(plan) || isMailAskPlan(plan));

const isOwnerOnlyCard = (
  card: ChoiceCard,
  ask: Pick<AskRowMeta, "recipient"> | undefined,
  plans: ReadonlyArray<CardPlan>,
) =>
  ask?.recipient === "owner_level" ||
  card.addressedTo?.kind === "owner_level" ||
  isMoneyOrMail(card, plans);

// Whole ids only: in the chat of tasks:1, "tasks:10" is another record and stays to be judged.
const withoutRecordId = (text: string, id: string | undefined) =>
  id === undefined
    ? text
    : text.replace(new RegExp(`\\b${id.replace(/[^\w:]/g, "\\$&")}\\b`, "gi"), "");

type CardRead = {
  readonly orgId: AvalonOrgId;
  readonly personId: AvalonPersonId;
  readonly isOwner: boolean;
  readonly card: ChoiceCard;
  readonly ask: Pick<AskRowMeta, "recipient" | "personId" | "aboutJson"> | undefined;
  readonly plans: ReadonlyArray<CardPlan>;
  /** The posted card, whose names are judged by what they stand for. */
  readonly widgetId?: string | undefined;
  /** The record this chat is about: it never hides a card from someone in the chat. */
  readonly onRecord?: string | undefined;
};
const NOT_THEIRS = "it isn't for them";

/**
 * Why this card is hidden from this person now, or undefined when they may read it. The one rule
 * for the chat, Home, a push and what an agent is told of it.
 */
export const cardHiddenFrom = Effect.fn("AvalonPrivateCards.hiddenFrom")(function* (
  input: CardRead,
) {
  if (input.isOwner) return undefined;
  // The asker's own request in the agent's words, sums and all: it is theirs to read and send.
  if (
    (input.card.send !== undefined ||
      input.plans.some((plan) => plan.kind === "mail_read" || plan.kind === "relay_send")) &&
    ((input.ask?.recipient === "person" && input.ask.personId === input.personId) ||
      (input.ask === undefined &&
        input.card.addressedTo?.kind === "person" &&
        input.card.addressedTo.personId === input.personId))
  )
    return undefined;
  if (isOwnerOnlyCard(input.card, input.ask, input.plans)) {
    if (
      input.card.send !== undefined ||
      input.card.draft !== undefined ||
      input.card.draftDoc !== undefined
    )
      return NOT_THEIRS;
    if (input.ask?.recipient === "person" && input.ask.personId !== input.personId)
      return NOT_THEIRS;
    const thing = cardHandover(input.plans);
    return thing !== undefined && (yield* holds(input.orgId, input.personId, thing))
      ? undefined
      : NOT_THEIRS;
  }
  for (const recordId of cardRecordIds(input.card, input.plans)) {
    if (recordId === input.onRecord) continue;
    if (!(yield* openToAll(input.orgId, [input.personId], recordId)))
      return `${recordId} is something they can't see`;
  }
  if (
    input.widgetId !== undefined &&
    (yield* cardNamesShut(input.orgId, input.personId, input.widgetId, input.onRecord))
  )
    return "it names something they can't see";
  const about =
    input.ask === undefined
      ? []
      : Option.getOrElse(decodeStringsJson(input.ask.aboutJson), () => []);
  const own = yield* ownAmounts(input.orgId, input.personId, input.plans);
  if (own?.open === false) return "it shows an amount their role doesn't show them";
  const text = withoutRecordId(
    cardVisibleText(input.card, about, input.plans, own?.without),
    input.onRecord,
  );
  return yield* unreadableBy(input.orgId, input.personId, text);
});
export const canPersonReadCard = (input: CardRead) =>
  Effect.map(cardHiddenFrom(input), (why) => why === undefined);

/**
 * What a send card asks of the owners, for the asking chat's line: an email, a calendar change,
 * or for a call what its teammate's hold says it may do (a payment, a delete, an access change).
 */
const sendAsked = (send: AvalonSendCard): AvalonAskRefAsked["what"] => {
  if (send.action === "email" || send.action === "reply") return "email";
  if (send.action === "event" || send.calendarDelete === true) return "calendar";
  switch (send.askedBy?.why) {
    case "mail":
      return "email";
    case "delete":
      return "delete";
    case "access":
      return "access";
    default:
      return "action";
  }
};
const ASKED_WORDS: Record<AvalonAskRefAsked["what"], string> = {
  payment: "to confirm a payment",
  email: "to approve an email",
  calendar: "to confirm a calendar change",
  delete: "to confirm a delete",
  access: "to confirm an access change",
  action: "to confirm an action",
};
/** The asking chat's line for a send card: clients say it from `asked` in the reader's language. */
export const sendAskLine = (agentName: string, personName: string, send: AvalonSendCard) => {
  const what = sendAsked(send);
  return {
    body: `${agentName} asked ${personName} ${ASKED_WORDS[what]}.`,
    asked: { agent: agentName, what } satisfies AvalonAskRefAsked,
  };
};

const withheldNotice = (
  card: ChoiceCard,
  ask: AskRowMeta | undefined,
  plans: ReadonlyArray<CardPlan>,
  viewerPersonId: AvalonPersonId | undefined,
): { readonly body: string; readonly askRef?: AvalonMessage["askRef"] } => {
  if (ask === undefined) {
    return {
      body:
        card.addressedTo?.kind === "owner_level"
          ? "A question for the owners is here."
          : "A card for someone else is here.",
    };
  }
  const sent =
    !plans.some(isMoneyAskPlan) && card.send !== undefined
      ? sendAskLine(ask.agentName, ask.personName, card.send)
      : undefined;
  const body = plans.some(isMoneyAskPlan)
    ? `${ask.agentName} asked ${ask.personName} to decide a payment.`
    : sent !== undefined
      ? sent.body
      : plans.some(isMailAskPlan)
        ? `${ask.agentName} asked ${ask.personName} to approve an email.`
        : ask.recipient === "owner_level"
          ? `${ask.agentName} asked the owners a question.`
          : `${ask.agentName} asked ${ask.personName} a question.`;
  const ended = isStoredEnding(ask.ending)
    ? {
        ending: ask.ending,
        at: iso(ask.ending === "expired" ? ask.expiresAt : (ask.endedAt ?? ask.expiresAt)),
      }
    : undefined;
  // When withheld even from the asked person, omit askRef so avalonAskInPlace stays a line
  // without mislabelling a person-recipient ask as ownerLevel.
  if (ask.recipient !== "owner_level" && ask.personId === viewerPersonId) {
    return { body };
  }
  return {
    body,
    askRef:
      ask.recipient === "owner_level"
        ? {
            askId: ask.askId,
            personId: ask.personId,
            ownerLevel: true as const,
            ...(ended === undefined ? {} : { ended }),
            ...(sent === undefined ? {} : { asked: sent.asked }),
          }
        : {
            askId: ask.askId,
            personId: ask.personId,
            ...(ended === undefined ? {} : { ended }),
          },
  };
};

const loadPlansByWidget = Effect.fn("AvalonPrivateCards.loadPlans")(function* (
  orgId: AvalonOrgId,
  widgetIds: ReadonlyArray<AvalonWidgetId>,
) {
  const map = new Map<AvalonWidgetId, Array<CardPlan>>();
  if (widgetIds.length === 0) return map;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ widgetId: AvalonWidgetId; planJson: string }>`
    SELECT widget_id AS "widgetId", plan_json AS "planJson"
    FROM avalon_card_plans
    WHERE org_id = ${orgId} AND widget_id IN ${sql.in(widgetIds)}
    ORDER BY widget_id, option_id`;
  for (const row of rows) {
    const parsed = decodePlanJson(row.planJson);
    if (Option.isNone(parsed)) continue;
    const list = map.get(row.widgetId);
    if (list === undefined) map.set(row.widgetId, [parsed.value]);
    else list.push(parsed.value);
  }
  return map;
});

/**
 * Whose a person's own mailbox's mail card is, from its connection: cards drawn before they
 * carried `addressedTo` have only that. Asks in `avalon_asks` always carried it.
 */
const mailboxOwners = Effect.fn("AvalonPrivateCards.mailboxOwners")(function* (
  orgId: AvalonOrgId,
  widgetIds: ReadonlyArray<AvalonWidgetId>,
) {
  const owners = new Map<AvalonWidgetId, AvalonPersonId>();
  if (widgetIds.length === 0) return owners;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ widgetId: AvalonWidgetId; personId: AvalonPersonId }>`
    SELECT k.widget_id AS "widgetId", c.person_id AS "personId"
    FROM avalon_connection_asks k JOIN avalon_connections c ON c.org_id = k.org_id
      AND c.connection_id = k.connection_id
    WHERE k.org_id = ${orgId} AND k.widget_id IN ${sql.in(widgetIds)}
      AND c.person_id IS NOT NULL`;
  for (const row of rows) owners.set(row.widgetId, row.personId);
  return owners;
});

const cardAddressee = (
  card: ChoiceCard,
  mailboxOwner: AvalonPersonId | undefined,
): ChoiceCard["addressedTo"] =>
  card.addressedTo ??
  (card.send === undefined || mailboxOwner === undefined
    ? undefined
    : { kind: "person", personId: mailboxOwner });

/**
 * Whether `personId` may tap this send card: not when the card or its mailbox is someone else's,
 * so an owner reading a teammate's mail card never confirms it, however old the card.
 */
export const sendTapRefused = Effect.fn("AvalonPrivateCards.sendTapRefused")(function* (
  orgId: AvalonOrgId,
  widgetId: AvalonWidgetId,
  card: ChoiceCard,
  personId: AvalonPersonId,
) {
  if (card.send === undefined) return false;
  const owner = (yield* mailboxOwners(orgId, [widgetId])).get(widgetId);
  return [card.addressedTo, cardAddressee(card, owner)].some(
    (to) => to?.kind === "person" && to.personId !== personId,
  );
});

const loadAsksByWidget = Effect.fn("AvalonPrivateCards.loadAsks")(function* (
  orgId: AvalonOrgId,
  widgetIds: ReadonlyArray<AvalonWidgetId>,
) {
  const map = new Map<AvalonWidgetId, AskRowMeta>();
  if (widgetIds.length === 0) return map;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<AskRowMeta>`
    SELECT ask_id AS "askId", widget_id AS "widgetId", recipient, person_id AS "personId",
      agent_name AS "agentName", person_name AS "personName", about_json AS "aboutJson",
      ending, ended_at AS "endedAt", expires_at AS "expiresAt"
    FROM avalon_asks
    WHERE org_id = ${orgId} AND widget_id IN ${sql.in(widgetIds)}`;
  for (const row of rows) map.set(row.widgetId, row);
  return map;
});

/**
 * Everyone below owner level who reads a shared turn in this chat: its active members, and for a
 * task chat everyone who can see the task plus `LATER_TEAMMATE`, since anyone put on the task later
 * reads its chat from the start and talks to the same thread. They are on the task (`onRecord`).
 */
const nonOwnerReaders = Effect.fn("AvalonPrivateCards.nonOwnerReaders")(function* (
  orgId: AvalonOrgId,
  chatId: AvalonChatId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [chat] = yield* sql<{ taskRecordId: string | null }>`
    SELECT c.task_record_id AS "taskRecordId" FROM avalon_chats c
    WHERE c.org_id = ${orgId} AND c.chat_id = ${chatId} LIMIT 1`;
  const rows = yield* sql<{ personId: AvalonPersonId; member: number }>`
    SELECT p.person_id AS "personId", EXISTS (SELECT 1 FROM avalon_chat_members m
        WHERE m.org_id = p.org_id AND m.chat_id = ${chatId} AND m.principal_kind = 'person'
          AND m.person_id = p.person_id AND m.left_at IS NULL) AS member
    FROM avalon_people p
    WHERE p.org_id = ${orgId} AND p.removed_at IS NULL AND NOT ${sql.literal(isOwnerLevelSql("p"))}
    ORDER BY p.person_id`;
  const onRecord = chat?.taskRecordId ?? undefined;
  const people: Array<AvalonPersonId> = [];
  for (const row of rows) {
    if (
      row.member === 1 ||
      (onRecord !== undefined &&
        (yield* actorCanSeeChat({ _tag: "person", orgId, personId: row.personId }, chatId)))
    )
      people.push(row.personId);
  }
  if (onRecord !== undefined) people.push(LATER_TEAMMATE);
  return { people, onRecord };
});

/**
 * Whether a choice card can be read by every reader of a chat's turn audience (used by `outbox`,
 * `askTurnText`, `openAskLines`, and shared-turn chat reads). Checks current chat sharing and
 * non-owner visibility so an owners-only or priced card never leaks into a shared room turn.
 */
export const canChatAudienceReadWidget = Effect.fn("AvalonPrivateCards.canChatAudienceReadWidget")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly chatId: AvalonChatId;
    readonly widgetId: AvalonWidgetId;
    readonly ask?: Pick<AskRowMeta, "recipient" | "personId" | "aboutJson"> | undefined;
  }) {
    const sql = yield* SqlClient.SqlClient;
    const [chat] = yield* sql<{ kind: string }>`
      SELECT kind FROM avalon_chats
      WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId} LIMIT 1`;
    if (chat === undefined) return false;
    if (chat.kind === "direct") {
      const [member] = yield* sql<{ personId: AvalonPersonId }>`
        SELECT person_id AS "personId" FROM avalon_chat_members
        WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
          AND principal_kind = 'person' AND left_at IS NULL
        ORDER BY member_id LIMIT 1`;
      if (member === undefined) return false;
      if (input.ask?.recipient === "owner_level") {
        return yield* ownerLevel(input.orgId, member.personId);
      }
      const plans = (yield* loadPlansByWidget(input.orgId, [input.widgetId])).get(input.widgetId);
      // Theirs when it was put to them, and named what they could open then.
      if (
        !(yield* ownerLevel(input.orgId, member.personId)) &&
        (yield* cardNamesShut(input.orgId, member.personId, input.widgetId))
      )
        return false;
      if (
        isSpaceCard(plans ?? []) &&
        !(yield* canPersonReadChoiceWidget(input.orgId, member.personId, input.widgetId))
      )
        return false;
      if (input.ask?.recipient === "person") {
        if (member.personId !== input.ask.personId) return false;
        const thing = cardHandover(plans ?? []);
        return thing === undefined || (yield* holds(input.orgId, member.personId, thing));
      }
      return true;
    }
    const shared = yield* chatShared(sql, { orgId: input.orgId, chatId: input.chatId });
    if (!shared) return true;
    const [widgetRow] = yield* sql<{ stateJson: string; seq: number; floor: number | null }>`
      SELECT w.state_json AS "stateJson", avalon_messages.seq,
        ${historyFloor(sql, input.orgId, input.chatId)} AS floor
      FROM avalon_widgets w
      JOIN avalon_messages ON avalon_messages.org_id = w.org_id AND avalon_messages.message_id = w.message_id
      WHERE w.org_id = ${input.orgId} AND w.chat_id = ${input.chatId}
        AND w.widget_id = ${input.widgetId} AND w.type = 'choice' LIMIT 1`;
    if (widgetRow === undefined || widgetRow.floor === null || widgetRow.seq < widgetRow.floor)
      return false;
    const parsed = decodeChoiceJson(widgetRow.stateJson);
    if (Option.isNone(parsed)) return false;
    const card = parsed.value;
    const plans =
      (yield* loadPlansByWidget(input.orgId, [input.widgetId])).get(input.widgetId) ?? [];
    if (isOwnerOnlyCard(card, input.ask, plans) && cardHandover(plans) === undefined) return false;
    const { people, onRecord } = yield* nonOwnerReaders(input.orgId, input.chatId);
    for (const personId of people) {
      const readable = yield* canPersonReadCard({
        orgId: input.orgId,
        personId,
        isOwner: false,
        card,
        widgetId: input.widgetId,
        ask: input.ask,
        plans,
        onRecord,
      });
      if (!readable) return false;
    }
    return true;
  },
);

// Cards only an owner can answer, whatever is handed over: a holder shown one could not act on it.
const OWNER_ONLY_OPEN_CARD_TYPES = new Set([
  "approval",
  "owner_check",
  "mail_rule",
  "statement_review",
  "statement_password",
  "bill_batch",
  "money_in_check",
  "memory_changes",
]);
export const OPEN_CARD_HANDOVERS: ReadonlyMap<string, AvalonHandoverThing> = new Map([
  ["country", "company"],
  ["host_trouble", "company"],
]);

// Cards whose title any reader of the chat may see, record and title checks aside; any other
// kind, including one added later, shows only a placeholder.
const ORDINARY_OPEN_CARD_TYPES = new Set([
  "task",
  "deferral",
  "reminder",
  "scheduled_task",
  AVALON_DOC_CARD,
  "chart",
  "visual",
]);

const decodeOpenCardMeta = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      key: Schema.optionalKey(Schema.String),
      recordId: Schema.optionalKey(Schema.String),
    }),
  ),
);

/**
 * Decides per open card whether a chat's turn audience may read its title, reusing the same
 * person-level visibility rules (`canChatAudienceReadWidget`, `sensitiveDocs`, `openToAll`,
 * `unreadableBy`, `chatShared`).
 */
export const canChatAudienceReadOpenCard = Effect.fn(
  "AvalonPrivateCards.canChatAudienceReadOpenCard",
)(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly chatId: AvalonChatId;
  readonly widgetId: AvalonWidgetId;
  readonly type: string;
  readonly title: string;
  readonly stateJson: string;
  readonly ask?: Pick<AskRowMeta, "recipient" | "personId" | "aboutJson"> | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  if (input.type === "choice") {
    const readable = yield* canChatAudienceReadWidget({
      orgId: input.orgId,
      chatId: input.chatId,
      widgetId: input.widgetId,
      ask: input.ask,
    });
    if (readable) return "readable" as const;
    return input.ask?.recipient === "owner_level" ? ("owner_only" as const) : ("other" as const);
  }
  const shared = yield* chatShared(sql, { orgId: input.orgId, chatId: input.chatId });
  if (!shared) return "readable" as const;
  if (input.type === "mail_rule") {
    // A teammate's own rule card, in their own chat, is theirs to answer (`mailRuleTap`).
    const plans = (yield* loadPlansByWidget(input.orgId, [input.widgetId])).get(input.widgetId);
    const asker = plans?.find((plan) => plan.kind === "mail_rule")?.personId;
    const { people } = yield* nonOwnerReaders(input.orgId, input.chatId);
    if (asker !== undefined && people.every((person) => person === asker))
      return "readable" as const;
  }
  if (OWNER_ONLY_OPEN_CARD_TYPES.has(input.type)) {
    return "owner_only" as const;
  }
  const thing = OPEN_CARD_HANDOVERS.get(input.type);
  if (thing !== undefined) {
    const { people } = yield* nonOwnerReaders(input.orgId, input.chatId);
    const allowed = yield* holders(input.orgId, thing);
    return people.length > 0 && people.every((person) => allowed.has(person))
      ? ("readable" as const)
      : ("owner_only" as const);
  }
  if (!ORDINARY_OPEN_CARD_TYPES.has(input.type)) return "other" as const;
  const meta = Option.getOrUndefined(decodeOpenCardMeta(input.stateJson));
  if (input.type === AVALON_DOC_CARD) {
    if (meta?.key === undefined) return "other" as const;
    if ((yield* sensitiveDocs(input.orgId, [meta.key])).size > 0) return "other" as const;
  }
  const { people, onRecord } = yield* nonOwnerReaders(input.orgId, input.chatId);
  const title = withoutRecordId(input.title, onRecord);
  for (const personId of people) {
    if (meta?.recordId !== undefined && meta.recordId !== onRecord) {
      if (!(yield* openToAll(input.orgId, [personId], meta.recordId))) return "other" as const;
    }
    if ((yield* unreadableBy(input.orgId, personId, title)) !== undefined) return "other" as const;
  }
  return "readable" as const;
});

/** Whether `personId` may currently read a stored choice widget (ask or pre-ask card). */
export const canPersonReadChoiceWidget = Effect.fn("AvalonPrivateCards.canPersonReadChoiceWidget")(
  function* (orgId: AvalonOrgId, personId: AvalonPersonId, widgetId: AvalonWidgetId) {
    const isOwner = yield* ownerLevel(orgId, personId);
    if (isOwner) return true;
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{
      chatId: AvalonChatId;
      messageId: string;
      type: string;
      stateJson: string;
      taskRecordId: string | null;
    }>`SELECT w.chat_id AS "chatId", w.message_id AS "messageId", w.type,
        w.state_json AS "stateJson", c.task_record_id AS "taskRecordId"
      FROM avalon_widgets w
      JOIN avalon_chats c ON c.org_id = w.org_id AND c.chat_id = w.chat_id
      WHERE w.org_id = ${orgId} AND w.widget_id = ${widgetId}
      LIMIT 1`;
    if (row === undefined) return false;
    const member = yield* readableMemberForPerson(orgId, personId, row.chatId);
    const predicate = Option.isSome(member)
      ? readableBy(sql, orgId, member.value.memberId)
      : row.taskRecordId !== null &&
          (yield* actorCanSeeChat({ _tag: "person", orgId, personId }, row.chatId))
        ? readableFrom(sql, orgId, taskViewerFloor(sql, orgId, row.chatId, personId))
        : undefined;
    if (predicate === undefined) return false;
    const [visible] = yield* sql<{ ok: number }>`SELECT 1 AS ok FROM avalon_messages
      WHERE avalon_messages.org_id = ${orgId} AND avalon_messages.chat_id = ${row.chatId}
        AND avalon_messages.message_id = ${row.messageId}
        AND ${predicate}
      LIMIT 1`;
    if (visible === undefined) return false;
    if (row.type !== "choice") return true;
    const parsed = decodeChoiceJson(row.stateJson);
    if (Option.isNone(parsed)) return false;
    const ask = (yield* loadAsksByWidget(orgId, [widgetId])).get(widgetId);
    const plans = (yield* loadPlansByWidget(orgId, [widgetId])).get(widgetId) ?? [];
    return yield* canPersonReadCard({
      orgId,
      personId,
      isOwner: false,
      card: parsed.value,
      widgetId,
      ask,
      plans,
    });
  },
);

const isSpaceCard = (plans: ReadonlyArray<CardPlan>) =>
  plans.some((plan) => plan.kind === "space_act" || plan.kind === "space_import");

/** Of these cards, the ones for a Space that this person may not read now, whoever's list they are on. */
export const hiddenSpaceCards = Effect.fn("AvalonPrivateCards.hiddenSpaceCards")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  widgetIds: ReadonlyArray<AvalonWidgetId>,
) {
  if (widgetIds.length === 0) return new Set<AvalonWidgetId>();
  const cards = [...(yield* loadPlansByWidget(orgId, [...new Set(widgetIds)]))].flatMap(
    ([id, plans]) => (isSpaceCard(plans) ? [id] : []),
  );
  return new Set(cards).difference(yield* readableChoiceWidgetIds(orgId, personId, cards));
});

/** Batched read-time check for which stored choice widgets `personId` may currently read. */
export const readableChoiceWidgetIds = Effect.fn("AvalonPrivateCards.readableChoiceWidgetIds")(
  function* (
    orgId: AvalonOrgId,
    personId: AvalonPersonId,
    widgetIds: ReadonlyArray<AvalonWidgetId>,
  ) {
    const allowed = new Set<AvalonWidgetId>();
    if (widgetIds.length === 0) return allowed;
    const isOwner = yield* ownerLevel(orgId, personId);
    if (isOwner) {
      for (const id of widgetIds) allowed.add(id);
      return allowed;
    }
    const uniqueIds = [...new Set(widgetIds)];
    const sql = yield* SqlClient.SqlClient;
    const candidates = yield* sql<{
      widgetId: AvalonWidgetId;
      chatId: AvalonChatId;
      messageId: string;
      type: string;
      stateJson: string;
      taskRecordId: string | null;
    }>`SELECT w.widget_id AS "widgetId", w.chat_id AS "chatId", w.message_id AS "messageId",
        w.type, w.state_json AS "stateJson", c.task_record_id AS "taskRecordId"
      FROM avalon_widgets w
      JOIN avalon_chats c ON c.org_id = w.org_id AND c.chat_id = w.chat_id
      WHERE w.org_id = ${orgId} AND w.widget_id IN ${sql.in(uniqueIds)}`;
    const byChat = new Map<
      AvalonChatId,
      { taskRecordId: string | null; rows: Array<(typeof candidates)[number]> }
    >();
    for (const row of candidates) {
      const entry = byChat.get(row.chatId) ?? { taskRecordId: row.taskRecordId, rows: [] };
      entry.rows.push(row);
      byChat.set(row.chatId, entry);
    }
    const rows: Array<(typeof candidates)[number]> = [];
    for (const [chatId, { taskRecordId, rows: chatRows }] of byChat) {
      const member = yield* readableMemberForPerson(orgId, personId, chatId);
      const predicate = Option.isSome(member)
        ? readableBy(sql, orgId, member.value.memberId)
        : taskRecordId !== null &&
            (yield* actorCanSeeChat({ _tag: "person", orgId, personId }, chatId))
          ? readableFrom(sql, orgId, taskViewerFloor(sql, orgId, chatId, personId))
          : undefined;
      if (predicate === undefined) continue;
      const visibleMsgs = new Set(
        (yield* sql<{ messageId: string }>`SELECT avalon_messages.message_id AS "messageId"
            FROM avalon_messages
            WHERE avalon_messages.org_id = ${orgId} AND avalon_messages.chat_id = ${chatId}
              AND avalon_messages.message_id IN ${sql.in(chatRows.map((row) => row.messageId))}
              AND ${predicate}`).map((row) => row.messageId),
      );
      for (const row of chatRows) if (visibleMsgs.has(row.messageId)) rows.push(row);
    }
    const byId = new Map(rows.map((row) => [row.widgetId, row]));
    const choiceIds = rows.filter((row) => row.type === "choice").map((row) => row.widgetId);
    const [asks, plansByWidget] =
      choiceIds.length === 0
        ? [new Map<AvalonWidgetId, AskRowMeta>(), new Map<AvalonWidgetId, Array<CardPlan>>()]
        : yield* Effect.all([
            loadAsksByWidget(orgId, choiceIds),
            loadPlansByWidget(orgId, choiceIds),
          ]);
    for (const widgetId of uniqueIds) {
      const row = byId.get(widgetId);
      if (row === undefined) continue;
      if (row.type !== "choice") {
        allowed.add(widgetId);
        continue;
      }
      const parsed = decodeChoiceJson(row.stateJson);
      if (Option.isNone(parsed)) continue;
      const readable = yield* canPersonReadCard({
        orgId,
        personId,
        isOwner: false,
        card: parsed.value,
        widgetId,
        ask: asks.get(widgetId),
        plans: plansByWidget.get(widgetId) ?? [],
      });
      if (readable) allowed.add(widgetId);
    }
    return allowed;
  },
);

/**
 * Messages and choice cards as `viewer` may read them right now, decided from current role and
 * existing visibility rules (`ownerLevel`, `unreadableBy`, `openToAll`, `chatShared`). Withheld
 * cards become figure-free system notices for that reader and their tap records are omitted.
 */
export const cardsForViewer = Effect.fn("AvalonPrivateCards.forViewer")(function* (
  orgId: AvalonOrgId,
  viewer: { readonly personId: AvalonPersonId } | { readonly sharedTurn: boolean },
  page: {
    readonly messages: ReadonlyArray<AvalonMessage>;
    readonly widgets: ReadonlyArray<AvalonWidget>;
  },
) {
  const widgetMap = new Map<
    AvalonWidgetId,
    { readonly chatId: AvalonChatId; readonly card: ChoiceCard }
  >();
  const missingIds = new Set<AvalonWidgetId>();
  for (const widget of page.widgets) {
    if (widget.type !== "choice") continue;
    const parsed = decodeChoiceCard(widget.state);
    if (Option.isSome(parsed))
      widgetMap.set(widget.widgetId, { chatId: widget.chatId, card: parsed.value });
  }
  for (const message of page.messages) {
    if (message.widgetId !== null && !widgetMap.has(message.widgetId)) {
      missingIds.add(message.widgetId);
    }
  }
  if (missingIds.size > 0) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ widgetId: AvalonWidgetId; chatId: AvalonChatId; stateJson: string }>`
      SELECT widget_id AS "widgetId", chat_id AS "chatId", state_json AS "stateJson"
      FROM avalon_widgets
      WHERE org_id = ${orgId} AND type = 'choice' AND widget_id IN ${sql.in([...missingIds])}`;
    for (const row of rows) {
      const parsed = decodeChoiceJson(row.stateJson);
      if (Option.isSome(parsed))
        widgetMap.set(row.widgetId, { chatId: row.chatId, card: parsed.value });
    }
  }
  if (widgetMap.size === 0) return page;
  const widgetIds = [...widgetMap.keys()];
  const asksByWidget = yield* loadAsksByWidget(orgId, widgetIds);
  const owners = yield* mailboxOwners(orgId, widgetIds);
  // A mail card drawn before cards carried `addressedTo` takes it from its mailbox, so clients
  // show whose it is.
  const addressed = {
    ...page,
    widgets: page.widgets.map((widget) => {
      const card = widgetMap.get(widget.widgetId)?.card;
      const to = card === undefined ? undefined : cardAddressee(card, owners.get(widget.widgetId));
      return card?.addressedTo !== undefined ||
        to === undefined ||
        typeof widget.state !== "object" ||
        widget.state === null
        ? widget
        : { ...widget, state: { ...widget.state, addressedTo: to } };
    }),
  };
  if ("sharedTurn" in viewer && !viewer.sharedTurn) return addressed;

  const plansByWidget = yield* loadPlansByWidget(orgId, widgetIds);
  const isOwner = "personId" in viewer ? yield* ownerLevel(orgId, viewer.personId) : false;

  const withheld = new Map<
    AvalonWidgetId,
    { readonly body: string; readonly askRef?: AvalonMessage["askRef"] }
  >();
  for (const [widgetId, { chatId, card }] of widgetMap) {
    const ask = asksByWidget.get(widgetId);
    const plans = plansByWidget.get(widgetId) ?? [];
    const readable =
      "personId" in viewer
        ? yield* canPersonReadCard({
            orgId,
            personId: viewer.personId,
            isOwner,
            card,
            widgetId,
            ask,
            plans,
          })
        : yield* canChatAudienceReadWidget({
            orgId,
            chatId,
            widgetId,
            ask,
          });
    if (!readable) {
      withheld.set(
        widgetId,
        withheldNotice(card, ask, plans, "personId" in viewer ? viewer.personId : undefined),
      );
    }
  }
  if (withheld.size === 0) return addressed;

  return {
    widgets: addressed.widgets.filter((widget) => !withheld.has(widget.widgetId)),
    messages: page.messages.flatMap((message): ReadonlyArray<AvalonMessage> => {
      if (message.widgetId === null) return [message];
      const notice = withheld.get(message.widgetId);
      if (notice === undefined) return [message];
      if (message.kind === "widget_action") return [];
      const {
        attachments: _a,
        refs: _r,
        fileRefs: _f,
        embeds: _e,
        links: _l,
        askRef: _ar,
        ...rest
      } = message;
      return [
        {
          ...rest,
          author: { _tag: "system" },
          kind: "system",
          widgetId: null,
          body: notice.body,
          ...(notice.askRef === undefined ? {} : { askRef: notice.askRef }),
        },
      ];
    }),
  };
});
