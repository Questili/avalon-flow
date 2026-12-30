import { capText } from "../text.ts";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChoiceCardState,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_DOC_CARD,
  type AvalonDocCardDraft,
  AvalonDocCardState,
  type AvalonDocSendUpInput,
  type AvalonDraftKind,
} from "@t3tools/contracts/avalonDocs";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonRecordId } from "@t3tools/contracts/avalonWork";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { turnChat, turnPeople } from "../lead/Audience.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { destinationRefusal, DRAFT_WORDS, draftDetail, draftLine } from "../questions/approval.ts";
import { sendUpFromCard } from "../questions/askPerson.ts";
import { askedBy } from "../questions/openQuestions.ts";
import { whoFor } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { EVERYTHING } from "../spaceEngine/waits/query.ts";
import { platformLabel } from "../textLimits.ts";
import { draftOnCard, isLongDraft } from "./draftOpening.ts";
import type { Lead } from "./leadWork.ts";
import { iso, unavailable } from "./recordRows.ts";
import { docOpen } from "../docs/access.ts";
import { turnThreadSql } from "../lead/turnThread.ts";

const DOC_CARD_ID = STORED_ID.doc;
/** A doc card's client message id: one per turn, doc and version, so a retry finds the same card. */
export const docCardId = (wakeupId: string, recordId: string, version: number) =>
  `${DOC_CARD_ID}${wakeupId}:${recordId}:${version}`;
/** The turn that showed a doc card, read back from its stored client message id ("send:…"). */
const docCardTurn = (stored: string | null) =>
  stored?.startsWith(`send:${DOC_CARD_ID}`) === true
    ? AvalonWakeupId.make(stored.slice(`send:${DOC_CARD_ID}`.length).split(":")[0]!)
    : undefined;

const cardHolds = Schema.is(AvalonChoiceCardState.fields.detail);

/** The client a draft is filed under, as this person may know it; for no one person, as the company does. */
const clientSeen = Effect.fn("AvalonDraftCards.client")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId | undefined,
  id: string | null,
) {
  if (id === null) return undefined;
  const who = personId === undefined ? EVERYTHING : yield* whoFor(orgId, personId);
  const title = (yield* (yield* spaceStore()).titles(orgId, who, [id])).get(id);
  return title === undefined ? undefined : { id, title };
});

/**
 * A draft's card, from stored rows: its text (a long one's opening and version), client and
 * service as filed; "Send to" the agent's owner only in the one teammate's own chat with it; for a
 * post, that Avalon can't post it when that client's group (ours, with none) has no account there.
 * `fits`: a short draft's Approve card can carry it whole; a long one goes up as its opening.
 */
