import { sha256Hex } from "../shortHash.ts";
import {
  type AvalonAgentId,
  AvalonChatError,
  type AvalonChatId,
  AvalonChoiceOption,
  AvalonMessageId,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import { AvalonText, AvalonTrimmedText } from "@t3tools/contracts/baseSchemas";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { oneLine as flat } from "../text.ts";
import { storedClientId } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { cardForReaders, keepCardNames } from "../chat/refNames.ts";
import { turnWords } from "../chat/turnWords.ts";
import type { AgentIdentity } from "../chat/AvalonIdentity.ts";
import {
  aborted,
  askersDirectChat,
  effectiveAudience,
  mayReadChat,
  turnAsker,
  turnPeople,
} from "../lead/Audience.ts";
import { holdFor } from "../triggers/quietHold.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import { directKey } from "../lead/LeadAccess.ts";
import type { AvalonLevelGate } from "../lead/LevelGate.ts";
import { OUTSIDE_ASK, outsideStamp, stampEvent } from "../lead/OutsideContent.ts";
import { outsideBar } from "../lead/ownFiles.ts";
import { OUTSIDE_WORDS_REFUSAL } from "./answerFromWords.ts";
import * as Reach from "../lead/Reach.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { signedIn } from "../people/signedIn.ts";
import { personMiss, personNamed } from "../people/personNamed.ts";
import { laneFor } from "../reply/replyLane.ts";
import { AskDraftInput, choiceCardState } from "../widgets/choiceCard.ts";
import { DOC_BODY_MAX } from "../docs/docBody.ts";
import { DRAFT_TEXT_MAX, draftOpening, OPENING_MAX } from "../work/draftOpening.ts";
import { unreadableBy } from "../work/teamView.ts";
import { openToAll } from "../docs/homes.ts";
import {
  answeredEventId,
  approvalOf,
  CHANGES_FIRST,
  decodeStoredDraft,
  DRAFT_OPTIONS,
  DRAFT_WORDS,
  draftDetail,
  destinationRefusal,
  draftDocOf,
  draftLine,
  encodeStoredDraft,
  type StoredDraft,
  wholeDraft,
} from "./approval.ts";
import {
  askedBy,
  closeQuestion,
  draftCardsAbout,
  draftsOnHerCard,
  encodeHeldCard,
  hiddenQuestionText,
  openFor,
  openQuestionOutsideStamp,
  personClock,
  readQuestion,
  redoId,
  waitingRedrafts,
} from "./openQuestions.ts";
import { defaultDue, namedDue, normaliseAbout, normaliseIntent, raiseAt } from "./rules.ts";
import { typedBy } from "../chat/keySent.ts";
import {
  currentNames,
  extractSpaceRecordIds,
  recordTitle,
  resolveRecordForViewer,
  systemWho,
  whoFor,
} from "../spaceEngine/service/chatRefs.ts";
import type { Who } from "../spaceEngine/types.ts";

/** What an agent asks someone outside the chat: `avalon_ask`'s card, with no default or actions. */
export const AskPersonInput = Schema.Struct({
  to: AvalonTrimmedText.check(Schema.isMaxLength(120)),
  question: AvalonTrimmedText,
  options: Schema.optional(
    Schema.Array(
      Schema.Struct({
        label: AvalonChoiceOption.fields.label,
        kind: AvalonChoiceOption.fields.kind,
      }),
    ).check(Schema.isMinLength(2)),
  ),
  // A draft longer than its card carries is refused in words with the way on (`tooLongForCard`).
  detail: Schema.optional(AvalonText.check(Schema.isMaxLength(DOC_BODY_MAX))),
  by: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(10))),
  about: Schema.optional(
    Schema.Array(AvalonTrimmedText.check(Schema.isMaxLength(200))).check(Schema.isMaxLength(8)),
  ),
  intent: Schema.optional(AvalonTrimmedText.check(Schema.isMaxLength(120))),
  draft: Schema.optional(AskDraftInput),
});

/** What the agent is told when the person has never signed in: it waits, then lapses. */
const notSignedIn = (name: string) =>
  `${name} hasn't signed in to Avalon Flow yet: it waits in their chat with you, and if they haven't signed in by its day, it lapses and this chat is told. Their answer wakes you in their chat with you; Avalon Flow tells this chat when it is approved or made.`;

const NOTHING = "Nothing was asked.";
const refuse = (message: string) =>
  new AvalonChatError({ reason: "not_allowed", message: `${message} ${NOTHING}` });
/** What every ask path says after an outside read (`AvalonAsks.open`): it carries none of it. */
export const outsideAsk = new AvalonChatError({ reason: "invalid_state", message: OUTSIDE_ASK });
/**
 * A redraft in a turn that read outside text (`redoOf`): nothing goes up, and no card waiting on
 * her is answered from her words. A doc edit keeps its edit with `OUTSIDE_REDRAFT_NOTE`; a create
 * or an ask is refused as any ask is (`outsideAsk`).
 */
class AvalonOutsideRedraft extends Schema.TaggedError<AvalonOutsideRedraft>()(
  "AvalonOutsideRedraft",
  {},
) {}
export const OUTSIDE_REDRAFT_NOTE =
  "Saved, but this turn read outside text, so nothing went up for approval and no card was answered: leave the card for them to tap.";
