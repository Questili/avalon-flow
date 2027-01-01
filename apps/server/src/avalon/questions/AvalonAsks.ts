import { sha256Hex } from "../shortHash.ts";
import { capText } from "../text.ts";
import {
  AVALON_ASK_BLOCKS_VERSION,
  AvalonAskBlocks,
  decodeAvalonAskBlocks,
  type AvalonAskButton,
  type AvalonAskSubmit,
} from "@t3tools/contracts/avalonAsk";
import {
  AVALON_CHOICE_DISMISS_ACTION,
  type AvalonAskId,
  AvalonChatError,
  AvalonChatId,
  AvalonChoiceCardState,
  AvalonMemberId,
  AvalonMessageId,
  AvalonPersonId,
  AvalonWaitingId,
  type AvalonAgentId,
  type AvalonAttachment,
  type AvalonChoiceOutcome,
  type AvalonOrgId,
  type AvalonSendTry,
  type AvalonWakeupId,
  type AvalonWidget,
  type AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import type { AvalonHandoverThing } from "@t3tools/contracts/avalonHandovers";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { IsoDateTime, ThreadId } from "@t3tools/contracts/baseSchemas";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { tapper } from "../work/keyCall.ts";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

// oxlint-disable-next-line effecttsgo/node-builtin-import -- Pure content fingerprint.
import * as NodeCrypto from "node:crypto";

import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import { AvalonAttachmentStore } from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { actorCanSeeChat } from "../chat/memberAccess.ts";
import {
  canChatAudienceReadWidget,
  canPersonReadCard,
  canPersonReadChoiceWidget,
  hiddenChoiceCards,
  sendAskLine,
} from "../chat/privateCards.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { AvalonChatService, type ServiceError } from "../chat/AvalonChatServiceKey.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { connectionAskForHolders } from "../connections/ConnectionRows.ts";
import { confinedAsker, markPrivate, privateTo } from "../connections/privateTurn.ts";
import * as Operations from "../operations/Operations.ts";
import { DAY_MS, WEEK_MS } from "../durations.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import * as LeadAccess from "../lead/LeadAccess.ts";
import {
  confirmerLane,
  heldCallIn,
  heldCallOutcome,
  heldCallText,
  mailOutcome,
} from "../lead/cardTapDeliveries.ts";
import { hashedEventId } from "../lead/eventIds.ts";
import { mayReadChat } from "../lead/Audience.ts";
import { OUTSIDE_ASK, outsideStamp, stampEvent, storedStamp } from "../lead/OutsideContent.ts";
import { outsideBar } from "../lead/ownFiles.ts";
import { RELAY_CARD } from "../lead/relayCard.ts";
import { HANDOVER_CARD } from "../people/handoverCard.ts";
import { REFUSAL_WORDS } from "../refusalWords.ts";
import { answerFromWords } from "./answerFromWords.ts";
import { isOwnerLevelSql, ownerLevel, ownsAgent } from "../people/AvalonAccess.ts";
import { holders, holds } from "../people/handoverRows.ts";
import { personHoldNow } from "../triggers/quietHold.ts";
import { hoursStartAfter } from "../triggers/quietHours.ts";
import {
  ASK_ACTIONS,
  cardHandover,
  plansOf,
  isMailAskPlan,
  isMailPlan,
  isMoneyAskPlan,
  isStalePlan,
  planFor,
  sealPlans,
  CardPlan,
} from "../widgets/cardPlans.ts";
import { choiceCardState, type AskInput } from "../widgets/choiceCard.ts";
import { unreadableBy } from "../work/teamView.ts";
import { cardForReaders, fieldsAsked, keepCardNames } from "../chat/refNames.ts";
import { type ToldTurn, turnWords } from "../chat/turnWords.ts";
import { chatPeople } from "../files/chatFiles.ts";
import { turnThreadFor } from "../lead/turnThread.ts";
import { closedSinceAsked, currentRecordId } from "../spaceEngine/service/chatRefs.ts";
import { personClock, personOfChat } from "./openQuestions.ts";

export type Recipient =
  | AvalonPersonId
  | { readonly level: "owner" }
  | { readonly holders: AvalonHandoverThing };
type Ending = "answered" | "withdrawn" | "replaced" | "expired" | "moot";
/**
 * How an ask ended, as its readers are told: a stored ending, or `stale`, a tap whose record
 * changed before it ran, so nothing was done. Stored as `moot`; told apart everywhere else.
 */
type Told = Ending | "stale";
/** An Undo of a dismissal works until the ask would have expired, or its agent may ask it again. */
const undoUntil = (row: AskRow, dismissedAt: number) =>
  Math.min(row.expiresAt, dismissedAt + WEEK_MS);
const storedEnding = (ending: Told): Ending => (ending === "stale" ? "moot" : ending);
const STALE_WORDS = "nothing was done: it changed before the tap";
type CardContent = Pick<AskInput, "question" | "detail" | "options"> & {
  readonly blocks?: AvalonAskBlocks;
  readonly plans?: ReadonlyArray<
    { readonly plan: CardPlan; readonly label: string; readonly line: string } | undefined
  >;
  readonly extras?: Pick<
    AskInput,
    "image" | "send" | "askedBy" | "whileOpen" | "draft" | "draftDoc"
  >;
};
type AgentSource = {
  readonly source: "agent";
  readonly wakeupId: AvalonWakeupId;
  /** Shown above the card, as copies of its own: a stored file belongs to one message. */
  readonly files?: ReadonlyArray<AvalonAttachment>;
  readonly toolInput?: unknown;
};
type Open = {
  readonly orgId: AvalonOrgId;
  /** The agent that asks, or, on a card Avalon asks for itself, the agent whose chat it is in. */
  readonly agentId: AvalonAgentId;
  readonly to: Recipient;
  readonly about: ReadonlyArray<string>;
  readonly dueAt?: number;
  readonly clientId: string;
} & (
  | (AgentSource & {
      readonly askerChatId: AvalonChatId;
      readonly render?: never;
    } & CardContent)
  | ({
      readonly source: "host";
      readonly wakeupId?: never;
      readonly toolInput?: never;
      /**
       * The chat an agent asked from. Without one Avalon asks for itself: no agent asked, so none is
       * woken by the card and no agent's tools can find, replace, close or answer it.
       */
      readonly askerChatId?: AvalonChatId;
      /**
       * The outside stamp of the turn that raised the card, when one did: every turn the ask's
       * endings wake carries it, so its continuation runs as confined as that turn was.
       */
      readonly outside?: string;
      /**
       * A send card for the exact call a person in the asking chat asked for: after outside text it
       * still goes up to whoever confirms it, who sees what was read and that nothing ran.
       */
      readonly askedFor?: true;
      /** When it stops taking answers, if not due + 7 days. */
      readonly expiresAt?: number;
      /** Trusted server renderer: no turn payload may be captured here. */
      readonly render: () => CardContent;
    } & { readonly [K in keyof CardContent]?: never })
);
type Answer = AvalonAskSubmit & {
  readonly orgId: AvalonOrgId;
  readonly askId: AvalonAskId;
  readonly personId: AvalonPersonId;
} & (
    | {
        readonly via: "tap";
        readonly revision: number;
        readonly clientActionId: string;
        readonly dismiss?: true;
        /** The one value the client checked before the tap (the sent-mail tick): its action's alone. */
        readonly checkedSent?: AvalonSendTry;
        readonly run: (
          plan: CardPlan,
          checkedSent: AvalonSendTry | undefined,
        ) => Effect.Effect<AvalonChoiceOutcome, ServiceError>;
        /** In the tap's transaction, for a plain answer that is a decision to remember. */
        readonly decided?: (option: {
          readonly label: string;
          readonly outsideSource?: string;
        }) => Effect.Effect<void, ServiceError>;
      }
    | {
        readonly via: "words";
        readonly agentId: AvalonAgentId;
        readonly wakeupId: string;
        readonly words: string;
      }
  );
export type MootInput = {
  readonly orgId: AvalonOrgId;
  readonly reason:
    | {
        readonly kind: "record";
        readonly key: string;
        readonly state: string;
        readonly text?: string;
        /** Only what was asked by then. */
        readonly before?: number;
      }
    | { readonly kind: "person_removed"; readonly personId: AvalonPersonId }
    | { readonly kind: "agent_retired"; readonly agentId: AvalonAgentId }
    | { readonly kind: "chat_cleared"; readonly chatId: AvalonChatId };
};
type AskRow = {
  orgId: AvalonOrgId;
  /** Who made it: an agent's tool, the host for an agent, or Avalon for itself (`avalon`). */
  source: "agent" | "host" | typeof STORED_ID.self;
  clientId: string;
  askId: AvalonAskId;
  agentId: AvalonAgentId;
  askerChatId: AvalonChatId;
  personId: AvalonPersonId;
  recipient: "person" | "owner_level";
  handover: AvalonHandoverThing | null;
  chatId: AvalonChatId;
  widgetId: AvalonWidgetId;
  aboutJson: string;
  question: string;
  dueAt: number;
  expiresAt: number;
  askedAt: number;
  agentName: string;
  personName: string;
  chatName: string;
  buttons: string;
  protected: 0 | 1;
  ending: Ending | null;
  answer: string | null;
  clientActionId: string | null;
};
const columns = `org_id AS "orgId", json_extract(request_key, '$[0]') AS source,
  json_extract(request_key, '$[2]') AS "clientId", ask_id AS "askId", agent_id AS "agentId",
  asker_chat_id AS "askerChatId", person_id AS "personId", recipient, json_extract(request_key, '$[4]') AS handover, chat_id AS "chatId",
  widget_id AS "widgetId", about_json AS "aboutJson", question, due_at AS "dueAt", expires_at AS "expiresAt",
  asked_at AS "askedAt", agent_name AS "agentName", person_name AS "personName",
  chat_name AS "chatName", buttons_json AS buttons, protected, ending, answer_json AS answer,
  client_action_id AS "clientActionId"`;

const notFound = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow record not found.",
});
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const notAllowed = new AvalonChatError({
  reason: "not_allowed",
  message: "This question is not for you.",
});
/** An Undo of a dismissal once the question no longer needs an answer. */
export const SETTLED_SINCE = invalid(
  "That question was settled another way since, so it can't be opened again.",
);
/** An Undo of a dismissal whose agent put the same question on a newer card. */
const ASKED_AGAIN = invalid("This was asked again since, so the older one can't be opened again.");
/** An Undo of a dismissal whose agent was retired. */
export const AGENT_GONE = invalid(
  "The agent that asked this is gone, so it can't be opened again.",
);
const notSaid = new AvalonChatError({
  reason: "not_allowed",
  message: "They haven't answered this in words here. Leave its card for their tap.",
});
const unreadableAsk = new AvalonChatError({
  reason: "not_allowed",
  message: REFUSAL_WORDS.askUnreadable,
});
const changed = new AvalonChatError({
  reason: "widget_changed",
  message: REFUSAL_WORDS.cardChanged,
});
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
/** A tap or revise from a revision the host has since replaced. */
const revisedSince = new AvalonChatError({
  reason: "widget_changed",
  message: "This card changed. Look again.",
});
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const day = (ms: number) => iso(ms).slice(0, 10);
const decodeChatId = Schema.decodeEffect(AvalonChatId);
const decodeWaitingId = Schema.decodeEffect(AvalonWaitingId);
const decodeMemberId = Schema.decodeEffect(AvalonMemberId);
const decodeIsoDateTime = Schema.decodeEffect(IsoDateTime);
const decodeCard = Schema.decodeUnknownEffect(AvalonChoiceCardState);
const decodeBlocks = Schema.decodeUnknownEffect(AvalonAskBlocks);
const wordsOnly = (blocks: AvalonAskBlocks) =>
  blocks.wordsOnly === true &&
  blocks.ask.length === 1 &&
  blocks.ask[0]?.type === "words" &&
  blocks.buttons.length === 1 &&
  blocks.buttons[0]?.does === "submit";
const buttonsShown = (state: AvalonChoiceCardState, blocks: AvalonAskBlocks) =>
  (wordsOnly(blocks) ? blocks.buttons : state.options).map((one) => one.label);
const StringList = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeStrings = Schema.decodeUnknownEffect(StringList);
const encodeStrings = Schema.encodeEffect(StringList);
const StoredAnswer = Schema.Struct({
  personId: AvalonPersonId,
  name: Schema.String,
  codingAgent: Schema.optionalKey(Schema.Literal(true)),
  button: Schema.String,
  dismissed: Schema.optionalKey(Schema.Literal(true)),
  words: Schema.optionalKey(Schema.String),
  values: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  attachmentId: Schema.optionalKey(Schema.String),
  outcome: Schema.optionalKey(Schema.String),
});
/** What the person typed on the card: their words, else the values they filled in. */
const answerTyped = (answer: {
  readonly words?: string | undefined;
  readonly values?: Readonly<Record<string, string>> | undefined;
}) =>
  answer.words?.trim() ||
  Object.values(answer.values ?? {})
    .map((value) => value.trim())
    .filter(Boolean)
    .join(", ");
/**
 * The person's words, else the fields as "Label: value" in the card's order, else the option's
 * label, then what was typed. Private values never come here: they go through request_secret.
 */