export const draftCardOf = Effect.fn("AvalonDraftCards.of")(function* (
  lead: Lead,
  draft: { readonly kind: AvalonDraftKind; readonly on?: string | undefined },
  doc: {
    readonly text: string;
    readonly partyId: string | null;
    readonly version: number;
    readonly key: string;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const [owner] = yield* sql<{ personId: string; name: string }>`SELECT
      p.person_id AS "personId", p.display_name AS name
    FROM avalon_agents a JOIN avalon_people p ON p.org_id = a.org_id AND p.person_id = a.owner_person_id
    WHERE a.org_id = ${lead.orgId} AND a.agent_id = ${lead.agentId}`;
  const by =
    owner === undefined
      ? undefined
      : { personId: AvalonPersonId.make(owner.personId), name: owner.name };
  const behind = yield* turnPeople(lead);
  const asker =
    behind?.people.length === 1 && behind.askers.length === 1 ? behind.askers[0] : undefined;
  const chat = yield* turnChat(lead);
  const own =
    asker !== undefined &&
    chat !== undefined &&
    (yield* sql`SELECT 1 FROM avalon_chats WHERE org_id = ${lead.orgId} AND chat_id = ${chat.chatId}
      AND kind = 'direct' AND archived_at IS NULL
      AND direct_key = ${directKey(asker, lead.agentId)}`).length > 0;
  const client = yield* clientSeen(lead.orgId, asker, doc.partyId);
  const on = draft.kind === "post" ? draft.on : undefined;
  const sendTo = own && by !== undefined ? by : undefined;
  const { text, whole } = { whole: undefined, ...draftOnCard(doc.text, doc.version, doc.key) };
  const [names] =
    sendTo === undefined || asker === undefined || whole !== undefined
      ? []
      : yield* sql<{ asker: string; agent: string }>`SELECT p.display_name AS asker,
          l.name AS agent FROM avalon_people p JOIN avalon_leads l ON l.org_id = p.org_id
            AND l.agent_id = ${lead.agentId}
        WHERE p.org_id = ${lead.orgId} AND p.person_id = ${asker}`;
  const card = {
    kind: draft.kind,
    text,
    ...(on === undefined ? {} : { on }),
    ...(client === undefined
      ? {}
      : {
          client: {
            recordId: AvalonRecordId.make(client.id),
            key: client.id,
            title: client.title,
          },
        }),
    ...(sendTo === undefined ? {} : { sendTo }),
    ...(whole === undefined ? {} : { whole }),
  } satisfies AvalonDocCardDraft;
  return {
    card,
    fits:
      names === undefined ||
      cardHolds(
        draftDetail(askedBy(names.asker, names.agent), {
          text: doc.text.trim(),
          line: draftLine(
            draft.kind,
            on === undefined ? undefined : platformLabel(on),
            client?.title,
          ),
        }),
      ),
  };
});

const decodeCard = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonDocCardState));
const gone = new AvalonChatError({
  reason: "not_found",
  message: "This card isn't here any more.",
});

/**
 * "Send to" on a teammate's own draft card: X7's send-up (`avalon_ask_person` with `draft`), from
 * them, so the agent's owner gets one Approve / Changes first card. A second press finds the first.
 */