const hash = sha256Hex;
/** Draft kinds a teammate files as her own card, which she sends up herself. */
const CARD_KINDS: ReadonlyArray<StoredDraft["kind"]> = ["mail", "post"];
const count = (n: number) => n.toLocaleString(AVALON_TEXT_LOCALE);
/**
 * Why a sent-up draft can't go on its card whole, and the way on, or `undefined` when it can: it
 * is never cut. The agent's own detail always goes whole. `owner` is who a draft goes up to.
 */
export const tooLongForCard = (length: number, owner: string | undefined) =>
  owner === undefined || length <= DRAFT_TEXT_MAX
    ? undefined
    : `This draft is ${count(length)} characters, and its card holds at most ${count(DRAFT_TEXT_MAX)} of it: file it with doc_create and draft instead, which keeps it whole and puts it to ${owner} from there.`;

/** The same thing asked of the same person: one intent, and a record in common unless one names none. */
const askedAgain = (
  asked: { readonly intent: string; readonly about: ReadonlyArray<string> },
  open: { readonly intent: string; readonly about: ReadonlyArray<string> },
) =>
  asked.intent !== "" && asked.intent === open.intent
    ? asked.about.length === 0 ||
      open.about.length === 0 ||
      asked.about.some((key) => open.about.includes(key))
    : asked.intent === "" && asked.about.some((key) => open.about.includes(key));

/**
 * A question card to one person outside the chat, for it: to anyone in the company who may
 * message the agent (`Reach`), from the owner side or from a teammate's own chat with it.
 * Checked against the people behind the turn, in the write's transaction; never after an outside
 * read (`OUTSIDE_ASK`). A retry returns the stored question.
 */
export const askPerson = Effect.fn("AvalonQuestions.askPerson")(function* (
  lead: AgentIdentity & { readonly wakeupId: AvalonWakeupId },
  input: typeof AskPersonInput.Type,
  deps: AskDeps,
) {
  // Refused before a redraft's card is looked for, let alone closed.
  if ((yield* outsideBar(lead)) !== undefined) return yield* outsideAsk;
  const of =
    input.draft === undefined
      ? undefined
      : yield* sentBack(lead, input.to, input.draft).pipe(
          Effect.catchTags({ AvalonOutsideRedraft: () => Effect.fail(outsideAsk) }),
        );
  if (of !== undefined)
    return yield* redo(lead, of, input.detail ?? "", deps).pipe(
      Effect.map((asked) => ({ ...asked, note: `This is ${redoRaised(of, asked.off)}` })),
      Effect.catchTags({
        AvalonChatError: (error) =>
          Effect.fail(
            new AvalonChatError({ reason: error.reason, message: redoRefused(of, error) }),
          ),
      }),
    );
  return yield* ask({ _tag: "turn", lead }, input, deps.chat, deps.gate.askTo);
});

export const askDraft = Effect.fn("AvalonQuestions.askDraft")(function* (
  lead: TurnLead,
  input: Omit<typeof AskPersonInput.Type, "intent" | "options" | "draft"> & {
    readonly draft: typeof AskDraftInput.Type;
  },
  deps: AskDeps,
) {
  return yield* askPerson(lead, { ...input, intent: `draft ${input.draft.kind}` }, deps);
});

/** The records a draft says it is for, as `who` sees them: "Tidewater Freight (clients:7)". */
const namedIn = Effect.fn("AvalonQuestions.namedIn")(function* (
  orgId: AvalonOrgId,
  who: Who,
  said: string | undefined,
) {
  if (said === undefined) return [];
  const ids = extractSpaceRecordIds(said);
  const found = yield* Effect.forEach(ids.length === 0 ? [said] : ids, (one) =>
    resolveRecordForViewer(orgId, who, one),
  );
  return found.flatMap((one) =>
    one === undefined ? [] : [{ recordId: one.id, title: recordTitle(one.cKind, one.row) }],
  );
});

/**
 * A draft put to the agent's owner in her own turn that is her redraft of one waiting on her
 * Changes first (`redoOf`): the same kind, for the record it names, or for any when it
 * names none, since a draft put to her is never anything but a redraft.
 */
const sentBack = Effect.fn("AvalonQuestions.sentBack")(function* (
  lead: TurnLead,
  to: string,
  draft: NonNullable<typeof AskPersonInput.Type.draft>,
) {
  const sql = yield* SqlClient.SqlClient;
  const [agent] = yield* sql<{ owner: AvalonPersonId }>`SELECT owner_person_id AS owner
    FROM avalon_agents WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}
      AND retired_at IS NULL`;
  const found = yield* personNamed(lead.orgId, to);
  if (agent === undefined || found._tag !== "found" || found.item.id !== agent.owner)
    return undefined;
  const subjects = yield* namedIn(lead.orgId, systemWho(), draft.for);
  // Naming the teammate there names no record: it is still hers.
  if (subjects.length !== 1 && extractSpaceRecordIds(draft.for ?? "").length > 0) return undefined;
  return yield* redoOf(
    { orgId: lead.orgId, agentId: lead.agentId, wakeupId: lead.wakeupId },
    { kind: draft.kind, recordId: subjects[0]?.recordId ?? null },
  );
});

const backFrom = (of: Redraft) =>
  `${of.draft.names.asker}'s ${DRAFT_WORDS[of.draft.kind]} back from ${of.draft.names.owner}'s Changes first`;