export const answerLine = (
  answer: {
    readonly words?: string | undefined;
    readonly values?: Readonly<Record<string, string>> | undefined;
    readonly button?: string | undefined;
  },
  blocks: AvalonAskBlocks | null,
) => {
  const words = answer.words?.trim();
  if (words) return words;
  const fields = (blocks?.ask ?? []).flatMap((block) =>
    block.type === "value" && "label" in block ? [block] : [],
  );
  const filled = fields.flatMap(({ id, label }) => {
    const value = answer.values?.[id]?.trim();
    return value ? [{ label, value }] : [];
  });
  const line =
    fields.length === 1
      ? (filled[0]?.value ?? "")
      : filled.map(({ label, value }) => `${label}: ${value}`).join(" · ");
  if (line !== "" || fields.length > 0) return line;
  return answer.button?.trim() || answerTyped(answer);
};
const encodePlan = Schema.encodeEffect(CardPlan);
const AnswerJson = Schema.fromJsonString(StoredAnswer);
const encodeAnswer = Schema.encodeEffect(AnswerJson);
const decodeAnswer = Schema.decodeUnknownEffect(AnswerJson);
const privateStampKey = (key: string) => "ask-private:" + key;
/** Crockford's base32: no I, L, O or U to misread; 32 divides 256, so each byte maps evenly. */
const ID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ID_LENGTH = 5;

export const newAskId = (bytesOf: (length: number) => Uint8Array = NodeCrypto.randomBytes) => {
  for (;;) {
    const code = Array.from(
      bytesOf(ID_LENGTH),
      (byte) => ID_ALPHABET[byte % ID_ALPHABET.length],
    ).join("");
    if (/[A-Z]/.test(code)) return `ASK-${code}`;
  }
};

const PLAIN_APPROVED =
  /^(?:approve|approved|confirm|confirmed|yes|go ahead|ok|okay|accept|accepted)$/i;
const PLAIN_DECLINED =
  /^(?:decline|declined|reject|rejected|cancel|cancelled|no|not now|pass|deny|denied)$/i;
const PLAIN_CHANGED =
  /^(?:changes first|request changes|needs changes|revise|redraft|change|changed)$/i;

const plainOutcomeWord = (button: string) => {
  const trimmed = button.trim();
  if (PLAIN_APPROVED.test(trimmed)) return "approved" as const;
  if (PLAIN_DECLINED.test(trimmed)) return "declined" as const;
  if (PLAIN_CHANGED.test(trimmed)) return "changes requested" as const;
  return undefined;
};

/** The action catalogue imports much of Avalon, so it is read at the call: at load it is a cycle. */
const catalogue = Effect.promise(() => import("../widgets/actionCatalogue.ts"));
type EntryFor = Effect.Success<typeof catalogue>["entryFor"];
/** What an ask says it is about, as stored: a record's id, or any other key in capitals. */
const aboutName = (orgId: AvalonOrgId, said: string) =>
  Effect.map(currentRecordId(orgId, said), (id) => id ?? said.trim().toUpperCase());
const askStampKey = (askId: AvalonAskId) => `ask-source:${askId}`;
type Request = Pick<Open, "orgId" | "agentId" | "to" | "clientId"> & {
  readonly askerChatId: AvalonChatId;
};
type ToolRequest = Request & AgentSource & { readonly toolInput: unknown };
/** A card Avalon asks for itself: the host made it from no asking chat. */
const avalonOwn = (input: Open | ToolRequest) =>
  input.source === "host" && input.askerChatId === undefined;
/** Who made an ask: an agent's tool, the host for an agent, or Avalon for itself. */
const makerOf = (input: Open | ToolRequest) => (avalonOwn(input) ? STORED_ID.self : input.source);
/** Asks an agent's context lists: its own and the host's for it, never Avalon's own cards. */
const agentsOwn = `json_extract(request_key, '$[0]') IN ('agent', 'host')`;
/** Asks whose answer an agent may be woken with: its own, the host's for it, and Avalon's that tell it. */
const tellsAgent = `json_extract(request_key, '$[0]') <> '${STORED_ID.self}'`;
/** A service call waiting for Confirm: its card is often in another chat than the one that asked. */
const heldCall = `json_extract(request_key, '$[2]') GLOB '${STORED_ID.connectionAsk}*'`;
/** An access card an agent's turn put up: Avalon's own to answer, the agent's to take back. */
const accessCard = `json_extract(request_key, '$[2]') GLOB '${HANDOVER_CARD}*'`;
/** The chat an access card was asked from: the owners' card is not in it when a teammate asked. */
const accessAskedFrom = ({ clientId }: AskRow) => {
  const from = clientId.startsWith(HANDOVER_CARD) ? clientId.split(":")[1] : undefined;
  return from === undefined || from === "" ? undefined : AvalonChatId.make(from);
};
/** Asks an agent may take back: its tool's, its words waiting to go, its held calls, its access cards. */
const madeByAgent = `(json_extract(request_key, '$[0]') = 'agent'
  OR json_extract(request_key, '$[2]') GLOB '${RELAY_CARD}*' OR ${heldCall} OR ${accessCard})`;

const personName = Effect.fn("AvalonAsks.personName")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return person?.name;
});

const noLongerTheirs = new AvalonChatError({
  reason: "widget_changed",
  message: "You can no longer decide this.",
});

const mayAnswerRole = Effect.fn("AvalonAsks.mayAnswerRole")(function* (
  ask: AskRow,
  personId: AvalonPersonId,
) {
  if (ask.recipient === "person" && ask.personId !== personId) return false;
  if ((yield* personName(ask.orgId, personId)) === undefined) return false;
  if (ask.protected === 0 && ask.recipient === "person") return true;
  if (yield* ownerLevel(ask.orgId, personId)) return true;
  if (ask.handover != null) {
    if (!(yield* holders(ask.orgId, ask.handover)).has(personId)) return false;
    return (
      ask.handover !== "connections" ||
      (yield* connectionAskForHolders(ask.orgId, { widgetId: ask.widgetId }, personId))
    );
  }
  if (ask.recipient !== "person") return false;
  const thing = cardHandover([...(yield* plansOf(ask.orgId, ask.widgetId)).values()]);
  return thing !== undefined && (yield* holds(ask.orgId, personId, thing));
});

const mayAnswer = Effect.fn("AvalonAsks.mayAnswer")(function* (
  ask: AskRow,
  personId: AvalonPersonId,
) {
  if (!(yield* mayAnswerRole(ask, personId))) return false;
  if (ask.protected !== 0 || ask.recipient !== "person") return true;
  if (yield* ownerLevel(ask.orgId, personId)) return true;
  return yield* canPersonReadChoiceWidget(ask.orgId, personId, ask.widgetId);
});