export const sendUp = Effect.fn("AvalonDraftCards.sendUp")(
  function* (people: ReadonlyArray<PersonIdentity>, input: AvalonDocSendUpInput) {
    const sql = yield* SqlClient.SqlClient;
    const person = people.find((one) => one.orgId === input.orgId);
    if (person === undefined) return yield* gone;
    const [row] = yield* sql<{
      state: string;
      agentId: string;
      owner: string;
      threadId: string;
      directKey: string | null;
      clientMessageId: string | null;
    }>`SELECT w.state_json AS state, m.author_agent_id AS "agentId", a.owner_person_id AS owner,
      ${turnThreadSql(sql, "l", sql`w.chat_id`)} AS "threadId", c.direct_key AS "directKey",
      m.client_message_id AS "clientMessageId"
    FROM avalon_widgets w
    JOIN avalon_messages m ON m.org_id = w.org_id AND m.message_id = w.message_id
      AND m.author_kind = 'agent'
    JOIN avalon_chats c ON c.org_id = w.org_id AND c.chat_id = w.chat_id AND c.kind = 'direct'
      AND c.archived_at IS NULL
    JOIN avalon_agents a ON a.org_id = w.org_id AND a.agent_id = m.author_agent_id
      AND a.retired_at IS NULL
    JOIN avalon_leads l ON l.org_id = a.org_id AND l.agent_id = a.agent_id
    WHERE w.org_id = ${input.orgId} AND w.widget_id = ${input.widgetId}
      AND w.chat_id = ${input.chatId} AND w.type = ${AVALON_DOC_CARD}`;
    const card = row === undefined ? undefined : Option.getOrUndefined(decodeCard(row.state));
    const agentId = row === undefined ? undefined : AvalonAgentId.make(row.agentId);
    if (
      row === undefined ||
      card === undefined ||
      agentId === undefined ||
      row.directKey !== directKey(person.personId, agentId)
    )
      return yield* gone;
    const draft = card.draft;
    if (draft?.sendTo === undefined)
      return yield* new AvalonChatError({
        reason: "not_allowed",
        message: "Only a teammate's own draft goes up from its card.",
      });
    const [doc] = yield* sql<{
      key: string;
      title: string;
      partyId: string | null;
      state: string;
      version: number | null;
      body: string | null;
    }>`SELECT r.key, r.title,
      r.party_id AS "partyId",
      r.state, v.version, v.body
    FROM avalon_docs r
    LEFT JOIN avalon_doc_versions v ON v.org_id = r.org_id AND v.record_id = r.record_id
      AND v.version = (SELECT MAX(l.version) FROM avalon_doc_versions l
        WHERE l.org_id = r.org_id AND l.record_id = r.record_id)
    WHERE r.org_id = ${input.orgId} AND r.record_id = ${card.recordId}
      AND ${docOpen(sql, person.personId)}`;
    if (doc === undefined) return yield* gone;
    if (doc.state === "dropped")
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message:
          "This draft was deleted, so it can't go up. Bring it back from Files › Trash first.",
      });
    // What goes up is what the card holds: once its title, client or a long one's version moved,
    // it is another draft.
    if (
      doc.title !== card.title ||
      (yield* clientSeen(input.orgId, person.personId, doc.partyId))?.id !==
        draft.client?.recordId ||
      (draft.whole !== undefined && doc.version !== draft.whole.version) ||
      doc.version === null ||
      doc.body === null
    )
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: "This draft has changed since it was written. Ask for a fresh one here.",
      });
    // A long one goes up bound to the version its card holds; a short one as its card's text.
    const long = isLongDraft(doc.body, draft);
    // Nothing goes up that where it goes would refuse whole: the card stays sendable.
    const tooLong = destinationRefusal(
      draft.kind,
      long ? doc.body : draft.text,
      draft.on === undefined ? undefined : platformLabel(draft.on),
    );
    if (tooLong !== undefined)
      return yield* new AvalonChatError({ reason: "invalid_state", message: tooLong });
    const chat = yield* AvalonChatService;
    const asked = yield* sendUpFromCard(
      {
        agent: {
          _tag: "agent",
          orgId: input.orgId,
          agentId,
          ownerPersonId: AvalonPersonId.make(row.owner),
          threadId: ThreadId.make(row.threadId),
          hostPosted: true,
        },
        personId: person.personId,
        chatId: input.chatId,
        widgetId: input.widgetId,
        round: [draft.changesFirst?.at, draft.changed?.at]
          .filter((at) => at !== undefined)
          .toSorted()
          .at(-1),
        ...(long
          ? { doc: { recordId: card.recordId, key: doc.key, version: doc.version, text: doc.body } }
          : {}),
        ...(draft.on === undefined ? {} : { on: platformLabel(draft.on) }),
        madeIn: docCardTurn(row.clientMessageId),
      },
      {
        to: row.owner,
        question: capText(`Approve this ${DRAFT_WORDS[draft.kind]}: ${card.title}`, 239) + "?",
        detail: long ? doc.body.trim() : draft.text.trim(),
        draft: {
          kind: draft.kind,
          ...(draft.client === undefined ? {} : { for: draft.client.key }),
        },
        about: [doc.key],
      },
      { chat, gate: yield* AvalonLevelGate },
    ).pipe(
      Effect.catchTags({
        AvalonChatError: (error) =>
          Effect.fail(
            new AvalonChatError({
              reason: error.reason,
              message: `This draft couldn't go to ${draft.sendTo?.name ?? "the owner"} from here. Ask in this chat instead.`,
            }),
          ),
      }),
    );
    yield* chat.setDocCardSent({
      orgId: input.orgId,
      widgetId: input.widgetId,
      sent: { name: asked.to, at: iso(yield* Clock.currentTimeMillis) },
    });
    // Its card posts now, quiet for someone off: it is never held unposted.
    return { to: asked.to, held: false };
  },
  // The card, the doc and the ask are read and written in one transaction.
  (effect) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(effect)),
  Effect.catchTags({
    SqlError: () => Effect.fail(unavailable),
    PersistenceSqlError: () => Effect.fail(unavailable),
    PersistenceDecodeError: () => Effect.fail(unavailable),
    SchemaError: () => Effect.fail(unavailable),
  }),
);