/** What the agent is told of its redraft that went back up (`redo`). */
export const redoRaised = (of: Redraft, off: OffAtPost) => {
  const { owner, asker } = of.draft.names;
  return `${backFrom(of)}, so Avalon Flow put it to ${owner} again with Approve and Changes first and told ${asker}.${off === undefined ? "" : ` ${didntRing(off)}`} Say in one line that it is back with ${owner} to approve; don't repeat the draft.`;
};
/** Why a card to someone off posted quiet (`holdFor`, as `AvalonChatService` posts it): no time. */
type OffAtPost = "quiet" | "off" | "away" | undefined;
const didntRing = (off: NonNullable<OffAtPost>) =>
  `It didn't ring, as they are ${off === "away" ? "away" : off === "quiet" ? "in quiet hours" : "outside their working hours"}.`;
/** What the agent is told when its redraft couldn't go back up, and why. */
export const redoRefused = (of: Redraft, error: AvalonChatError) =>
  `This is ${backFrom(of)}, but Avalon Flow couldn't put it to ${of.draft.names.owner} again: ${error.message}`;

/**
 * A teammate's own "Send to" on a draft card in their direct chat with the agent: the same ask,
 * from them, as their message there would have the agent make it. A second press finds the first.
 */
export const sendUpFromCard = Effect.fn("AvalonQuestions.sendUpFromCard")(function* (
  press: Omit<Press, "_tag" | "mayPost">,
  input: typeof AskPersonInput.Type,
  deps: {
    readonly chat: AskDeps["chat"];
    readonly gate: Pick<AvalonLevelGate["Service"], "askToOnPress">;
  },
) {
  const mayPost = deps.chat.mayPost(
    { _tag: "person", orgId: press.agent.orgId, personId: press.personId },
    press.chatId,
  );
  return yield* ask({ _tag: "press", ...press, mayPost }, input, deps.chat, deps.gate.askToOnPress);
});

type AskDeps = {
  readonly chat: Pick<
    AvalonChatService["Service"],
    "createDirect" | "notice" | "setDocCardSent" | "mayPost"
  >;
  readonly gate: Pick<AvalonLevelGate["Service"], "askTo">;
};
type Press = {
  readonly _tag: "press";
  readonly agent: AgentIdentity;
  readonly personId: AvalonPersonId;
  readonly chatId: AvalonChatId;
  readonly widgetId: string;
  /** Since the owner's last Changes first on what it sent, if any: a new round asks anew. */
  readonly round?: string | undefined;
  /** A post's service, by name, as the draft's card holds it. */
  readonly on?: string;
  /** The turn that wrote the card: what she wrote it from is hers here too (`draftSource`). */
  readonly madeIn?: AvalonWakeupId | undefined;
  /** A long draft's doc at its latest version, and that version's whole text. */
  readonly doc?: DraftDoc | undefined;
  /** Checks the press as a message of theirs in that chat would be checked (`send`). */
  readonly mayPost: ReturnType<AvalonChatService["Service"]["mayPost"]>;
};
type TurnLead = AgentIdentity & { readonly wakeupId: AvalonWakeupId };
/**
 * The doc version a long draft is, with its whole text: it goes up as its opening, bound to this
 * version (`StoredDraft.doc`).
 */
export type DraftDoc = {
  readonly recordId: string;
  readonly key: string;
  readonly version: number;
  readonly text: string;
};
/** A draft still waiting on the owner's Changes first, as `redoOf` found it. */
export type Redraft = {
  readonly questionId: string;
  readonly question: string;
  readonly about: ReadonlyArray<string>;
  readonly intent: string;
  readonly forChatId: AvalonChatId;
  readonly forPersonId: AvalonPersonId;
  readonly draft: StoredDraft;
};
type AskFrom =
  | { readonly _tag: "turn"; readonly lead: TurnLead }
  | Press
  /** The owner's turn redrafting one that waits on her Changes first: asked for its chat again. */
  | {
      readonly _tag: "redo";
      readonly lead: TurnLead;
      readonly of: Redraft;
      readonly doc?: DraftDoc | undefined;
    };

/**
 * The owner's redraft of a teammate's draft she answered Changes first on goes to her again as
 * the first one did: the same ask, for the teammate's chat, from the answered question.
 */
export const redo = Effect.fn("AvalonQuestions.redo")(function* (
  lead: TurnLead,
  of: Redraft,
  text: string,
  deps: AskDeps,
  doc?: DraftDoc,
) {
  return yield* ask(
    { _tag: "redo", lead, of, doc },
    {
      to: lead.ownerPersonId,
      question: of.question,
      detail: text,
      draft: {
        kind: of.draft.kind,
        ...(of.draft.for === null ? {} : { for: of.draft.for.recordId }),
      },
      ...(of.about.length === 0 ? {} : { about: of.about }),
      ...(of.intent === "" ? {} : { intent: of.intent }),
    },
    deps.chat,
    deps.gate.askTo,
  );
});

/** The owner's own chat when this turn answers her words there, where her redrafts go up. */
const redoChat = Effect.fn("AvalonQuestions.redoChat")(function* (turn: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: AvalonWakeupId;
}) {
  const sql = yield* SqlClient.SqlClient;
  if ((yield* effectiveAudience(turn)) !== "owner_only") return undefined;
  if ((yield* approvalOf(turn))._tag !== "none") return undefined;
  const lane = yield* laneFor(turn);
  if (Option.isNone(lane)) return undefined;
  // Only a turn answering the owner's own words there redoes: never a routine or a check-in.
  const [agent] = yield* sql<{ owner: AvalonPersonId }>`SELECT owner_person_id AS owner
    FROM avalon_agents WHERE org_id = ${turn.orgId} AND agent_id = ${turn.agentId}`;
  if (
    agent === undefined ||
    (yield* ownMessages(turn, lane.value.chatId, agent.owner)).length === 0
  )
    return undefined;
  return lane.value.chatId;
});