/** Which of these asks the person may answer (`mayAnswer`). */
export const answerableAsks = Effect.fn("AvalonAsks.answerable")(function* (
  orgId: AvalonOrgId,
  askIds: ReadonlyArray<string>,
  personId: AvalonPersonId,
) {
  if (askIds.length === 0) return new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
    WHERE org_id = ${orgId} AND ask_id IN ${sql.in(askIds)}`;
  const may = yield* Effect.filter(rows, (row) => mayAnswer(row, personId));
  return new Set<string>(may.map((row) => row.askId));
});

/**
 * What the agent is told of its ask: its card is posted, and whether its person was off, so it
 * posted quiet. No time, and never that they saw it.
 */
const opened = Effect.fn("AvalonAsks.opened")(function* (row: AskRow) {
  const off = yield* personHoldNow(row.orgId, row.personId);
  const inGroup = (yield* personOfChat(row.orgId, row.chatId)) === undefined;
  return {
    askId: row.askId,
    where: {
      chatName: row.chatName,
      personName: row.personName,
      ownerLevel: row.recipient === "owner_level",
      inGroup,
    },
    state: off === undefined ? ("posted" as const) : ("posted_while_off" as const),
    buttons: yield* decodeStrings(row.buttons),
  };
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const hub = yield* AvalonChatHub;
  const refresh = yield* AvalonRefreshObserver;
  const queue = yield* Effect.serviceOption(AvalonEventQueue);
  const clock = yield* Clock.Clock;
  const context = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(SqlClient.SqlClient, sql),
      Effect.provideService(Clock.Clock, clock),
    );
  // As the chat service takes it: absent where no attachments directory exists.
  const store = yield* Effect.serviceOption(AvalonAttachmentStore);
  const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    context(sql.withTransaction(effect));
  const required = <A>(value: Option.Option<A>) =>
    Effect.fromOption(value).pipe(Effect.mapError(() => notFound));

  const byId = (orgId: AvalonOrgId, askId: AvalonAskId) =>
    sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks WHERE org_id = ${orgId} AND ask_id = ${askId}`;

  const findRequest = Effect.fn("AvalonAsks.findRequest")(function* (
    input: Open | ToolRequest,
    card?: CardContent,
    about: ReadonlyArray<string> = [],
  ) {
    const recipient =
      typeof input.to === "string"
        ? ["person", input.to]
        : "holders" in input.to
          ? ["holders", input.to.holders]
          : ["level", input.to.level];
    // Tool retries use decoded arguments; card callers, the whole sealed plan, not its draw-time labels.
    const content =
      input.source === "agent" && "toolInput" in input
        ? ["tool", input.toolInput]
        : [
            "card",
            [...about].sort(),
            card?.question,
            card?.options.map(({ label }) => label),
            card?.detail,
            card?.blocks?.buttons.map(({ label }) => label),
            card === undefined || card.plans === undefined
              ? undefined
              : yield* Effect.forEach(card.plans, (one) =>
                  one === undefined
                    ? Effect.succeed(null)
                    : encodePlan(one.plan).pipe(Effect.orDie),
                ),
          ];
    const hash = sha256Hex(stableStringify([input.askerChatId ?? null, recipient, content]));
    const lane = input.source === "agent" ? input.wakeupId : (input.askerChatId ?? "");
    // Keep one ask, one winner and one waiting row. Its recipient travels with its maker in
    // the request key so both waiting lists and taps can check current holders after a retry.
    const key = yield* encodeStrings([
      makerOf(input),
      lane,
      input.clientId,
      hash,
      ...(typeof input.to !== "string" && "holders" in input.to ? [input.to.holders] : []),
    ]);
    const [row] = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
      WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId} AND request_key = ${key}`;
    return { key, row };
  });

  /** A public id that says nothing of how many asks there are; `serial` stays internal. */
  const freshId = Effect.fn("AvalonAsks.freshId")(function* (orgId: AvalonOrgId) {
    for (;;) {
      const askId = newAskId();
      const [taken] =
        yield* sql`SELECT 1 FROM avalon_asks WHERE org_id = ${orgId} AND ask_id = ${askId}`;
      if (taken === undefined) return askId;
    }
  });

  const agentSource = Effect.fn("AvalonAsks.agentSource")(function* (input: Request & AgentSource) {
    const { orgId, agentId, askerChatId, wakeupId } = input;
    if (typeof wakeupId !== "string") return yield* notAllowed;
    const running = yield* sql`SELECT 1 FROM avalon_wakeups
      WHERE org_id = ${orgId} AND agent_id = ${agentId} AND wakeup_id = ${wakeupId}
        AND status = 'running'`;
    if (running.length === 0) return yield* notAllowed;
    const outside = yield* outsideStamp({ orgId, wakeupId });
    const barred = yield* outsideBar({ orgId, agentId, wakeupId });
    const privatePerson = yield* privateTo({ orgId, wakeupId });
    if (barred !== undefined || privatePerson !== null) {
      const direct = yield* personOfChat(orgId, askerChatId);
      const asker = yield* confinedAsker({ orgId, agentId, wakeupId }, direct);
      // After outside text alone: the asker, or with no asker the books holders (owners for an
      // issue); `open` posts only a money card for them outside the asking chat.
      const outsideOnly =
        privatePerson === null &&
        (typeof input.to === "string"
          ? asker === input.to
          : asker === null &&
            ("holders" in input.to ? input.to.holders === "books" : input.to.level === "owner"));
      if (
        !outsideOnly &&
        // A check-in has no asker: whose chat it runs in reads its reply anyway, unless it read
        // somebody's own mailbox.
        (typeof input.to !== "string" ||
          direct !== input.to ||
          (asker ?? (privatePerson === null ? direct : undefined)) !== direct ||
          (privatePerson !== null && privatePerson !== direct))
      )
        return yield* invalid(OUTSIDE_ASK);
    }
    return { outside, barred, privatePerson };
  });

  const retry = Effect.fn("AvalonAsks.retry")(function* (input: ToolRequest) {
    yield* agentSource(input);
    const { row } = yield* findRequest(input);
    return row === undefined ? undefined : { ...(yield* opened(row)), retry: true as const };
  }, context);

  /** `personId`'s own direct chat with the agent, made if they have none yet. */
  const ownChat = Effect.fnUntraced(function* (
    orgId: AvalonOrgId,
    agentId: AvalonAgentId,
    personId: AvalonPersonId,
    now: number,
  ) {
    const [found] = yield* sql<{ chatId: AvalonChatId }>`SELECT c.chat_id AS "chatId"
      FROM avalon_chats c
      JOIN avalon_chat_members mp ON mp.org_id = c.org_id AND mp.chat_id = c.chat_id
        AND mp.principal_kind = 'person' AND mp.person_id = ${personId}
        AND mp.left_at IS NULL
      JOIN avalon_chat_members ma ON ma.org_id = c.org_id AND ma.chat_id = c.chat_id
        AND ma.principal_kind = 'agent' AND ma.agent_id = ${agentId}
        AND ma.left_at IS NULL
      WHERE c.org_id = ${orgId} AND c.kind = 'direct' AND c.archived_at IS NULL
        AND c.direct_key = ${LeadAccess.directKey(personId, agentId)}
      LIMIT 1`;
    if (found !== undefined) return found.chatId;
    const [lead] = yield* sql<{
      ownerPersonId: AvalonPersonId;
    }>`SELECT owner_person_id AS "ownerPersonId"
      FROM avalon_agents WHERE org_id = ${orgId} AND agent_id = ${agentId} LIMIT 1`;
    const chatId = yield* decodeChatId(NodeCrypto.randomUUID()).pipe(Effect.orDie);
    const createdAt = yield* decodeIsoDateTime(iso(now)).pipe(Effect.orDie);
    const direct = yield* repo.createChat({
      orgId,
      chatId,
      kind: "direct",
      directKey: LeadAccess.directKey(personId, agentId),
      title: null,
      teamId: null,
      lastMessageAt: null,
      createdAt,
      archivedAt: null,
    });
    if (direct.chatId === chatId) {
      const personRole = lead !== undefined && ownsAgent(lead, personId) ? "owner" : "member";
      for (const principal of [
        { _tag: "person", personId },
        { _tag: "agent", agentId },
      ] as const) {
        yield* repo.addMember({
          orgId,
          chatId: direct.chatId,
          memberId: yield* decodeMemberId(NodeCrypto.randomUUID()).pipe(Effect.orDie),
          principal,
          role: principal._tag === "person" ? personRole : "member",
          joinedAt: direct.createdAt,
          leftAt: null,
          mutedUntil: null,
        });
      }
      yield* hub.publish({ type: "chat.created", orgId, chat: direct });
    }
    return direct.chatId;
  });

  /** Whether the confirmed call's result will wake this chat, so the tap itself needn't. */
  const resultComesTo = Effect.fn("AvalonAsks.resultComesTo")(function* (
    row: AskRow,
    chatId: AvalonChatId,
  ) {
    const [running] = yield* sql<{ confirmer: string }>`SELECT decided_by AS confirmer
      FROM avalon_connection_asks WHERE org_id = ${row.orgId} AND widget_id = ${row.widgetId}
        AND state = 'sending' AND shared_held = 1 AND decided_by IS NOT NULL`;
    if (running === undefined) return false;
    const lane = yield* confirmerLane(row.orgId, row.agentId, running.confirmer);
    return lane._tag === "delivered" && lane.chatId === chatId;
  });

  const outbox = Effect.fn("AvalonAsks.outbox")(function* (
    row: AskRow,
    ending: Told | "due",
    now: number,
    mode: "normal" | "passive" | "settled-send" | "settled-asker" = "normal",
    answerButton?: string,
    /** On `settled-asker`: the stamp of what the told chat's turn is shown, such as a result. */
    shown?: string,
    /** On `settled-asker`: the confirmer's own chat (`confirmerLane`), told instead of the asking one. */
    confirmerChat?: AvalonChatId,
  ) {
    // No agent asked Avalon's own card, so none is told of it. The one named exception is not the
    // ask's: an action its tap runs may change a record an agent holds, and that agent hears its
    // record changed (which record, by whom), as when a person changes it in Tasks; never the card.
    if (row.source === STORED_ID.self) return;
    if (Option.isNone(queue)) return yield* unavailable;
    const { enqueue } = queue.value;
    const outside = yield* storedStamp(row.orgId, askStampKey(row.askId));
    const privatePerson = yield* storedStamp(row.orgId, privateStampKey(row.askId));
    // Each row may be claimed separately; mark the exact event that will reach its lane.
    const publish = Effect.fnUntraced(function* (
      chatId: AvalonChatId,
      receipt = false,
      quiet = receipt,
      settled = false,
    ) {
      const dedupeKey = `ask:${row.askId}:${ending}${receipt ? ":receipt" : ""}${settled ? ":settled" : ""}`;
      const eventId = hashedEventId("ask", `${row.orgId}\0${dedupeKey}`);
      yield* stampEvent(row.orgId, eventId, outside);
      if (settled) yield* stampEvent(row.orgId, eventId, shown);
      yield* stampEvent(row.orgId, privateStampKey(eventId), privatePerson);
      yield* enqueue({
        _tag: "deferral.due",
        eventId,
        orgId: row.orgId,
        agentId: row.agentId,
        receivedAt: DateTime.makeUnsafe(now),
        provenance: { _tag: "system" },
        dedupeKey,
        chatId,
        // `receipt` is the flag `passiveAsk` reads: this event never starts a turn.
        subject: { type: "ask", askId: row.askId, ending, ...(quiet ? { receipt: true } : {}) },
        lateByMs: 0,
      });
    });
    if (mode === "settled-asker") {
      // A held call settled. A teammate's: the chat it was asked in hears how, and its result.
      // An owner's held because others read that chat: only the confirmer's own chat hears it.
      if (confirmerChat !== undefined) yield* publish(confirmerChat, false, false, true);
      else if (row.chatId !== row.askerChatId) yield* publish(row.askerChatId, false, false, true);
      return;
    }
    if (ending === "withdrawn" || ending === "replaced") {
      yield* publish(row.askerChatId);
    } else {
      const canReadCardChat = yield* canChatAudienceReadWidget({
        orgId: row.orgId,
        chatId: row.chatId,
        widgetId: row.widgetId,
        ask: row,
      });
      let fullChatId = row.chatId;
      if (!canReadCardChat) {
        const [lead] =
          row.recipient === "owner_level"
            ? yield* sql<{ chatId: AvalonChatId }>`SELECT owner_chat_id AS "chatId"
                FROM avalon_leads WHERE org_id = ${row.orgId} AND agent_id = ${row.agentId} LIMIT 1`
            : [];
        fullChatId = lead?.chatId ?? (yield* ownChat(row.orgId, row.agentId, row.personId, now));
      }
      if (mode !== "normal" || !(yield* resultComesTo(row, fullChatId)))
        yield* publish(fullChatId, false, mode === "passive");
      if (fullChatId !== row.askerChatId && mode !== "settled-send") {
        let wakeGroup = false;
        // A teammate's held call is told by its own outcome below, never by the answer.
        const held = yield* heldCallOutcome(row.orgId, row.widgetId);
        if (ending === "answered" && outside === undefined && privatePerson === undefined) {
          const [asker] = yield* sql<{ kind: string }>`SELECT kind FROM avalon_chats
            WHERE org_id = ${row.orgId} AND chat_id = ${row.askerChatId} LIMIT 1`;
          // A plain ask's answer wakes the chat that asked, someone's own or a group, so the
          // work waiting on it goes on; `askTurn` tells it only what its readers may see.
          if (asker !== undefined && row.protected === 0 && held === undefined) wakeGroup = true;
          else if (asker !== undefined && asker.kind !== "direct") {
            let button = answerButton;
            if (button === undefined && row.answer !== null) {
              const parsed = yield* decodeAnswer(row.answer).pipe(Effect.option);
              if (Option.isSome(parsed)) button = parsed.value.button;
            }
            if (button !== undefined && plainOutcomeWord(button) !== undefined) {
              wakeGroup = true;
            }
          }
        }
        // A teammate's held call that was declined or can't run: the teammate is told now.
        if (held?.state === "declined" || held?.state === "stale") wakeGroup = true;
        yield* publish(row.askerChatId, true, !wakeGroup);
      }
    }
  });

  /**
   * A held call settled after Confirm, told once: a teammate's to the chat it was asked from; an
   * owner's held because others read that chat, to `confirmer`'s own chat with the agent.
   */
  const tellAsker = Effect.fn("AvalonAsks.tellAsker")(function* (
    orgId: AvalonOrgId,
    widgetId: string,
    now: number,
    shown: string | undefined,
    confirmer?: AvalonPersonId,
  ) {
    const [row] = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
      WHERE org_id = ${orgId} AND widget_id = ${widgetId} AND ending = 'answered'
        AND ${sql.literal(tellsAgent)}`;
    if (row === undefined) return undefined;
    if (confirmer === undefined) {
      yield* outbox(row, "answered", now, "settled-asker", undefined, shown);
      return undefined;
    }
    const first = yield* confirmerLane(row.orgId, row.agentId, confirmer);
    // None yet: one is made for it, and the rule is read again on the chat it made.
    if (first._tag === "missing") yield* ownChat(row.orgId, row.agentId, confirmer, now);
    const lane =
      first._tag === "missing" ? yield* confirmerLane(row.orgId, row.agentId, confirmer) : first;
    if (lane._tag === "delivered")
      yield* outbox(row, "answered", now, "settled-asker", undefined, shown, lane.chatId);
    return lane;
  }, context);

  const tellSend = Effect.fn("AvalonAsks.tellSend")(function* (
    orgId: AvalonOrgId,
    widgetId: string,
    now: number,
  ) {
    const [row] = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
      WHERE org_id = ${orgId} AND widget_id = ${widgetId} AND ending = 'answered'
        AND ${sql.literal(tellsAgent)}`;
    if (row === undefined) return;
    yield* outbox(row, "answered", now, "settled-send");
  }, context);

  const beginEnding = Effect.fn("AvalonAsks.beginEnding")(function* (row: AskRow, ending: Told) {
    const updated = yield* sql`UPDATE avalon_asks SET ending = ${storedEnding(ending)}
      WHERE org_id = ${row.orgId} AND ask_id = ${row.askId} AND ending IS NULL RETURNING ask_id`;
    if (updated.length === 0) return yield* changed;
  });

  /** Who hears of an answer given outside the asking chat: that chat, or its agent in a 1:1. */
  const toldOf = Effect.fn("AvalonAsks.toldOf")(function* (row: AskRow) {
    const [chat] = yield* sql<{ kind: string; title: string | null }>`SELECT kind, title
      FROM avalon_chats WHERE org_id = ${row.orgId} AND chat_id = ${row.askerChatId}`;
    if (chat === undefined) return undefined;
    return chat.kind === "direct" || chat.title == null ? row.agentName : capText(chat.title, 200);
  });

  /** The asking chat's line says how the ask ended, never the answer. */
  const markRefEnded = Effect.fn("AvalonAsks.markRefEnded")(function* (
    row: AskRow,
    ending: Told,
    at: string,
  ) {
    const messageId = AvalonMessageId.make(`${STORED_ID.askRef}${row.orgId}:${row.askId}`);
    // A stale tap keeps `moot` for clients that know only the stored endings, and says `stale`.
    const ended =
      ending === "stale"
        ? sql`json_object('ending', 'moot', 'at', ${at}, 'stale', json('true'))`
        : sql`json_object('ending', ${ending}, 'at', ${at})`;
    const marked = yield* sql`UPDATE avalon_messages
      SET ask_ref_json = json_set(ask_ref_json, '$.ended', ${ended})
      WHERE org_id = ${row.orgId} AND chat_id = ${row.askerChatId} AND message_id = ${messageId}
        AND ask_ref_json IS NOT NULL RETURNING message_id`;
    if (marked.length === 0) return;
    const message = yield* repo.getMessage({ orgId: row.orgId, messageId });
    if (Option.isSome(message))
      yield* sql.afterCommit(
        hub.publish({ type: "message.changed", orgId: row.orgId, message: message.value }),
      );
  });

  const finishEnding = Effect.fn("AvalonAsks.finishEnding")(function* (
    row: AskRow,
    ending: Told,
    now: number,
    outcome: AvalonChoiceOutcome,
    extra?: {
      readonly answer?: {
        readonly saved: typeof StoredAnswer.Type;
        /** The same as the person saw it, for their card; absent where it reads alike. */
        readonly shown?: Parameters<typeof answerLine>[0];
        readonly button: string;
        readonly via: "tap" | "words";
        readonly clientActionId: string | null;
      };
      readonly replacedBy?: AvalonWidgetId;
      /** Ends it with no agent told: a retired agent's, or the host's own close. */
      readonly retiring?: true;
      /** Report the settled send, not the Confirm that starts it. */
      readonly awaitSend?: true;
      /** Its event wakes no agent (`passiveAsk`): a Pulse pass offers what comes next. */
      readonly passive?: true;
    },
  ) {
    const answer = extra?.answer;
    const at = iso(now);
    const elsewhere = row.chatId !== row.askerChatId;
    const toldTo = answer === undefined || !elsewhere ? undefined : yield* toldOf(row);
    // A connection's held call is refused with its card, so only the other cards can open again.
    const reopens =
      answer?.saved.dismissed === true &&
      (yield* sql`SELECT 1 FROM avalon_connection_asks
        WHERE org_id = ${row.orgId} AND widget_id = ${row.widgetId} LIMIT 1`).length === 0;
    yield* sql`UPDATE avalon_asks SET ended_at = ${now},
      answer_json = ${answer === undefined ? null : yield* encodeAnswer(answer.saved)},
      client_action_id = ${answer?.clientActionId ?? null}
      WHERE org_id = ${row.orgId} AND ask_id = ${row.askId}`;
    const stored = yield* repo.getWidget(row);
    if (Option.isSome(stored) && stored.value.closedAt === null) {
      const widget = stored.value;
      const card = yield* decodeCard(widget.state);
      const line =
        answer === undefined
          ? ""
          : answerLine(answer.shown ?? answer.saved, decodeAvalonAskBlocks(card.blocks));
      const updated = yield* repo.updateWidget({
        ...widget,
        audience: "chat",
        state: {
          ...card,
          outcome,
          ...(outcome.alone === true ? { detail: null } : {}),
          ...(extra?.replacedBy === undefined
            ? {}
            : { replaced: true, replacedBy: { widgetId: extra.replacedBy } }),
          ...(answer === undefined
            ? {}
            : {
                ...(toldTo === undefined ? {} : { toldTo }),
                ...(line === "" ? {} : { answerWords: line }),
                decidedBy: {
                  personId: answer.saved.personId,
                  name: capText(answer.saved.name, 200),
                  ...(answer.saved.codingAgent ? { codingAgent: true as const } : {}),
                },
                ...(reopens && card.send === undefined
                  ? {
                      dismissed: {
                        personId: answer.saved.personId,
                        name: capText(answer.saved.name, 200),
                        ...(answer.saved.codingAgent ? { codingAgent: true as const } : {}),
                        at,
                        until: iso(undoUntil(row, now)),
                      },
                    }
                  : {}),
                ...(answer.via !== "tap"
                  ? {}
                  : {
                      answer: {
                        optionId: answer.button,
                        personId: answer.saved.personId,
                        via: "tap",
                        emoji: null,
                        answeredAt: at,
                      },
                    }),
              }),
        } satisfies AvalonChoiceCardState,
        awaiting: [],
        expectedRevision: widget.revision,
        closedAt: at,
        updatedAt: at,
      });
      yield* sql.afterCommit(
        hub.publish({ type: "widget.updated", orgId: row.orgId, widget: updated }),
      );
    }
    if (elsewhere) yield* markRefEnded(row, ending, ending === "expired" ? iso(row.expiresAt) : at);
    for (const item of yield* repo.waitingForWidget(row)) {
      const resolved = { ...item, resolution: storedEnding(ending), resolvedAt: at };
      if (yield* repo.resolveWaiting(resolved))
        yield* sql.afterCommit(
          hub.publish({ type: "waiting.updated", orgId: row.orgId, item: resolved }),
        );
    }
    // A private read wakes only the asking chat. Allow once is reported by the settled call.
    if (elsewhere && row.source === "host" && row.recipient === "person") {
      const held = yield* heldCallOutcome(row.orgId, row.widgetId);
      if (held?.mailboxPerson != null) {
        if (held.state === "sending") return;
        const closed = yield* sql<{
          id: string;
        }>`UPDATE avalon_connection_asks SET state = 'declined',
          decided_at = ${now}, decided_by = ${answer?.saved.personId ?? null}
          WHERE org_id = ${row.orgId} AND widget_id = ${row.widgetId} AND state = 'open'
          RETURNING ask_id AS id`;
        yield* Operations.syncAskOperations(
          sql,
          row.orgId,
          closed.map((one) => one.id),
          "refused",
          "Mailbox read not allowed.",
          now,
          answer?.saved.personId,
        );
        if (!extra?.retiring) yield* outbox(row, ending, now, "settled-asker");
        return;
      }
    }
    if (!extra?.retiring && !extra?.awaitSend && !answer?.saved.dismissed)
      yield* outbox(row, ending, now, extra?.passive ? "passive" : "normal", answer?.saved.button);
  });

  const end = Effect.fn("AvalonAsks.end")(function* (
    ...[row, ending, now, outcome, extra]: Parameters<typeof finishEnding>
  ) {
    yield* beginEnding(row, ending);
    yield* finishEnding(row, ending, now, outcome, extra);
  });

  /** The card as the person sees it; refused when its buttons and its actions disagree. */
  const buildCard = Effect.fn("AvalonAsks.buildCard")(function* (
    card: CardContent,
    where: {
      readonly owner: boolean;
      readonly protectedAsk: boolean;
    },
  ) {
    const plans = card.plans ?? [];
    const state = choiceCardState({
      ...card.extras,
      question: card.question,
      options:
        card.options.length === 1
          ? [...card.options, { label: "Reply in words", kind: undefined }]
          : card.options,
      ...(card.detail === undefined ? {} : { detail: card.detail }),
      actions: plans,
      untilAnswered: true,
    });
    // A named holder can tap in both clients. The ask itself stays protected against words.
    const namedHolder = !where.owner && handoverOf(card) !== undefined;
    const blocks = yield* decodeBlocks({
      v: AVALON_ASK_BLOCKS_VERSION,
      ...(card.blocks?.wordsOnly === true ? { wordsOnly: true as const } : {}),
      show: card.blocks?.show ?? [],
      ask: card.blocks?.ask ?? [],
      // Default and explicit buttons alike state the sealed action a tap runs, before the tap.
      buttons: (
        card.blocks?.buttons ??
        state.options.slice(0, card.options.length).map(({ optionId, label }) => ({
          id: optionId,
          label,
          does: "answer" as const,
        }))
      ).map((button, i) => {
        const sealed = plans[i];
        if (sealed === undefined) return button;
        const action = Object.entries(ASK_ACTIONS).find(([, kind]) => kind === sealed.plan.kind);
        const { protected: _, ...plain }: AvalonAskButton = button;
        return {
          ...(namedHolder ? plain : button),
          ...(card.blocks === undefined && action !== undefined
            ? { does: { action: action[0] } }
            : {}),
          label: sealed.label,
          ...(sealed.line === "" ? {} : { line: capText(sealed.line, 200) }),
          ...(where.protectedAsk && !namedHolder ? { protected: true } : {}),
        };
      }),
      ...(where.owner ? { status: { text: "Owners" } } : {}),
    });
    if (
      (card.blocks !== undefined &&
        (card.blocks.v !== blocks.v || blocks.buttons.length !== card.options.length)) ||
      new Set(blocks.buttons.map((one) => one.id)).size !== blocks.buttons.length ||
      blocks.buttons.some(
        ({ id, does }, i) =>
          state.options.some((option, j) => option.optionId === id && i !== j) ||
          (typeof does === "object" &&
            (!Object.hasOwn(ASK_ACTIONS, does.action) ||
              ASK_ACTIONS[does.action as keyof typeof ASK_ACTIONS] !== plans[i]?.plan.kind)) ||
          (does === "submit" && plans[i] !== undefined),
      )
    )
      return yield* invalid("The ask buttons don't match the actions on the card.");
    return { state, blocks };
  });

  const draw = Effect.fn("AvalonAsks.draw")(function* (
    card: CardContent,
    where: {
      readonly orgId: AvalonOrgId;
      readonly chatId: AvalonChatId;
      readonly owner: boolean;
      readonly protectedAsk: boolean;
    },
  ) {
    const { state, blocks } = yield* buildCard(card, where);
    if (state.image !== undefined) {
      const attachment = yield* repo.attachmentChat(state.image.attachmentId);
      if (
        Option.isNone(attachment) ||
        attachment.value.orgId !== where.orgId ||
        attachment.value.chatId !== where.chatId
      )
        return yield* notFound;
    }
    return { state, blocks };
  });

  const handoverOf = (card: CardContent) => {
    if (card.extras?.draft !== undefined || card.extras?.draftDoc !== undefined) return undefined;
    const plans = (card.plans ?? []).flatMap((one) => (one === undefined ? [] : [one.plan]));
    if (card.extras?.send !== undefined)
      return plans.length > 0 && plans.every((plan) => isMailPlan(plan) && plan.connectionCall)
        ? ("connections" as const)
        : undefined;
    return cardHandover(plans);
  };
  const isMoneyAsk = (card: CardContent) =>
    (card.plans ?? []).some((one) => one !== undefined && isMoneyAskPlan(one.plan));
  const isMailAsk = (card: CardContent) =>
    card.extras?.send !== undefined ||
    (card.plans ?? []).some((one) => one !== undefined && isMailAskPlan(one.plan));
  /** Its yes is an owner's own ask, which only their own chat with the agent holds (`tappedBuilds`). */
  const isBuildAsk = (card: CardContent) =>
    (card.plans ?? []).some((one) => one?.plan.kind === "space_build");
  const isPrivateOnlyAsk = (card: CardContent) => isMoneyAsk(card) || isMailAsk(card);

  /** A protected ask can only be answered by a person's tap, never by the agent's words. */
  const protects = (card: CardContent, owner: boolean, entryFor: EntryFor) =>
    owner ||
    isPrivateOnlyAsk(card) ||
    card.extras?.draft !== undefined ||
    card.extras?.draftDoc !== undefined ||
    (card.plans ?? []).some((one) => {
      if (one === undefined) return false;
      const entry = entryFor(one.plan);
      return entry?.protected === true || (entry !== undefined && entry.tapper !== "turn_people");
    });
  /** A connection's Confirm card: only its host-sealed send plan carries what it sends. */
  const sendsMail = (card: CardContent) =>
    (card.plans ?? []).some((one) => one?.plan.kind === "mail_send");
  /**
   * Whether each action on the card may run from it. An agent's ask keeps its own drawn kinds; the
   * host may seal any catalogue action, with no draw, and one drawn only by this card's agent.
   */
  const plansFit = (
    card: CardContent,
    agentId: AvalonAgentId,
    by: "agent" | "host",
    entryFor: EntryFor,
  ) =>
    !(card.plans ?? []).some(
      (one, i) =>
        one !== undefined &&
        (i >= card.options.length ||
          (by === "agent"
            ? !Object.values(ASK_ACTIONS).some((kind) => kind === one.plan.kind) ||
              !("draw" in one.plan) ||
              one.plan.draw.agentId !== agentId
            : entryFor(one.plan) === undefined ||
              ("draw" in one.plan && one.plan.draw.agentId !== agentId))),
    );

  const openWith = Effect.fn("AvalonAsks.open")(function* (input: Open, copied: Array<string>) {
    const chat = yield* AvalonChatService;
    const { orgId, agentId } = input;
    const avalon = avalonOwn(input);
    if (input.source !== "agent" && (input.source !== "host" || typeof input.render !== "function"))
      return yield* notAllowed;
    const { outside, barred, privatePerson } =
      input.source === "agent"
        ? yield* agentSource(input)
        : { outside: input.outside, barred: input.outside, privatePerson: null };
    const card = input.source === "agent" ? input : input.render();
    const about = [
      ...new Set(
        yield* Effect.forEach(
          input.about.filter((one) => one.trim() !== ""),
          (one) => aboutName(orgId, one),
        ),
      ),
    ];
    const plans = card.plans ?? [];
    const { key: requestKey, row: previous } = yield* findRequest(input, card, about);
    if (previous !== undefined) return { ...(yield* opened(previous)), retry: true as const };
    if (Option.isNone(queue)) return yield* unavailable;

    const asked = input.askerChatId;
    const [agent] = yield* sql<{ agentName: string; ownerPersonId: AvalonPersonId }>`
      SELECT COALESCE(l.name, a.display_name) AS "agentName", a.owner_person_id AS "ownerPersonId"
      FROM avalon_leads l JOIN avalon_agents a
        ON a.org_id = l.org_id AND a.agent_id = l.agent_id AND a.retired_at IS NULL
      WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId}
        ${
          asked === undefined
            ? sql``
            : sql`AND EXISTS (SELECT 1 FROM avalon_chat_members m JOIN avalon_chats c
                ON c.org_id = m.org_id AND c.chat_id = m.chat_id AND c.archived_at IS NULL
                WHERE m.org_id = a.org_id AND m.agent_id = a.agent_id AND m.chat_id = ${asked}
                  AND m.left_at IS NULL)`
        }`;
    if (agent === undefined) return yield* notFound;
    const notAPerson =
      "That's a question for the group: write it in the chat. A card asks one person.";
    const handover =
      typeof input.to !== "string" && "holders" in input.to ? input.to.holders : undefined;
    if (typeof input.to !== "string" && !("holders" in input.to) && input.to.level !== "owner")
      return yield* invalid(notAPerson);
    const thing = handoverOf(card);
    if (handover !== undefined && handover !== thing) return yield* notAllowed;
    const owner = typeof input.to !== "string";
    const personId = owner ? agent.ownerPersonId : input.to;
    const name = yield* personName(orgId, personId);
    if (name === undefined) return yield* invalid(notAPerson);
    const person = { _tag: "person", orgId, personId } as const;
    const { entryFor } = yield* catalogue;
    const protectedAsk = protects(card, owner, entryFor);
    if (
      !plansFit(card, agentId, input.source, entryFor) ||
      // Only the host asks the owners as a whole (a draft review, Avalon's own card).
      (owner && input.source === "agent" && handover === undefined) ||
      (card.extras?.send !== undefined && !(input.source === "host" && sendsMail(card)))
    )
      return yield* invalid("This action can't run from an ask.");
    const isOwner = yield* ownerLevel(orgId, personId);
    if (
      protectedAsk &&
      !isOwner &&
      (thing === undefined || !(yield* holds(orgId, personId, thing)))
    )
      return yield* notAllowed;
    if (!owner && !isOwner) {
      const preview = yield* buildCard(card, { owner: false, protectedAsk });
      const readable = yield* canPersonReadCard({
        orgId,
        personId,
        isOwner: false,
        card: {
          ...preview.state,
          blocks: preview.blocks,
          addressedTo: { kind: "person", personId },
        },
        ask: {
          recipient: "person",
          personId,
          aboutJson: yield* encodeStrings(about),
        },
        plans: plans.flatMap((one) => (one === undefined ? [] : [one.plan])),
      });
      if (!readable) return yield* unreadableAsk;
    }

    const recipient = owner ? "owner_level" : "person";
    const personNameForCard = owner ? "the owners" : name;
    const now = yield* Clock.currentTimeMillis;
    // A confined turn learns nothing of asks in chats it can't read: it sees its own chat's, and
    // what confined turns sent elsewhere from it, so a repeat revises its routed card.
    const confined = barred !== undefined || privatePerson !== null;
    const seen = confined
      ? sql`AND (chat_id = ${asked} OR (asker_chat_id = ${asked} AND EXISTS (SELECT 1
          FROM avalon_event_outside o WHERE o.org_id = avalon_asks.org_id
            AND o.event_id IN ('ask-source:' || avalon_asks.ask_id, 'ask-private:' || avalon_asks.ask_id))))`
      : sql``;
    // Avalon's own cards never count against an agent's five, nor a connection's Confirm card.
    const counted = sql`AND ${sql.literal(agentsOwn)} AND NOT EXISTS (SELECT 1 FROM avalon_card_plans p
      WHERE p.org_id = avalon_asks.org_id AND p.widget_id = avalon_asks.widget_id
        AND json_extract(p.plan_json, '$.kind') = 'mail_send')`;
    // An ask replaces only asks made the same way: no agent's ask replaces a host-made card.
    const sameMaker = sql`AND json_extract(request_key, '$[0]') = ${makerOf(input)}`;
    // Only a dismissal the caller may know of answers it: anything else is as if it never was.
    if (about.length > 0) {
      const [dismissed] = yield* sql<{ until: number }>`SELECT ended_at + ${7 * DAY_MS} AS until
        FROM avalon_asks WHERE org_id = ${orgId} AND recipient = ${recipient} AND person_id = ${personId}
          AND agent_id = ${agentId} ${sameMaker} ${seen}
          AND ending = 'answered' AND json_extract(answer_json, '$.dismissed') = 1
          AND ended_at > ${now - 7 * DAY_MS}
          AND EXISTS (SELECT 1 FROM json_each(about_json) WHERE value IN ${sql.in(about)})
        ORDER BY ended_at DESC LIMIT 1`;
      if (dismissed !== undefined)
        return yield* invalid(
          `This ask was dismissed. Ask again on or after ${day(dismissed.until)}.`,
        );
    }
    const existing =
      avalon || sendsMail(card)
        ? []
        : yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
      WHERE org_id = ${orgId} AND agent_id = ${agentId} AND recipient = ${recipient}
        AND person_id = ${personId} ${seen} ${counted} AND ending IS NULL ORDER BY serial`;
    const openOn = (list: ReadonlyArray<string>) =>
      list.length === 0
        ? Effect.succeed([])
        : sql<AskRow>`SELECT ${sql.literal(columns)}
      FROM avalon_asks WHERE org_id = ${orgId} AND agent_id = ${agentId} ${seen} ${sameMaker}
        AND recipient = ${recipient} AND person_id = ${personId}
        AND ending IS NULL
        AND EXISTS (SELECT 1 FROM json_each(about_json) WHERE value IN ${sql.in(list)})
      ORDER BY serial`;
    const replacing = yield* openOn(about);
    if (
      existing.length -
        replacing.filter((row) => row.personId === personId && row.recipient === recipient)
          .length >=
      5
    )
      return yield* invalid(
        `${personNameForCard} already has 5 open questions from you: close one first (its id is in Waiting).`,
      );

    const [askerChat] =
      asked === undefined
        ? []
        : yield* sql<{ kind: string; title: string | null; teamId: string | null }>`
            SELECT kind, title, team_id AS "teamId"
            FROM avalon_chats
            WHERE org_id = ${orgId} AND chat_id = ${asked} AND archived_at IS NULL`;
    // Cards stay in the asking group when the decider is there; each reader's view is decided at
    // read time (`cardsForViewer`). Only payment and outbound mail confirmations use a direct chat.
    const groupEligible =
      handover === undefined &&
      asked !== undefined &&
      askerChat !== undefined &&
      askerChat.kind !== "direct" &&
      !isPrivateOnlyAsk(card) &&
      !isBuildAsk(card) &&
      barred === undefined &&
      privatePerson === null;
    let groupWaitingPerson: PersonIdentity | undefined;
    if (groupEligible) {
      if (!owner) {
        if (Option.isSome(yield* repo.activeMember({ orgId, chatId: asked, principal: person })))
          groupWaitingPerson = person;
      } else {
        const [groupOwner] = yield* sql<{ personId: AvalonPersonId }>`
          SELECT m.person_id AS "personId"
          FROM avalon_chat_members m
          JOIN avalon_people p USING (org_id, person_id)
          WHERE m.org_id = ${orgId} AND m.chat_id = ${asked}
            AND m.principal_kind = 'person' AND m.left_at IS NULL
            AND p.removed_at IS NULL AND ${sql.literal(isOwnerLevelSql("p"))}
          ORDER BY CASE WHEN m.person_id = ${personId} THEN 0 ELSE 1 END, m.person_id
          LIMIT 1`;
        if (groupOwner !== undefined)
          groupWaitingPerson = { _tag: "person", orgId, personId: groupOwner.personId } as const;
      }
    }
    const inGroup = groupWaitingPerson !== undefined && asked !== undefined;
    let targetChatId: AvalonChatId;
    let targetChatName: string;
    let askerChatId: AvalonChatId;
    let waitingPerson: PersonIdentity;
    if (groupWaitingPerson !== undefined && asked !== undefined) {
      targetChatId = asked;
      targetChatName = askerChat?.title ?? agent.agentName;
      askerChatId = asked;
      waitingPerson = groupWaitingPerson;
    } else {
      const home = yield* chat.createDirect(person, { orgId, agentId });
      if ((yield* personOfChat(orgId, home.chatId)) !== personId) return yield* notFound;
      targetChatId = home.chatId;
      targetChatName = home.title ?? agent.agentName;
      askerChatId = asked ?? home.chatId;
      waitingPerson = person;
      if (input.source === "agent") {
        // After outside text only a money card leaves the asking chat (`agentSource`).
        if (
          home.chatId !== askerChatId &&
          (privatePerson !== null || (barred !== undefined && !isMoneyAsk(card)))
        )
          return yield* notAllowed;
      } else if (
        outside !== undefined &&
        // Avalon's own card comes from no turn: a stamp on one has no chat it came from.
        (asked === undefined ||
          (home.chatId !== askerChatId &&
            !(input.askedFor === true && card.extras?.send !== undefined) &&
            (owner ||
              Option.isNone(
                yield* repo.activeMember({ orgId, chatId: askerChatId, principal: person }),
              ))))
      )
        // Text read outside reaches no one new: only someone already in the chat it came from.
        return yield* invalid(
          asked === undefined
            ? "No question was sent: no chat asked for this, so there is nobody to ask back. Don't retry it."
            : owner
              ? "No question was sent. Send the owner what is asked with avalon_relay instead: it goes on the tap of whoever asked you."
              : "No question was sent: they aren't in this chat. Send them what is asked with avalon_relay instead: it goes on the tap of whoever asked you.",
        );
    }
    // The asking turn's own thread, or the turn answering the card's chat: never another's.
    const threadId = yield* turnThreadFor({
      orgId,
      agentId,
      chatId: targetChatId,
      wakeupId: input.source === "agent" ? input.wakeupId : undefined,
    });
    if (threadId === undefined) return yield* notFound;
    const { zone, work } = yield* personClock(orgId, personId);
    const zoned = DateTime.makeZonedUnsafe(now, { timeZone: zone });
    const today = DateTime.setParts(zoned, {
      hour: 23,
      minute: 59,
      second: 59,
      millisecond: 999,
    });
    const dueAt =
      input.dueAt ??
      hoursStartAfter(
        { start: "09:00", end: "17:00", days: work.days },
        zone,
        DateTime.toEpochMillis(today),
      );
    if (dueAt === undefined || !Number.isSafeInteger(dueAt) || dueAt <= now)
      return yield* invalid("The ask needs a due date in the future.");
    const stated = "expiresAt" in input ? input.expiresAt : undefined;
    if (
      stated !== undefined &&
      (input.source !== "host" || !Number.isSafeInteger(stated) || stated <= now)
    )
      return yield* invalid("The ask needs an end in the future.");
    const expiresAt = stated ?? dueAt + 7 * DAY_MS;
    const [next] = yield* sql<{ serial: number }>`SELECT COALESCE(MAX(serial), 0) + 1 AS serial
      FROM avalon_asks WHERE org_id = ${orgId}`;
    const serial = next!.serial;
    const askId = yield* freshId(orgId);
    yield* stampEvent(orgId, askStampKey(askId), outside);
    yield* stampEvent(orgId, privateStampKey(askId), privatePerson ?? undefined);
    const where = { orgId, chatId: targetChatId, owner, protectedAsk };
    // The people of its chat read names; the ask keeps the agent's words, ids and all, which is
    // what its other checks judge and what the agent is told.
    const read =
      input.source === "agent"
        ? yield* cardForReaders(orgId, yield* chatPeople(orgId, targetChatId), {
            ...card,
            send: card.extras?.send,
            draft: card.extras?.draft,
          })
        : undefined;
    const written = yield* draw(card, where);
    const { state, blocks } = read === undefined ? written : yield* draw(read.card, where);

    const given = input.source === "agent" ? (input.files ?? []) : [];
    if (given.length > 0 && Option.isNone(store)) return yield* unavailable;
    const files = Option.isSome(store) ? yield* store.value.copy(given) : [];
    copied.push(...files.map((file) => file.id));

    // In the asking turn's own chat the card is that turn's, so it draws below the turn's words.
    // So is one Avalon writes in its tool call, such as words to pass on that wait for a tap.
    const caller = Option.getOrUndefined(yield* Effect.serviceOption(McpInvocationContext))?.thread;
    const raisedIn =
      targetChatId !== askerChatId
        ? undefined
        : input.source === "agent"
          ? input.wakeupId
          : caller === undefined || caller.subagent === true
            ? undefined
            : (yield* sql<{ wakeupId: AvalonWakeupId }>`SELECT wakeup_id AS "wakeupId"
                FROM avalon_wakeups WHERE org_id = ${orgId} AND agent_id = ${agentId}
                  AND thread_id = ${caller.threadId} AND status = 'running'
                ORDER BY started_at DESC, wakeup_id LIMIT 1`)[0]?.wakeupId;
    const turn = raisedIn === undefined ? {} : { wakeupId: raisedIn };
    const widget = yield* chat.postAsk(
      {
        ...agent,
        ...turn,
        threadId: ThreadId.make(threadId),
        _tag: "agent",
        orgId,
        agentId,
        hostPosted: true,
      },
      {
        chatId: targetChatId,
        personId: waitingPerson.personId,
        state: {
          ...state,
          askId,
          blocks,
          addressedTo: owner ? { kind: "owner_level" } : { kind: "person", personId },
        },
        clientMessageId: `${STORED_ID.ask}${askId}`,
        ...(files.length > 0 ? { files } : {}),
        // Written for whoever reads the chat it lands in: a group, or the asked person's own
        // chat, though an owner's turn asks. It holds only what the agent wrote to ask.
        ...(inGroup || !owner ? { forChat: true as const } : {}),
        ...(avalon ? { silent: true as const } : {}),
      },
    );
    if (read !== undefined) yield* keepCardNames(orgId, widget.messageId, read.names);
    const buttons = buttonsShown(written.state, written.blocks);
    const [row] = yield* sql<AskRow>`INSERT INTO avalon_asks (org_id, ask_id, serial, agent_id,
      asker_chat_id, person_id, recipient, chat_id, widget_id, request_key, about_json, question,
      due_at, expires_at, asked_at, agent_name, person_name, chat_name, buttons_json, protected)
      VALUES (${orgId}, ${askId}, ${serial}, ${agentId}, ${askerChatId}, ${personId}, ${recipient},
        ${targetChatId}, ${widget.widgetId}, ${requestKey}, ${yield* encodeStrings(about)}, ${written.state.question},
        ${dueAt}, ${expiresAt}, ${now}, ${agent.agentName}, ${personNameForCard},
        ${targetChatName}, ${yield* encodeStrings(buttons)}, ${protectedAsk ? 1 : 0})
      RETURNING ${sql.literal(columns)}`;
    yield* sealPlans({
      orgId,
      chatId: targetChatId,
      widgetId: widget.widgetId,
      now,
      plans: plans.flatMap((one, i) =>
        one === undefined ? [] : [{ optionId: state.options[i]!.optionId, plan: one.plan }],
      ),
    });
    yield* chat.addWaiting(waitingPerson, {
      chatId: targetChatId,
      personId: waitingPerson.personId,
      widgetId: widget.widgetId,
      messageId: widget.messageId,
      reason: "question",
    });
    for (const older of replacing)
      yield* end(
        older,
        "replaced",
        now,
        { title: "Replaced", text: "Replaced by a newer question." },
        older.chatId === targetChatId && older.recipient === recipient
          ? { replacedBy: widget.widgetId }
          : undefined,
      );
    if (targetChatId !== askerChatId) {
      const send = card.extras?.send;
      // A send card's line says what it asks: an email, a payment, a delete, an action.
      const sent =
        !isMoneyAsk(card) && send !== undefined
          ? sendAskLine(agent.agentName, personNameForCard, send)
          : undefined;
      const body = isMoneyAsk(card)
        ? `${agent.agentName} asked ${personNameForCard} to decide a payment.`
        : sent !== undefined
          ? sent.body
          : isMailAsk(card)
            ? `${agent.agentName} asked ${personNameForCard} to approve an email.`
            : owner
              ? `${agent.agentName} asked the owners a question.`
              : `${agent.agentName} asked ${name} a question. The card is in ${name}'s chat with ${agent.agentName}.`;
      yield* chat.notice({
        orgId,
        chatId: askerChatId,
        audience: "chat",
        messageId: AvalonMessageId.make(`${STORED_ID.askRef}${orgId}:${askId}`),
        body,
        askRef: owner
          ? {
              askId,
              personId,
              ownerLevel: true,
              ...(sent === undefined ? {} : { asked: sent.asked }),
            }
          : { askId, personId },
      });
    }
    return { ...(yield* opened(row!)), retry: false as const };
  }, transaction);
  const open = (input: Open) =>
    Effect.suspend(() => {
      const copied: Array<string> = [];
      return openWith(input, copied).pipe(
        Effect.onError(() => (Option.isSome(store) ? store.value.remove(copied) : Effect.void)),
      );
    });

  /**
   * The host's new version of its own open card, in place: the same person and chat, what it shows
   * and what each tap runs changed together. A tap on an earlier revision then does nothing.
   */
  const revise = Effect.fn("AvalonAsks.revise")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly askId: AvalonAskId;
    /** The revision the host revised from; a newer one refuses this. */
    readonly expectedRevision?: number;
    /** Trusted server renderer, as on `open`. */
    readonly render: () => CardContent;
  }) {
    if (typeof input.render !== "function") return yield* notAllowed;
    const [row] = yield* byId(input.orgId, input.askId);
    if (row === undefined) return yield* notFound;
    if (row.source === "agent") return yield* notAllowed;
    if (row.ending !== null) return yield* changed;
    const widget = yield* required(yield* repo.getWidget(row));
    const now = yield* Clock.currentTimeMillis;
    if (widget.closedAt !== null || now >= row.expiresAt) return yield* changed;
    if (input.expectedRevision !== undefined && widget.revision !== input.expectedRevision)
      return yield* revisedSince;
    const before = yield* decodeCard(widget.state);
    const card = input.render();
    const owner = row.recipient === "owner_level";
    const { entryFor } = yield* catalogue;
    if (
      !plansFit(card, row.agentId, "host", entryFor) ||
      (card.extras?.send !== undefined && !sendsMail(card))
    )
      return yield* invalid("This action can't run from an ask.");
    if (
      (row.handover !== null && row.handover !== handoverOf(card)) ||
      (protects(card, owner, entryFor) ? 1 : 0) !== row.protected
    )
      return yield* invalid("A revised card keeps who may answer it.");
    const { state, blocks } = yield* draw(card, {
      orgId: row.orgId,
      chatId: row.chatId,
      owner,
      protectedAsk: row.protected === 1,
    });
    const plans = card.plans ?? [];
    if (!owner && !(yield* ownerLevel(row.orgId, row.personId))) {
      const readable = yield* canPersonReadCard({
        orgId: row.orgId,
        personId: row.personId,
        isOwner: false,
        card: {
          ...state,
          askId: row.askId,
          blocks,
          ...(before.addressedTo === undefined ? {} : { addressedTo: before.addressedTo }),
        },
        ask: row,
        plans: plans.flatMap((one) => (one === undefined ? [] : [one.plan])),
      });
      if (!readable) return yield* unreadableAsk;
    }
    const at = iso(now);
    const updated = yield* repo.updateWidget({
      ...widget,
      audience: "chat",
      state: {
        ...state,
        askId: row.askId,
        blocks,
        ...(before.addressedTo === undefined ? {} : { addressedTo: before.addressedTo }),
      } satisfies AvalonChoiceCardState,
      expectedRevision: widget.revision,
      updatedAt: at,
    });
    yield* sql`DELETE FROM avalon_card_plans
      WHERE org_id = ${row.orgId} AND widget_id = ${row.widgetId}`;
    yield* sealPlans({
      orgId: row.orgId,
      chatId: row.chatId,
      widgetId: row.widgetId,
      now,
      plans: plans.flatMap((one, i) =>
        one === undefined ? [] : [{ optionId: state.options[i]!.optionId, plan: one.plan }],
      ),
    });
    yield* sql`UPDATE avalon_asks SET question = ${state.question},
      buttons_json = ${yield* encodeStrings(buttonsShown(state, blocks))}
      WHERE org_id = ${row.orgId} AND ask_id = ${row.askId}`;
    yield* sql.afterCommit(
      hub.publish({ type: "widget.updated", orgId: row.orgId, widget: updated }),
    );
    // Its row on Notifications quotes the card, also for a co-owner outside the card's chat.
    for (const item of yield* repo.waitingForWidget(row))
      yield* sql.afterCommit(hub.publish({ type: "waiting.updated", orgId: row.orgId, item }));
    return { askId: row.askId, revision: updated.revision };
  }, transaction);

  /**
   * What a dismissed ask was about was settled elsewhere: its card takes no Undo from then on. The
   * ask stays dismissed, so its agent is told of it as before.
   */
  const settleDismissed = Effect.fn("AvalonAsks.settleDismissed")(function* (row: AskRow) {
    const stored = yield* repo.getWidget(row);
    if (Option.isNone(stored)) return;
    const { dismissed, ...card } = yield* decodeCard(stored.value.state);
    if (dismissed === undefined) return;
    const widget = yield* repo.updateWidget({
      ...stored.value,
      audience: "chat",
      state: card satisfies AvalonChoiceCardState,
      expectedRevision: stored.value.revision,
    });
    yield* sql.afterCommit(hub.publish({ type: "widget.updated", orgId: row.orgId, widget }));
    yield* refresh.touch(row.orgId, "bell");
  });

  /**
   * An ask's card closed from outside the ask (its record closed, or a newer card replaced it):
   * the ask ends with it. Avalon's own card tells no agent; an agent's own ask tells its agent, as
   * any other ending of that ask does.
   */
  const endWithCard = Effect.fn("AvalonAsks.endWithCard")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly askId: AvalonAskId;
    readonly outcome?: AvalonChoiceOutcome;
    readonly replacedBy?: AvalonWidgetId;
  }) {
    const [row] = yield* byId(input.orgId, input.askId);
    if (row === undefined) return;
    if (row.ending !== null) return yield* settleDismissed(row);
    yield* end(
      row,
      input.outcome === undefined ? "replaced" : "moot",
      yield* Clock.currentTimeMillis,
      input.outcome ?? { title: "Replaced", text: "Replaced by a newer question." },
      {
        ...(row.source === STORED_ID.self ? { retiring: true as const } : {}),
        ...(input.replacedBy === undefined ? {} : { replacedBy: input.replacedBy }),
      },
    );
  }, transaction);

  const read = Effect.fn("AvalonAsks.read")(function* (
    askId: AvalonAskId,
    caller: ReadonlyArray<PersonIdentity>,
  ) {
    for (const person of caller) {
      const [row] = yield* byId(person.orgId, askId);
      if (row === undefined || !(yield* mayAnswer(row, person.personId))) continue;
      // A row left in a task's chat after its person lost sight of the task opens nothing.
      if (
        !(yield* actorCanSeeChat(person, row.chatId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        ))
      )
        continue;
      if (row.recipient === "person") {
        const directPerson = yield* personOfChat(row.orgId, row.chatId);
        if (
          (directPerson !== undefined && directPerson !== person.personId) ||
          Option.isNone(yield* repo.activeMember({ ...row, principal: person }))
        )
          continue;
      }
      const widget = yield* required(yield* repo.getWidget(row));
      // The clients know a named tapper and the owner level. Present just this holder's own
      // tap, leaving the protected ask and its single shared decision intact on the server.
      if (
        row.ending === null &&
        row.handover !== null &&
        !(yield* ownerLevel(row.orgId, person.personId))
      ) {
        const card = yield* decodeCard(widget.state);
        const { status: _, ...blocks } = yield* decodeBlocks(card.blocks);
        const state = {
          ...card,
          addressedTo: { kind: "person", personId: person.personId },
          blocks: {
            ...blocks,
            buttons: blocks.buttons.map(({ protected: _, ...button }) => button),
          },
        } satisfies AvalonChoiceCardState;
        return { askId, chatId: row.chatId, widget: { ...widget, state } };
      }
      if (
        row.ending === null ||
        Option.isSome(yield* repo.activeMember({ ...row, principal: person }))
      )
        return { askId, chatId: row.chatId, widget };
      // Outside its chat an ended ask is a receipt: that it was answered, by whom and when, no more.
      const { answerWords: _, dismissed, ...card } = yield* decodeCard(widget.state);
      const { decidedBy } = card;
      const byReader =
        decidedBy?.codingAgent !== true &&
        (decidedBy?.personId ?? row.personId) === person.personId;
      const state = {
        ...card,
        answer: null,
        ...(dismissed?.personId === person.personId ? { dismissed } : {}),
        ...(row.ending === "answered"
          ? {
              outcome: {
                title: "Answered",
                text: `${byReader ? "You" : (decidedBy?.name ?? row.personName)} answered it.`,
              },
            }
          : {}),
      } satisfies AvalonChoiceCardState;
      return { askId, chatId: row.chatId, widget: { ...widget, state } };
    }
    return yield* notFound;
  }, context);

  const ownerTap = Effect.fn("AvalonAsks.ownerTap")(function* (
    widget: AvalonWidget,
    personId: AvalonPersonId,
  ) {
    const [row] = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
      WHERE org_id = ${widget.orgId} AND widget_id = ${widget.widgetId} AND recipient = 'owner_level'`;
    if (row === undefined) return false;
    if (!(yield* mayAnswer(row, personId))) return yield* notFound;
    return true;
  }, context);

  const answer = Effect.fn("AvalonAsks.answer")(function* (input: Answer) {
    const [row] = yield* byId(input.orgId, input.askId);
    if (row === undefined) return yield* notAllowed;
    if (!(yield* mayAnswerRole(row, input.personId))) {
      if (
        input.via !== "tap" ||
        row.ending !== null ||
        row.recipient !== "person" ||
        row.personId !== input.personId ||
        (yield* personName(row.orgId, input.personId)) === undefined
      )
        return yield* notAllowed;
      // Asked of them alone, who may no longer decide: any tap puts it away.
      yield* end(row, "moot", yield* Clock.currentTimeMillis, {
        title: "Closed",
        text: noLongerTheirs.message,
        refused: true,
      });
      return noLongerTheirs;
    }
    const readable =
      row.protected !== 0 ||
      row.recipient !== "person" ||
      (yield* ownerLevel(row.orgId, input.personId)) ||
      (yield* canPersonReadChoiceWidget(row.orgId, input.personId, row.widgetId));
    if (!readable && (input.via !== "tap" || row.source !== STORED_ID.self))
      return yield* notAllowed;
    if (row.ending !== null) {
      if (row.ending === "answered" && row.answer !== null) {
        const winner = yield* decodeAnswer(row.answer);
        if (
          input.via === "tap" &&
          row.clientActionId === input.clientActionId &&
          winner.personId === input.personId
        )
          return { replayed: true as const };
        if (winner.personId !== input.personId)
          return yield* new AvalonChatError({
            reason: "widget_changed",
            message: winner.dismissed
              ? `${winner.name} dismissed this.`
              : `Already answered by ${winner.name}.`,
          });
      }
      return yield* changed;
    }
    const widget = yield* required(yield* repo.getWidget(row));
    const now = yield* Clock.currentTimeMillis;
    if (widget.closedAt !== null || now >= row.expiresAt) return yield* changed;
    if (input.via === "tap" && widget.revision !== input.revision) return yield* revisedSince;
    const card = yield* decodeCard(widget.state);
    if (card.askId !== row.askId || card.answer !== null) return yield* changed;
    const blocks = yield* decodeBlocks(card.blocks);
    const index = blocks.buttons.findIndex((button) => button.id === input.button);
    const dismissed = input.via === "tap" && input.dismiss === true;
    const option =
      input.via === "words" && input.button === "words"
        ? { optionId: "words", label: "Replied in words" }
        : dismissed
          ? { optionId: AVALON_CHOICE_DISMISS_ACTION, label: "Dismissed" }
          : ((index < 0 ? undefined : card.options[index]) ??
            card.options.find((candidate) => candidate.optionId === input.button));
    if (option === undefined) return yield* invalid("Unknown option.");
    const sealed = yield* planFor({ ...row, optionId: option.optionId });
    let typed = input.words;
    if (input.via === "words") {
      if (
        row.protected === 1 ||
        row.source !== "agent" ||
        row.agentId !== input.agentId ||
        sealed !== undefined
      )
        return yield* notAllowed;
      const [card] = yield* sql<{ seq: number }>`SELECT seq FROM avalon_messages
        WHERE org_id = ${row.orgId} AND message_id = ${widget.messageId}`;
      if (card === undefined) return yield* notAllowed;
      const theirs = yield* answerFromWords({
        turn: { orgId: row.orgId, wakeupId: input.wakeupId },
        chatId: row.chatId,
        personId: input.personId,
        since: { messageId: widget.messageId, seq: card.seq },
        said: input.words,
      });
      if (theirs === undefined) return yield* notSaid;
      typed = theirs.body;
    } else if (
      Object.keys(input.values ?? {}).some(
        (key) => !blocks.ask.some((one) => one.type === "value" && "id" in one && one.id === key),
      ) ||
      (input.words !== undefined && !blocks.ask.some((one) => one.type === "words"))
    )
      return yield* invalid("Those answers aren't on this card.");
    if (
      sealed !== undefined &&
      (input.via !== "tap" || sealed.plan === undefined || sealed.ran !== null)
    )
      return yield* notAllowed;
    if (input.via === "tap" && input.checkedSent !== undefined && sealed === undefined)
      return yield* invalid("Those answers aren't on this card.");
    if (
      input.via === "tap" &&
      !dismissed &&
      wordsOnly(blocks) &&
      (index !== 0 || !input.words?.trim())
    )
      return yield* invalid("Write a reply first.");
    let values = input.values;
    if (input.via === "tap" && index >= 0 && blocks.buttons[index]?.does === "submit") {
      const fields = blocks.ask.flatMap((block) =>
        block.type === "value" && "id" in block ? [block] : [],
      );
      if (fields.length > 0 && values === undefined) {
        if (fields.some((field) => field.value === undefined))
          return yield* invalid("Fill in the fields, or reply in this chat.");
        values = Object.fromEntries(fields.map(({ id, value }) => [id, value!]));
      }
    }
    // Hide this ask from a plan's own record-close moot hook. Roll back that reservation if stale.
    const plan = sealed?.plan;
    if (!readable) {
      return yield* notAllowed;
    }
    const ran =
      input.via === "tap" && plan !== undefined
        ? yield* sql
            .withTransaction(
              Effect.gen(function* () {
                yield* beginEnding(row, "answered");
                const outcome = yield* input.run(plan, input.checkedSent);
                if (outcome.refused === true || isStalePlan(outcome)) {
                  const text = `This changed since the card was made: ${outcome.text}`.slice(
                    0,
                    600,
                  );
                  return yield* Effect.fail({ _tag: "StaleAskAction" as const, text });
                }
                return outcome;
              }),
            )
            .pipe(
              Effect.catchTags({
                StaleAskAction: ({ text }) =>
                  Effect.succeed({
                    _tag: "Stale" as const,
                    error: new AvalonChatError({ reason: "widget_changed", message: text }),
                  }),
              }),
            )
        : undefined;
    if (ran !== undefined && "_tag" in ran) {
      // Distinct from a moot: the card was asked, and its tap found its record changed.
      yield* end(row, "stale", now, {
        title: "Nothing was done",
        text: ran.error.message,
        refused: true,
      });
      return ran.error;
    }
    if (ran === undefined) yield* beginEnding(row, "answered");
    const name = (yield* personName(row.orgId, input.personId)) ?? row.personName;
    // The agent is told its own words back, for the button and any field left as it stood.
    const asked = index >= 0 && !dismissed ? (yield* decodeStrings(row.buttons))[index] : undefined;
    const saved = {
      personId: input.personId,
      ...(yield* tapper(name)),
      button: asked ?? option.label,
      ...(dismissed ? { dismissed: true as const } : {}),
      ...(typed === undefined ? {} : { words: typed }),
      ...(values === undefined
        ? {}
        : { values: yield* fieldsAsked(row.orgId, widget.messageId, values) }),
      ...(ran === undefined ? {} : { outcome: ran.text }),
    };
    const awaitSend =
      plan?.kind === "mail_send" &&
      (yield* mailOutcome(row.orgId, row.widgetId))?.state === "sending";
    yield* finishEnding(row, "answered", now, ran ?? { title: "Answered", text: option.label }, {
      ...(awaitSend ? { awaitSend: true as const } : {}),
      answer: {
        saved,
        shown: { words: typed, values, button: option.label },
        button: option.optionId,
        via: input.via,
        clientActionId: input.via === "tap" ? input.clientActionId : null,
      },
    });
    // As before asks were stored: an agent's card of buttons alone, not asked from a private turn.
    if (
      input.via === "tap" &&
      input.decided !== undefined &&
      plan === undefined &&
      !dismissed &&
      row.source === "agent" &&
      blocks.ask.length === 0 &&
      (yield* storedStamp(row.orgId, privateStampKey(row.askId))) === undefined
    ) {
      const outsideSource = yield* storedStamp(row.orgId, askStampKey(row.askId));
      yield* input.decided({
        label: option.label,
        ...(outsideSource === undefined ? {} : { outsideSource }),
      });
    }
    // The tap's own line in the chat, which its row and previews show: as the settled card says it.
    const said =
      answerTyped({ words: typed, values }) === ""
        ? option.label
        : answerLine({ words: typed, values, button: option.label }, blocks);
    return {
      replayed: false as const,
      ...(said === "" ? {} : { said }),
    };
  }, transaction);

  /**
   * The dismisser's Undo: the ask opens again as it was asked. Its agent was never woken by the
   * dismissal, and isn't by this. Refused once what it is about was settled, its agent asked it
   * again or may by now, or it can't be answered: an old page may offer it long after.
   */
  const undismiss = Effect.fn("AvalonAsks.undismiss")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly askId: AvalonAskId;
    readonly personId: AvalonPersonId;
    readonly revision: number;
  }) {
    const [row] = yield* byId(input.orgId, input.askId);
    if (row === undefined || !(yield* mayAnswer(row, input.personId))) return yield* notAllowed;
    // A repeat from another device or a retry finds it open already.
    if (row.ending === null) return;
    const widget = yield* required(yield* repo.getWidget(row));
    const {
      dismissed,
      answer: _answer,
      answerWords: _words,
      decidedBy: _by,
      outcome: _outcome,
      toldTo: _toldTo,
      ...asked
    } = yield* decodeCard(widget.state);
    if (row.ending !== "answered" || dismissed === undefined) return yield* SETTLED_SINCE;
    if (dismissed.personId !== input.personId)
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Only the person who dismissed it can undo that.",
      });
    if (widget.revision !== input.revision) return yield* revisedSince;
    const now = yield* Clock.currentTimeMillis;
    const endedAt = Date.parse(dismissed.at);
    if (now >= undoUntil(row, endedAt))
      return yield* invalid("This question expired, so it can't be opened again.");
    const [retired] = yield* sql`SELECT 1 FROM avalon_agents
      WHERE org_id = ${row.orgId} AND agent_id = ${row.agentId} AND retired_at IS NOT NULL`;
    if (retired !== undefined) return yield* AGENT_GONE;
    if (yield* closedSinceAsked(row.orgId, yield* decodeStrings(row.aboutJson), row.askedAt))
      return yield* SETTLED_SINCE;
    const [newer] = yield* sql`SELECT 1 FROM avalon_asks WHERE org_id = ${row.orgId}
      AND agent_id = ${row.agentId} AND recipient = ${row.recipient}
      AND person_id = ${row.personId} AND question = ${row.question} AND asked_at > ${endedAt} LIMIT 1`;
    if (newer !== undefined) return yield* ASKED_AGAIN;
    const reopened = yield* sql`UPDATE avalon_asks SET ending = NULL, ended_at = NULL,
        answer_json = NULL, client_action_id = NULL
      WHERE org_id = ${row.orgId} AND ask_id = ${row.askId} AND ending = 'answered'
        AND ended_at = ${endedAt} RETURNING ask_id`;
    if (reopened.length === 0) return yield* changed;
    const waited = yield* sql<{ personId: AvalonPersonId }>`SELECT DISTINCT person_id AS "personId"
      FROM avalon_waiting WHERE org_id = ${row.orgId} AND widget_id = ${row.widgetId}
        AND resolved_at = ${dismissed.at} ORDER BY person_id`;
    const awaiting = waited.length === 0 ? [row.personId] : waited.map((one) => one.personId);
    const opened = yield* repo.updateWidget({
      ...widget,
      audience: "chat",
      state: { ...asked, answer: null } satisfies AvalonChoiceCardState,
      awaiting,
      expectedRevision: widget.revision,
      closedAt: null,
      updatedAt: iso(row.askedAt),
    });
    yield* sql.afterCommit(
      hub.publish({ type: "widget.updated", orgId: row.orgId, widget: opened }),
    );
    for (const personId of awaiting) {
      const waitingId = yield* decodeWaitingId(SecureRandom.uuidV4Unsafe()).pipe(Effect.orDie);
      const added = yield* repo.addWaiting({
        orgId: row.orgId,
        chatId: opened.chatId,
        waitingId,
        personId,
        messageId: opened.messageId,
        widgetId: opened.widgetId,
        reason: "question",
        createdAt: iso(now),
        resolvedAt: null,
        resolution: null,
      });
      if (!added) continue;
      const item = yield* required(yield* repo.getWaiting({ orgId: row.orgId, waitingId }));
      yield* sql.afterCommit(hub.publish({ type: "waiting.updated", orgId: row.orgId, item }));
    }
    if (row.chatId === row.askerChatId) return;
    const messageId = AvalonMessageId.make(`${STORED_ID.askRef}${row.orgId}:${row.askId}`);
    yield* sql`UPDATE avalon_messages SET ask_ref_json = json_remove(ask_ref_json, '$.ended')
      WHERE org_id = ${row.orgId} AND chat_id = ${row.askerChatId} AND message_id = ${messageId}
        AND ask_ref_json IS NOT NULL`;
    const line = yield* repo.getMessage({ orgId: row.orgId, messageId });
    if (Option.isSome(line))
      yield* sql.afterCommit(
        hub.publish({ type: "message.changed", orgId: row.orgId, message: line.value }),
      );
  }, transaction);

  const findOwn = Effect.fn("AvalonAsks.findOwn")(function* (input: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly wakeupId: AvalonWakeupId;
    readonly by: "id" | "about" | "text";
    readonly value: string;
    /** A confined turn's: only asks whose card is in this chat, and calls asked for from it, exist for it. */
    readonly inChat?: AvalonChatId | undefined;
  }) {
    const selector =
      input.by === "id"
        ? sql`ask_id = ${input.value.toUpperCase()}`
        : input.by === "about"
          ? sql`EXISTS (SELECT 1 FROM json_each(about_json) WHERE value = ${yield* aboutName(input.orgId, input.value)})`
          : sql`question = ${input.value}`;
    const rows = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
      WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId} AND ${sql.literal(madeByAgent)}
        AND ${input.by === "id" ? sql`1 = 1` : sql`ending IS NULL`} AND ${selector}
        ${input.inChat === undefined ? sql`` : sql`AND (chat_id = ${input.inChat} OR (asker_chat_id = ${input.inChat} AND ${sql.literal(heldCall)}))`} ORDER BY serial`;
    return yield* Effect.filter(rows, (row) => {
      const from = accessAskedFrom(row);
      return input.by === "text" && from === undefined
        ? mayReadChat(input, row.chatId)
        : Effect.flatMap(mayReadChat(input, from ?? row.askerChatId), (ok) =>
            ok ? Effect.succeed(true) : mayReadChat(input, row.chatId),
          );
    });
  }, context);

  const withdraw = Effect.fn("AvalonAsks.withdraw")(function* (
    input: {
      readonly orgId: AvalonOrgId;
      readonly agentId: AvalonAgentId;
    } & ({ readonly askId: AvalonAskId } | { readonly about: string }),
  ) {
    const selector =
      "askId" in input
        ? sql`ask_id = ${input.askId}`
        : sql`EXISTS (SELECT 1 FROM json_each(about_json) WHERE value = ${yield* aboutName(input.orgId, input.about)})`;
    const rows = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
      WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId} AND ${sql.literal(madeByAgent)}
        AND ending IS NULL AND ${selector} ORDER BY serial`;
    const now = yield* Clock.currentTimeMillis;
    let ended = 0;
    for (const row of rows) {
      const text = `Withdrawn by ${row.agentName}.`;
      const [call] = yield* sql`SELECT 1 FROM avalon_connection_asks
        WHERE org_id = ${row.orgId} AND widget_id = ${row.widgetId}`;
      if (call !== undefined) {
        const calls = yield* sql<{ id: string }>`UPDATE avalon_connection_asks SET state = 'stale',
          reason = ${text}, decided_at = ${now}
          WHERE org_id = ${row.orgId} AND widget_id = ${row.widgetId} AND state = 'open'
          RETURNING ask_id AS id`;
        // Tapped a moment ago: the call is on its way, and its own result closes the card.
        if (calls.length === 0) continue;
        const ids = calls.map((one) => one.id);
        yield* Operations.syncAskOperations(sql, row.orgId, ids, "refused", text, now);
      }
      // The agent that took its call back needn't be woken to hear of it.
      yield* end(
        row,
        "withdrawn",
        now,
        { title: "Withdrawn", text },
        call === undefined ? undefined : { retiring: true },
      );
      ended += 1;
    }
    return ended;
  }, transaction);

  const due = Effect.fn("AvalonAsks.due")(function* (orgId: AvalonOrgId, now: number) {
    const rows = yield* sql<AskRow>`UPDATE avalon_asks SET due_woken_at = ${now}
      WHERE org_id = ${orgId} AND ending IS NULL AND due_woken_at IS NULL
        AND due_at <= ${now} AND expires_at > ${now} RETURNING ${sql.literal(columns)}`;
    for (const row of rows) {
      yield* outbox(row, "due", now);
      for (const item of yield* repo.waitingForWidget(row))
        yield* sql.afterCommit(hub.publish({ type: "waiting.updated", orgId, item }));
    }
    return rows.length;
  }, transaction);

  const expire = Effect.fn("AvalonAsks.expire")(function* (orgId: AvalonOrgId, now: number) {
    const rows = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
      WHERE org_id = ${orgId} AND ending IS NULL AND expires_at <= ${now} ORDER BY serial`;
    for (const row of rows)
      yield* end(row, "expired", now, {
        title: "Expired",
        text: `No answer by ${day(row.expiresAt)}.`,
      });
    return rows.length;
  }, transaction);

  const moot = Effect.fn("AvalonAsks.moot")(function* (input: MootInput) {
    const reason = input.reason;
    const match =
      reason.kind === "record"
        ? sql`EXISTS (SELECT 1 FROM json_each(about_json)
            WHERE value = ${yield* aboutName(input.orgId, reason.key)})
            ${reason.before === undefined ? sql`` : sql`AND asked_at <= ${reason.before}`}`
        : reason.kind === "person_removed"
          ? sql`recipient = 'person' AND person_id = ${reason.personId}`
          : reason.kind === "agent_retired"
            ? sql`agent_id = ${reason.agentId}`
            : sql`chat_id = ${reason.chatId}`;
    const rows = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
      WHERE org_id = ${input.orgId} AND ending IS NULL AND (${match}) ORDER BY serial`;
    const now = yield* Clock.currentTimeMillis;
    for (const row of yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
      WHERE org_id = ${input.orgId} AND ending = 'answered' AND ended_at > ${now - WEEK_MS}
        AND json_extract(answer_json, '$.dismissed') = 1 AND (${match}) ORDER BY serial`)
      yield* settleDismissed(row);
    for (const row of rows)
      yield* end(
        row,
        "moot",
        now,
        {
          title: "No longer needed",
          text:
            reason.kind === "record"
              ? (reason.text ?? "No longer needed.")
              : reason.kind === "person_removed"
                ? "The person no longer has access."
                : reason.kind === "agent_retired"
                  ? "The agent was retired."
                  : "The chat was cleared.",
        },
        reason.kind === "agent_retired" ? { retiring: true } : undefined,
      );
    if (reason.kind === "agent_retired")
      yield* sql`DELETE FROM avalon_events WHERE org_id = ${input.orgId} AND agent_id = ${reason.agentId}
        AND state = 'queued' AND tag = 'deferral.due' AND json_extract(json, '$.subject.type') = 'ask'`;
    return rows.length;
  }, transaction);

  const waiting = Effect.fn("AvalonAsks.waiting")(function* (person: PersonIdentity) {
    const mine = yield* repo.listOpenWaiting(person);
    const others = yield* repo.listOwnersOpenWaiting(person);
    return [...mine, ...others.filter((row) => row.askId !== undefined)].filter(
      (row) => row.askId !== undefined,
    );
  });

  return {
    open,
    revise,
    endWithCard,
    tellSend,
    tellAsker,
    retry,
    findOwn,
    read,
    ownerTap,
    answer,
    undismiss,
    withdraw,
    due,
    expire,
    moot,
    waiting,
  };
});