/** Whether a teammate's draft in this turn's chat still waits on the owner's redraft or tap. */
export const redraftWaits = Effect.fn("AvalonQuestions.redraftWaits")(function* (turn: {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly wakeupId: AvalonWakeupId;
}) {
  const chatId = yield* redoChat(turn);
  if (chatId === undefined) return false;
  return (yield* waitingRedrafts(turn, chatId)).length > 0;
});

/**
 * In the owner's turn on her words, the one teammate's draft waiting on her redraft that this is
 * (same kind and record, or either names none, or an edit of its doc); else the one whose card
 * still waits on her, closed as her Changes first in words. `seen`: records the teammate must see.
 */
export const redoOf = Effect.fn("AvalonQuestions.redoOf")(function* (
  turn: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly wakeupId: AvalonWakeupId;
  },
  redraft:
    | { readonly kind: StoredDraft["kind"]; readonly recordId?: string | null }
    | { readonly docKey: string },
  seen: ReadonlyArray<string> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const chatId = yield* redoChat(turn);
  if (chatId === undefined) return undefined;
  type Row = {
    readonly about: ReadonlyArray<string>;
    readonly forPersonId: AvalonPersonId;
    readonly draft: StoredDraft;
  };
  // A draft or a redraft naming no record is either's; two naming two are two drafts.
  const isIt = (row: Row) => {
    if ("docKey" in redraft) return row.about.includes(redraft.docKey);
    const its = row.draft.for?.recordId ?? null;
    return (
      row.draft.kind === redraft.kind &&
      (redraft.recordId == null || its === null || its === redraft.recordId)
    );
  };
  // Someone removed since reads nothing by scope: their draft is still theirs here, so raising
  // it again answers that they are no longer here rather than passing for no draft at all.
  const gone = new Set(
    (yield* sql<{ personId: string }>`SELECT person_id AS "personId" FROM avalon_people
      WHERE org_id = ${turn.orgId} AND removed_at IS NOT NULL ORDER BY person_id`).map(
      (row) => row.personId,
    ),
  );
  const matching = <A extends Row>(rows: ReadonlyArray<A>) =>
    Effect.filter(rows.filter(isIt), (row) =>
      gone.has(row.forPersonId)
        ? Effect.succeed(true)
        : Effect.forEach(seen, (id) => openToAll(turn.orgId, [row.forPersonId], id)).pipe(
            Effect.map((each) => each.every(Boolean)),
          ),
    );
  const found = yield* matching(yield* waitingRedrafts(turn, chatId));
  const onCard = found.length > 0 ? [] : yield* matching(yield* draftsOnHerCard(turn, chatId));
  // After an outside read a redraft goes nowhere: refused before her words count as Changes first.
  if ((found.length === 1 || onCard.length === 1) && (yield* outsideStamp(turn)) !== undefined)
    return yield* new AvalonOutsideRedraft();
  if (found.length > 0) return found.length === 1 ? found[0] : undefined;
  const chat = yield* Effect.serviceOption(AvalonChatService);
  const queue = yield* Effect.serviceOption(AvalonEventQueue);
  if (onCard.length !== 1 || Option.isNone(chat) || Option.isNone(queue)) return undefined;
  // Whatever closed it first, her tap or this, the card now waits on a redraft or on nothing. A
  // turn that read outside text closes nothing and says so: its card waits for her tap.
  yield* sql
    .withTransaction(
      closeQuestion(
        {
          ...turn,
          questionId: onCard[0]!.questionId,
          outcome: "answered",
          answer: CHANGES_FIRST,
          redraft: true,
          now: yield* Clock.currentTimeMillis,
        },
        chat.value,
        queue.value,
      ),
    )
    .pipe(
      Effect.catchTags({
        AvalonChatError: (error) =>
          error.message === OUTSIDE_WORDS_REFUSAL
            ? Effect.fail(new AvalonOutsideRedraft())
            : Effect.void,
      }),
    );
  const now = yield* matching(yield* waitingRedrafts(turn, chatId));
  return now.length === 1 ? now[0] : undefined;
});