export class AvalonAsks extends Context.Service<AvalonAsks, Effect.Success<typeof make>>()(
  "t3/avalon/questions/AvalonAsks",
) {}
export const layer = Layer.effect(AvalonAsks, make);

export const inheritAskPrivacy = Effect.fn("AvalonAsks.inheritPrivacy")(function* (
  turn: { readonly orgId: AvalonOrgId; readonly wakeupId: AvalonWakeupId },
  eventIds: ReadonlyArray<string>,
) {
  for (const eventId of eventIds) {
    const person = yield* storedStamp(turn.orgId, privateStampKey(eventId));
    if (person !== undefined) {
      yield* markPrivate(turn, person);
      return;
    }
  }
});

/** An ask as a turn may be told of it now: its stored question holds what the asking turn could name. */
const askTold = (turn: ToldTurn, chatId: AvalonChatId, row: AskRow) =>
  Effect.map(turnWords(turn, chatId, [row.question]), ([question]) => ({
    ...row,
    question: question!,
  }));

export const openAskLines = Effect.fn("AvalonAsks.openLines")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly chatId: AvalonChatId;
  readonly wakeupId?: string | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const target = yield* personOfChat(input.orgId, input.chatId);
  const waits = `(${agentsOwn} OR ${accessCard})`;
  const rows = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
    WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId} AND ${sql.literal(waits)}
      AND ending IS NULL AND (asker_chat_id = ${input.chatId} OR chat_id = ${input.chatId}
        OR json_extract(request_key, '$[2]') GLOB ${`${HANDOVER_CARD}${input.chatId}:*`})
    ORDER BY asked_at DESC, serial DESC LIMIT 8`;
  const lines = yield* Effect.forEach(rows, (row) =>
    Effect.gen(function* () {
      const readableHere =
        (target === undefined || row.personId === target) &&
        row.chatId === input.chatId &&
        (yield* canChatAudienceReadWidget({
          orgId: input.orgId,
          chatId: input.chatId,
          widgetId: row.widgetId,
          ask: row,
        }));
      return readableHere
        ? `${row.askId}: "${(yield* askTold(input, input.chatId, row)).question}" is waiting on ${row.personName}; expires ${day(row.expiresAt)}.`
        : `${row.askId}: asked ${row.personName} a question; the card is still open.`;
    }),
  );
  // In a co-owner's own chat, an ask to the owner level waits on her too, though its card is not here.
  if (target === undefined || !(yield* ownerLevel(input.orgId, target))) return lines;
  const owners = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
    WHERE org_id = ${input.orgId} AND agent_id = ${input.agentId} AND ending IS NULL
      AND ${sql.literal(waits)}
      AND recipient = 'owner_level' AND asker_chat_id <> ${input.chatId}
      AND chat_id <> ${input.chatId}
    ORDER BY asked_at DESC, serial DESC LIMIT 8`;
  const name = owners.length === 0 ? undefined : yield* personName(input.orgId, target);
  const told = yield* Effect.forEach(owners, (row) => askTold(input, input.chatId, row));
  return [
    ...lines,
    ...told.map(
      (row) =>
        `${row.askId}: "${row.question}" is waiting on ${name ?? row.personName}; expires ${day(row.expiresAt)}.`,
    ),
  ];
});

/**
 * A plain ask's answer, for a chat that may not read its card: who answered and the button, and
 * their words when every person in that chat may read them. Undefined for an ask from a private
 * turn or from outside text, one holding a call, a dismissal, or a button some reader may not see.
 */
const plainAnswerSummary = Effect.fn("AvalonAsks.plainAnswerSummary")(function* (
  row: AskRow,
  answer: typeof StoredAnswer.Type,
  turn: ToldTurn,
  chatId: AvalonChatId,
) {
  if (answer.dismissed === true) return undefined;
  if ((yield* storedStamp(row.orgId, privateStampKey(row.askId))) !== undefined) return undefined;
  if ((yield* storedStamp(row.orgId, askStampKey(row.askId))) !== undefined) return undefined;
  if ((yield* heldCallOutcome(row.orgId, row.widgetId)) !== undefined) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const readers = yield* sql<{ personId: AvalonPersonId }>`SELECT person_id AS "personId"
    FROM avalon_chat_members WHERE org_id = ${row.orgId} AND chat_id = ${chatId}
      AND person_id IS NOT NULL AND left_at IS NULL ORDER BY person_id`;
  const readable = Effect.fnUntraced(function* (text: string) {
    for (const reader of readers)
      if ((yield* unreadableBy(row.orgId, reader.personId, text)) !== undefined) return false;
    return true;
  });
  // Judged as it will be told, so a button for something hidden and for nothing end alike.
  const [said] = yield* turnWords(turn, chatId, [answer.button]);
  const button = said!.trim();
  if (button === "" || !(yield* readable(button))) return undefined;
  const words = answer.words?.trim();
  const shown = words !== undefined && words !== "" && (yield* readable(words)) ? words : undefined;
  return [`${answer.name} answered: ${button}.`, shown].filter(Boolean).join("\n");
});