const ask = Effect.fn("AvalonQuestions.ask")(function* (
  from: AskFrom,
  input: typeof AskPersonInput.Type,
  chat: AskDeps["chat"],
  askTo: AvalonLevelGate["Service"]["askTo"],
) {
  const sql = yield* SqlClient.SqlClient;
  const lead = from._tag === "press" ? from.agent : from.lead;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const { orgId, agentId } = lead;
      const turn = from._tag === "press" ? null : { orgId, agentId, wakeupId: from.lead.wakeupId };
      const press = from._tag === "press" ? from : null;
      const redone = from._tag === "redo" ? { ...from.of, wakeupId: from.lead.wakeupId } : null;
      // An agent tells no one in another chat what its turn read outside. A person may: they read
      // the card before sending it up, and the ask keeps the mark for whatever answers it.
      if (turn !== null && (yield* outsideBar(turn)) !== undefined) return yield* outsideAsk;
      // What was read is kept on the question either way: a turn's own files, or what its card was made from.
      const madeIn = turn?.wakeupId ?? press?.madeIn;
      const cardStamp =
        madeIn === undefined ? undefined : yield* outsideStamp({ orgId, wakeupId: madeIn });
      if (press !== null) yield* press.mayPost;
      // A redraft goes to her chat only while she is still a member who may write there.
      if (redone !== null) {
        const her = { _tag: "person" as const, orgId, personId: redone.forPersonId };
        const stays =
          (yield* Reach.reaches(orgId, Reach.person(her.personId), Reach.agent(agentId))) &&
          (yield* chat
            .mayPost(her, redone.forChatId)
            .pipe(
              Effect.as(true),
              Effect.catchTags({ AvalonChatError: () => Effect.succeed(false) }),
            ));
        if (!stays) return yield* refuse(`${redone.draft.names.asker} is no longer here.`);
      }
      if (turn !== null && (yield* aborted(turn)))
        return yield* refuse("Someone else joined this chat while you were working.");
      if (turn !== null && (yield* passedOn(turn)))
        return yield* refuse(
          "This was passed on to you by another agent, so it stops with you: ask nobody further from here.",
        );
      const lane = turn === null || redone !== null ? null : yield* laneFor(turn);
      const own =
        press ??
        (redone === null ? null : { chatId: redone.forChatId, personId: redone.forPersonId });
      const [here] =
        own !== null
          ? yield* sql<{ chatId: AvalonChatId }>`SELECT chat_id AS "chatId" FROM avalon_chats
              WHERE org_id = ${orgId} AND chat_id = ${own.chatId} AND kind = 'direct'
                AND archived_at IS NULL AND direct_key = ${directKey(own.personId, agentId)}`
          : lane === null || lane._tag === "None"
            ? []
            : yield* sql<{ chatId: AvalonChatId }>`SELECT chat_id AS "chatId" FROM avalon_chats
                WHERE org_id = ${orgId} AND chat_id = ${lane.value.chatId} AND kind = 'direct'
                  AND archived_at IS NULL`;
      if (here === undefined)
        return yield* refuse(
          "Only a direct chat with one person asks someone else for them, never a group.",
        );
      const found = yield* personNamed(orgId, input.to);
      if (found._tag !== "found") return yield* refuse(personMiss(input.to, found));
      const target = found.item;
      const [self] = yield* sql<{ name: string; owner: AvalonPersonId }>`SELECT l.name,
          a.owner_person_id AS owner FROM avalon_leads l
        JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id
        WHERE l.org_id = ${orgId} AND l.agent_id = ${agentId} AND a.retired_at IS NULL`;
      if (self === undefined) return yield* refuse("You are no longer here.");
      const asker = own !== null ? own.personId : turn === null ? null : yield* turnAsker(turn);
      const ownerTurn =
        turn === null || redone !== null
          ? asker === null || (yield* ownerLevel(orgId, asker))
          : (yield* effectiveAudience(turn)) === "owner_only";
      const chatPerson = yield* sql<{ personId: AvalonPersonId }>`SELECT person_id AS "personId"
        FROM avalon_chat_members WHERE org_id = ${orgId} AND chat_id = ${here.chatId}
          AND principal_kind = 'person' AND left_at IS NULL ORDER BY person_id`;
      if (target.id === asker || chatPerson.some((one) => one.personId === target.id))
        return yield* refuse(
          `${target.name} is in this chat: ask them in your reply, or with avalon_ask without draft.`,
        );
      const targetOwnerSide = target.id === self.owner || (yield* ownerLevel(orgId, target.id));
      // A teammate's own request, from their own direct chat: only to someone who decides for them.
      if (!ownerTurn && turn !== null && redone === null) {
        const askers = (yield* turnPeople(turn))?.askers ?? [];
        if (
          askers.length !== 1 ||
          askers[0] !== asker ||
          !(yield* askersDirectChat(turn, here.chatId))
        )
          return yield* refuse(
            "Only one person's own request, in their own chat with you, asks someone else.",
          );
      }
      const askerName =
        asker === null
          ? null
          : ((yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
              WHERE org_id = ${orgId} AND person_id = ${asker}`)[0]?.name ?? null);
      // A sent-up draft is a teammate's, to the agent's owner only: his Approve has it made.
      const bound = press?.doc ?? (from._tag === "redo" ? from.doc : undefined);
      let draft: string | null = null;
      let sentUp: StoredDraft | undefined;
      let hers: ReadonlyArray<string> | undefined;
      if (input.draft !== undefined) {
        if (ownerTurn || asker === null)
          return yield* refuse(
            "Only a teammate's own request sends a draft up; here you act at the owner's level, so make it yourself.",
          );
        if (target.id !== self.owner) {
          const [owner] = yield* sql<{
            name: string;
          }>`SELECT display_name AS name FROM avalon_people
            WHERE org_id = ${orgId} AND person_id = ${self.owner}`;
          return yield* refuse(`A draft goes up only to ${owner?.name ?? "the owner"}.`);
        }
        if (input.options !== undefined)
          return yield* refuse(
            "Avalon Flow writes this card's buttons, Approve and Changes first: leave out options when you send a draft up.",
          );
        const source =
          redone !== null
            ? null
            : (turn ??
              (press?.madeIn === undefined ? null : { orgId, agentId, wakeupId: press.madeIn }));
        hers = source === null ? undefined : yield* draftSource(source, here.chatId, asker);
        if (turn !== null && redone === null && hers === undefined)
          return yield* refuse(
            `A draft goes up only from ${askerName ?? "the teammate"}'s own message here, or after the owner answers one of theirs in words.`,
          );
        // In her turn, her mail or post is her draft card's to send up (`draftCards.sendUp`).
        if (from._tag === "turn" && CARD_KINDS.includes(input.draft.kind)) {
          const [owner] = yield* sql<{
            name: string;
          }>`SELECT display_name AS name FROM avalon_people
            WHERE org_id = ${orgId} AND person_id = ${self.owner}`;
          return yield* refuse(
            `A mail or post ${askerName ?? "a teammate"} asks for is filed with doc_create and draft: its card lets them send it to ${owner?.name ?? "the owner"}.`,
          );
        }
        if (input.detail === undefined || input.detail.trim() === "")
          return yield* refuse("Put the draft itself in detail.");
        const subjects = yield* namedIn(orgId, yield* whoFor(orgId, asker), input.draft.for);
        if (input.draft.for !== undefined && subjects.length !== 1)
          return yield* refuse(
            subjects.length > 1
              ? `draft.for is one record; “${input.draft.for}” names ${subjects.map((one) => one.recordId).join(" and ")}. Send the id of the one it is for.`
              : `draft.for is the id of the record it is for, as space_find gives it; “${input.draft.for}” is none ${askerName ?? "they"} can see.`,
          );
        const [subject] = subjects;
        const [owner] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
          WHERE org_id = ${orgId} AND person_id = ${self.owner}`;
        const on = press?.on ?? redone?.draft.on;
        sentUp = {
          kind: input.draft.kind,
          for: subject ?? null,
          text: input.detail,
          line: draftLine(input.draft.kind, on, subject?.title),
          ...(on === undefined ? {} : { on }),
          ...(redone === null ? {} : { redo: true as const }),
          names: {
            owner: owner?.name ?? "the owner",
            asker: askerName ?? "them",
            agent: self.name,
          },
        };
        draft = yield* encodeStoredDraft(sentUp);
        const tooLong = destinationRefusal(sentUp.kind, bound?.text ?? input.detail, on);
        if (tooLong !== undefined) return yield* refuse(tooLong);
      }
      if (sentUp === undefined && input.options === undefined)
        return yield* refuse("Give it two or more options.");
      const by = askedBy(askerName, self.name);
      const plainDetail = `${by}${
        input.detail === undefined || input.detail.trim() === "" ? "" : `\n\n${input.detail}`
      }`;
      // A long draft's opening is sized to its card below; anything else is the agent's whole words.
      if (bound === undefined) {
        const own = (sentUp?.text ?? input.detail ?? "").length;
        const why = tooLongForCard(own, sentUp?.names.owner);
        if (why !== undefined) return yield* refuse(why);
      }
      // Their own direct chat with this agent: opening it is their own reach check (`Reach`).
      const unreached = new AvalonChatError({
        reason: "not_allowed",
        message: Reach.restrictedLine(
          target.name,
          self.name,
          asker === self.owner ? null : (askerName ?? undefined),
        ),
      });
      if (!(yield* Reach.reaches(orgId, Reach.person(target.id), Reach.agent(agentId))))
        return yield* unreached;
      // Whoever it is asked for must reach them too, whichever agent carries it.
      if (
        asker !== null &&
        (yield* Reach.mayReach(orgId, Reach.person(asker), Reach.person(target.id))) ===
          "restricted"
      )
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: Reach.restrictedLine(target.name, askerName ?? "they", askerName),
        });
      const direct = yield* chat
        .createDirect({ _tag: "person", orgId, personId: target.id }, { orgId, agentId })
        .pipe(Effect.mapError(() => unreached));
      const about = yield* currentNames(orgId, normaliseAbout(input.about));
      const intent = normaliseIntent(input.intent);
      if (intent === "" && about.length === 0)
        return yield* refuse(
          "Say what it is for (intent) or which records it is about (about), so Avalon Flow can tell it from any other question.",
        );
      const questionId =
        redone !== null
          ? redoId(redone.questionId, redone.wakeupId)
          : `q-${hash(
              press !== null
                ? `for:card:${press.widgetId}${press.round === undefined ? "" : `:${press.round}`}`
                : `for:${lead.wakeupId}:${stableStringify(input)}`,
            ).slice(0, 12)}`;
      const seen = yield* readQuestion(orgId, questionId);
      if (seen !== undefined) {
        // A retry returns what it stored; the same id with other people behind it is no retry.
        if (
          seen.agentId !== agentId ||
          seen.personId !== target.id ||
          seen.forChatId !== here.chatId ||
          seen.forPersonId !== asker
        )
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message: "Chat operation not allowed.",
          });
        if (
          redone !== null &&
          (seen.draft?.doc === undefined
            ? seen.draft?.text !== input.detail
            : seen.draft.doc.version !== bound?.version)
        )
          return yield* refuse(
            `This turn already put a redraft of it to ${target.name}, which waits on them.`,
          );
        return {
          questionId,
          to: target.name,
          state: "posted" as const,
          off: undefined,
          dueAt: seen.dueAt,
          retry: true,
          note: `Already asked: it waits on ${target.name}. Their answer wakes you in their chat with you; Avalon Flow tells this chat when it is approved or made.`,
        };
      }
      const open = yield* openFor(orgId, target.id);
      // Its wording and asker are quoted only to a turn that may read the card or the chat it is for.
      const readable = Effect.fn("AvalonQuestions.askPerson.readable")(function* (
        row: (typeof open)[number],
      ) {
        if (turn === null) return false;
        if (yield* mayReadChat(turn, row.chatId)) return true;
        return row.forChatId !== null && (yield* mayReadChat(turn, row.forChatId));
      });
      let repeat: (typeof open)[number] | undefined;
      for (const row of open) {
        const named = yield* currentNames(orgId, row.about);
        if (!askedAgain({ intent, about }, { intent: row.intent, about: named })) continue;
        repeat = row;
        break;
      }
      if (repeat !== undefined) {
        const canRead = yield* readable(repeat);
        const outside = canRead ? yield* openQuestionOutsideStamp(orgId, repeat) : undefined;
        return yield* refuse(
          canRead
            ? `${repeat.agentName} already asked ${target.name} that: ${
                outside === undefined
                  ? `“${(yield* turnWords(turn ?? { orgId }, here.chatId, [repeat.question]))[0]!}”`
                  : hiddenQuestionText(outside)
              }. It waits on ${target.name}; don't ask it again.`
            : `${target.name} already has an open question on this; don't ask it again.`,
        );
      }
      const forOthers = open.filter((row) => row.forChatId !== null);
      if (
        asker === null &&
        forOthers.some((row) => row.agentId === agentId && row.forPersonId === null)
      )
        return yield* refuse(
          `You already asked ${target.name} something nobody asked you for; wait for that answer first.`,
        );
      const words = flat(
        [
          input.question,
          input.detail ?? "",
          ...(sentUp !== undefined ? DRAFT_OPTIONS : (input.options ?? [])).map((one) => one.label),
        ].join("\n"),
      );
      // What they will read, and what comes back to the asker, each held to its reader.
      if (!targetOwnerSide) {
        const why = yield* unreadableBy(
          orgId,
          target.id,
          words,
          ownerTurn ? undefined : (asker ?? undefined),
        );
        if (why !== undefined)
          return yield* refuse(
            `Not for ${target.name}: ${why}. Ask without that, or ask the owner to share it with ${target.name}.`,
          );
      }
      // A redraft is the owner's to read: its body goes only on her card, never to the teammate.
      if (!ownerTurn && asker !== null && redone === null) {
        // A figure she wrote herself is no secret from her: only the company's others are held.
        const why = yield* unreadableBy(orgId, asker, words, undefined, hers?.join("\n"));
        if (why !== undefined) return yield* refuse(`Not for ${askerName ?? "the asker"}: ${why}.`);
      }
      const now = yield* Clock.currentTimeMillis;
      const clock = yield* personClock(orgId, target.id);
      const named =
        input.by === undefined ? undefined : namedDue(input.by, now, clock.zone, clock.work);
      if (named !== undefined && "refused" in named) return yield* refuse(named.refused);
      const dueAt = named?.at ?? defaultDue(now, clock.zone, clock.work);
      // A long draft goes up as its opening, bound to its version (`isLongDraft`, by the caller);
      // how much of it the card has room for sets only the opening's length.
      if (sentUp !== undefined && bound !== undefined) {
        const doc = {
          recordId: bound.recordId,
          key: bound.key,
          version: bound.version,
          chars: bound.text.trim().length,
        };
        sentUp = {
          ...sentUp,
          text: draftOpening(bound.text, OPENING_MAX),
          doc,
        };
        draft = yield* encodeStoredDraft(sentUp);
      }
      // A sent-up draft's card is Avalon's from its stored payload: its line and its two buttons.
      const detail = sentUp !== undefined ? draftDetail(by, sentUp) : plainDetail;
      const card = {
        question: flat(input.question),
        detail,
        askedBy: by,
        ...(sentUp === undefined ? {} : { draft: sentUp.text, ...draftDocOf(sentUp) }),
        options:
          sentUp !== undefined
            ? DRAFT_OPTIONS.map((one) => ({ ...one }))
            : (input.options ?? []).map((one) => ({
                label: one.label,
                ...(one.kind === undefined ? {} : { kind: one.kind }),
              })),
      };
      const options = choiceCardState(card).options.map(({ optionId, label }) => ({
        optionId,
        label,
      }));
      const heldCard = yield* encodeHeldCard({ detail, askedBy: by, options: card.options });
      const store = (widgetId: string | null) =>
        sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id, chat_id, kind,
            widget_id, question, options_json, default_label, safe, about, intent, asked_at, due_at,
            act_at, state, for_chat_id, for_person_id, card_json, draft_json)
          VALUES (${questionId}, ${orgId}, ${agentId}, ${target.id}, ${direct.chatId}, 'card',
            ${widgetId}, ${card.question}, ${JSON.stringify(options)}, NULL, 0, ${about.join(" ")},
            ${intent}, ${now}, ${dueAt}, ${raiseAt(dueAt, clock.zone, clock.work)}, 'open',
            ${here.chatId}, ${asker},
            ${widgetId === null ? heldCard : null}, ${draft})
          ON CONFLICT (question_id) DO NOTHING`.pipe(Effect.asVoid);
      const off = (yield* holdFor({ orgId, personId: target.id, chatId: direct.chatId }))?.why;
      const read = yield* cardForReaders(orgId, [target.id], card);
      yield* askTo(
        lead,
        target.id,
        {
          ...read.card,
          untilAnswered: true,
          chatId: direct.chatId,
          clientMessageId: `${STORED_ID.askFor}${questionId}`,
          ...(asker === null ? {} : { requestedBy: { personId: asker, chatId: here.chatId } }),
        },
        (widget) =>
          Effect.andThen(
            store(widget === null ? null : widget.widgetId),
            widget === null
              ? Effect.void
              : keepCardNames(orgId, widget.messageId, read.names).pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                ),
          ),
      );
      yield* stampEvent(orgId, questionId, cardStamp);
      // Her card that sent the first one up reads sent again.
      const herCards =
        redone === null ? [] : yield* draftCardsAbout(orgId, here.chatId, about, "changesFirst");
      for (const { widgetId } of herCards)
        yield* chat.setDocCardSent({
          orgId,
          widgetId,
          sent: {
            name: target.name,
            at: DateTime.formatIso(DateTime.makeUnsafe(now)),
          },
        });
      // Avalon shows her the draft she sent up, unless her own card already holds that text, as the
      // agent's own bubble, which draws its markdown; of a redraft, only Avalon's line that it is back.
      if (
        turn !== null &&
        sentUp !== undefined &&
        !herCards.some((one) => flat(one.text) === flat(sentUp.text))
      )
        yield* chat
          .notice({
            orgId,
            chatId: here.chatId,
            messageId: AvalonMessageId.make(`${STORED_ID.draftUp}${questionId}`),
            audience: "chat",
            ...(redone === null
              ? {
                  from: agentId,
                  body: `With ${target.name} to approve:\n\n${sentUp.text}`,
                  silent: true,
                }
              : {
                  body: `${target.name} asked for changes; the new ${DRAFT_WORDS[sentUp.kind]} is with ${target.name} to approve.`,
                }),
          })
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Avalon couldn't show a sent-up draft in its chat", cause),
            ),
          );
      const joined = yield* signedIn(orgId, target.id);
      const showed =
        redone === null && turn !== null && sentUp !== undefined
          ? ` Avalon Flow showed ${askerName ?? "them"} the draft here; say in one line it is with ${target.name}.`
          : "";
      return {
        questionId,
        to: target.name,
        state: "posted" as const,
        off,
        dueAt,
        retry: false,
        signedIn: joined,
        note: `${
          joined
            ? `Posted in ${target.name}'s chat with you, waiting on them.${off === undefined ? "" : ` ${didntRing(off)}`} Their answer wakes you in their chat with you; Avalon Flow tells this chat when it is approved or made.`
            : notSignedIn(target.name)
        }${showed}`,
      };
    }),
  );
});

/** A request another agent passed on to this turn, as Avalon's row or as a copy of someone's words. */
const passedOn = Effect.fn("AvalonQuestions.passedOn")(function* (turn: {
  readonly orgId: string;
  readonly agentId: string;
  readonly wakeupId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_events e
    LEFT JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId} AND e.wakeup_id = ${turn.wakeupId}
      AND e.tag = 'chat.message'
      AND (json_extract(e.json, '$.origin') IS NOT NULL OR m.origin_json IS NOT NULL
        OR EXISTS (SELECT 1 FROM avalon_handoffs h WHERE h.org_id = m.org_id
          AND m.client_message_id = ${storedClientId("send", "")} || h.message_id))
    LIMIT 1`;
  return rows.length > 0;
});

/**
 * Where a sent-up draft may start: her own message in her direct chat with this agent, or the turn
 * carrying the owner's answer on one she sent up through it (`sendBack`), never a turn that
 * merely carries her as its origin. Its words are hers to read: her message, or the draft she
 * sent up, which was held to her then.
 */
const draftSource = Effect.fn("AvalonQuestions.draftSource")(function* (
  turn: { readonly orgId: string; readonly agentId: string; readonly wakeupId: string },
  chatId: string,
  asker: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const own = yield* ownMessages(turn, chatId, asker);
  const answered = yield* sql<{ eventId: string; questionId: string; draft: string }>`SELECT
      e.event_id AS "eventId", q.question_id AS "questionId", q.draft_json AS draft
    FROM avalon_events e
    JOIN avalon_questions q ON q.org_id = e.org_id
      AND q.question_id = json_extract(e.json, '$.subject.questionId')
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'deferral.due'
      AND e.dedupe_key = 'question-answered:' || q.question_id
      AND json_extract(e.json, '$.provenance._tag') = 'system'
      AND json_extract(e.json, '$.subject.answered') = 1
      AND json_extract(e.json, '$.subject.approved') IS NULL
      AND json_extract(e.json, '$.origin.personId') = ${asker}
      AND json_extract(e.json, '$.origin.agentId') = ${turn.agentId}
      AND json_extract(e.json, '$.chatId') = ${chatId}
      AND q.agent_id = ${turn.agentId} AND q.for_person_id = ${asker}
      AND q.for_chat_id = ${chatId} AND q.draft_json IS NOT NULL
      AND q.state = 'answered' AND q.approved_at IS NULL
    ORDER BY e.event_id`;
  const earlier = answered.filter(
    (one) => one.eventId === answeredEventId(turn.orgId, one.questionId),
  );
  if (own.length === 0 && earlier.length === 0) return undefined;
  if (own.length > 0) return own;
  // The owner's redraft was never held to her, so none of it is hers; a long one's whole is.
  const theirs = earlier.flatMap((one) =>
    Option.toArray(decodeStoredDraft(one.draft)).filter((d) => d.redo !== true),
  );
  const whole = yield* Effect.forEach(theirs, (d) => wholeDraft(turn.orgId, d));
  return whole.flatMap((d) => (d === undefined ? [] : [d.text]));
});

/** What this person wrote themselves in that chat, in the messages this turn answers. */
export const ownMessages = Effect.fn("AvalonQuestions.ownMessages")(function* (
  turn: { readonly orgId: string; readonly agentId: string; readonly wakeupId: string },
  chatId: string,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ body: string }>`SELECT m.body FROM avalon_events e
    JOIN avalon_messages m ON m.org_id = e.org_id
      AND m.message_id = json_extract(e.json, '$.messageId')
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'chat.message'
      AND json_extract(e.json, '$.origin') IS NULL
      AND ${typedBy(sql, "m", personId, chatId)}
    ORDER BY e.event_id`;
  return rows.map((one) => one.body);
});