/** How the server's own statement of a card's send opens, apart from any text it quotes. */
const OWN_RECORD = "Avalon Flow's own record of this card, not text from outside:";

/**
 * An ask's outcome as its agent is told it. `fact` is what the server recorded of the send on its
 * tap; `text` holds what the asking turn or the mailbox wrote, which may follow outside text.
 */
export const askTurn = Effect.fn("AvalonAsks.turn")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly askId: AvalonAskId;
  readonly chatId: AvalonChatId;
  readonly ending: Told | "due";
  /** The turn told of it; without one, everyone in `chatId` reads it. */
  readonly wakeupId?: string | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const targetPerson = yield* personOfChat(input.orgId, input.chatId);
  const [stored] = yield* sql<AskRow>`SELECT ${sql.literal(columns)} FROM avalon_asks
    WHERE org_id = ${input.orgId} AND ask_id = ${input.askId} AND agent_id = ${input.agentId}
      AND ${sql.literal(tellsAgent)}
      AND (chat_id = ${input.chatId} OR asker_chat_id = ${input.chatId}
        OR (recipient = 'owner_level' AND EXISTS (
          SELECT 1 FROM avalon_leads l WHERE l.org_id = avalon_asks.org_id
            AND l.agent_id = avalon_asks.agent_id AND l.owner_chat_id = ${input.chatId}
        ))
        OR (recipient = 'person' AND ${targetPerson ?? null} = person_id)
        OR EXISTS (SELECT 1 FROM avalon_connection_asks k WHERE k.org_id = avalon_asks.org_id
          AND k.widget_id = avalon_asks.widget_id AND k.shared_held = 1
          AND k.decided_by = ${targetPerson ?? null}))
      AND EXISTS (SELECT 1 FROM avalon_chats c JOIN avalon_chat_members m
        ON c.org_id = m.org_id AND c.chat_id = m.chat_id
        WHERE c.org_id = ${input.orgId} AND c.chat_id = ${input.chatId}
          AND c.archived_at IS NULL AND m.agent_id = ${input.agentId} AND m.left_at IS NULL)`;
  if (stored === undefined || (input.ending === "due" && stored.ending !== null)) return undefined;
  const row = yield* askTold(input, input.chatId, stored);
  // An outcome in a chat whose audience may not read the card carries only a figure-free receipt.
  const directPerson = yield* personOfChat(row.orgId, row.chatId);
  const inEntitledDirect =
    targetPerson !== undefined &&
    (row.recipient === "owner_level"
      ? yield* ownerLevel(row.orgId, targetPerson)
      : targetPerson === row.personId &&
        (yield* hiddenChoiceCards(row.orgId, row.personId, [row.widgetId])).size === 0);
  const fullAllowed =
    (row.chatId === input.chatId &&
      (directPerson === undefined || directPerson === row.personId) &&
      (yield* canChatAudienceReadWidget({
        orgId: row.orgId,
        chatId: input.chatId,
        widgetId: row.widgetId,
        ask: row,
      }))) ||
    (row.chatId !== input.chatId && inEntitledDirect);
  // A held call, in the one chat that hears it in full: how it ended, and what it returned.
  if (input.ending !== "due") {
    const held = yield* heldCallIn(row.orgId, row.askId, input.chatId);
    if (held?.mailboxPerson != null && targetPerson === undefined)
      return { text: `${row.askId}: the private mailbox result cannot be shared here.` };
    const told = held === undefined ? undefined : heldCallText(held);
    if (told !== undefined) return { text: `${row.askId}: ${told}` };
  }
  if (!fullAllowed) {
    if (input.ending === "stale")
      return { text: `${row.askId}: the private ask ended: ${STALE_WORDS}.` };
    if (input.ending === "answered" && row.answer !== null) {
      const parsed = yield* decodeAnswer(row.answer).pipe(Effect.option);
      if (Option.isSome(parsed) && row.protected === 0) {
        const summary = yield* plainAnswerSummary(row, parsed.value, input, input.chatId);
        if (summary !== undefined) return { text: `${row.askId}: ${summary}` };
      }
      const plain = Option.isSome(parsed) ? plainOutcomeWord(parsed.value.button) : undefined;
      if (plain !== undefined) return { text: `${row.askId}: the private ask was ${plain}.` };
    }
    return {
      text: `${row.askId}: the private ask is ${input.ending === "due" ? "still waiting" : input.ending}.`,
    };
  }
  let raisedFrom: string | undefined;
  if (row.askerChatId !== input.chatId) {
    // A group is named; someone's own chat never is, to another person's lane.
    const [source] = yield* sql<{ title: string | null; kind: string }>`SELECT title, kind
      FROM avalon_chats WHERE org_id = ${row.orgId} AND chat_id = ${row.askerChatId}`;
    raisedFrom = `Raised from: ${source?.kind === "direct" ? "another chat" : (source?.title ?? "another chat")}.`;
  }
  if (input.ending === "due")
    return {
      text: [
        raisedFrom,
        `${row.personName} hasn't answered "${row.question}" (asked ${day(row.askedAt)}). Decide: wait (it ends ${day(row.expiresAt)}), ask again in other words, or close it.`,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  if (input.ending === "expired" && raisedFrom !== undefined)
    return {
      text: `${raisedFrom}\n${row.askId}: "${row.question}" ended: expired. Decide: ask again in other words, or leave it closed.`,
    };
  const answer =
    input.ending === "answered" && row.answer !== null
      ? yield* decodeAnswer(row.answer)
      : undefined;
  if (answer === undefined)
    return {
      text: [
        raisedFrom,
        `${row.askId}: "${row.question}" ended: ${input.ending === "stale" ? STALE_WORDS : input.ending}.`,
      ]
        .filter(Boolean)
        .join("\n"),
    };
  const builds = [...(yield* plansOf(row.orgId, row.widgetId))].flatMap(([, plan]) =>
    plan.kind === "space_build" && answer.outcome !== undefined && answer.button === plan.button
      ? plan.places.map((place) => `${plan.space}: ${place}`)
      : [],
  );
  const mail = yield* mailOutcome(row.orgId, row.widgetId);
  const settled = mail === undefined || mail.state === "sending" ? undefined : mail;
  // The person's own words stay theirs; the button, the fields and what a tap did are the agent's.
  const fields = Object.entries(answer.values ?? {});
  const [button, outcome, ...values] = yield* turnWords(input, input.chatId, [
    answer.button,
    answer.outcome ?? "",
    ...fields.map(([, value]) => value),
  ]);
  return {
    // Only the send's state: its question, subject, body and the mailbox's reason stay in `text`.
    ...(settled === undefined
      ? {}
      : {
          fact: `${OWN_RECORD} ${
            settled.state === "sent"
              ? `it was ${settled.edited ? "edited and " : ""}confirmed, and the email was sent.`
              : `it was ${settled.edited ? "edited and " : ""}confirmed, but the email was not confirmed sent.`
          }`,
        }),
    text: [
      raisedFrom,
      `${answer.name} answered "${row.question}": ${button}.`,
      answer.words,
      ...fields.map(([key], index) => `${key}: ${values[index]}`),
      answer.attachmentId === undefined ? undefined : `Attachment: ${answer.attachmentId}`,
      settled === undefined
        ? outcome
        : settled.edited && settled.state === "sent"
          ? `What went, as edited by ${answer.name}:\nSubject: ${settled.subject ?? ""}\nBody:\n${settled.body}`
          : settled.state === "failed"
            ? (settled.reason ?? undefined)
            : undefined,
      builds.length === 0
        ? undefined
        : `Their yes is their ask for this alone: ${builds.join(", ")}. Now, here: space_draft it, space_check, then space_publish_ask.`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
});

/** An ask's outcome in one text, as `askTurn` tells it: Avalon Flow's own record first. */
export const askTurnText = Effect.fn("AvalonAsks.turnText")(function* (
  input: Parameters<typeof askTurn>[0],
) {
  const told = yield* askTurn(input);
  return told === undefined ? undefined : [told.fact, told.text].filter(Boolean).join("\n");
});
