// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import * as NodeZlib from "node:zlib";
import { assert, describe, it } from "@effect/vitest";
import { demoteBeforeSave } from "./ownerWork.testkit.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  recordTestUploadOwner,
  TEST_UPLOAD_OWNER,
  testUploadOwner,
} from "../../assets/AttachmentUpload.testkit.ts";
import { attachmentRelativePath, createPendingAttachmentId } from "../../attachmentStore.ts";
import { ServerConfig } from "../../config.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as AttachmentStore from "../chat/AvalonAttachmentStore.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
  AvalonAgentId,
  type AvalonAttachment,
  AvalonCash,
  AvalonListDefinition,
  AvalonListField,
  AvalonListId,
  type AvalonNamedFigure,
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
  AvalonRecordState,
  AvalonWidgetId,
  AvalonWritableListFieldType,
  ProviderInstanceId,
  ThreadId,
  STORED_ID,
} from "@t3tools/contracts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { avalonRecordOwes } from "../../../../../packages/client-runtime/src/avalon/avalonOwes.ts";
import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import { HandlersLayer } from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { pairSession } from "../auth/ProofKeySessions.testkit.ts";
import { AvalonChatService } from "../chat/AvalonChatService.ts";
import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import { booksReceiptCard } from "../chat/privateCards.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer } from "../chat/WakeupAuthority.testkit.ts";
import type { Services } from "../AvalonServer.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import * as Avalon from "../layer.ts";
import { AvalonDocRenderer } from "../gendocs/render.ts";
import { AvalonWorkspace } from "../gendocs/workspace.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonPulse from "../pulse/AvalonPulse.ts";
import { setAsideOverdue } from "../pulse/invoiceAsides.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { runAvalonMigrations } from "../persistence/AvalonMigrations.ts";
import {
  answerChange,
  changeLines,
  COUNTRY_NEEDED,
  countryChosenLine,
  countryFirstMessage,
  countryNeeded,
  newCompanyProfileJson,
  readProfile,
  rememberRefused,
  setProfile,
} from "./companyProfile.ts";
import { answerCountryCard } from "./countryAsk.ts";
import { COUNTRY_CURRENCIES } from "./countryCurrency.ts";
import * as Goals from "./goals.ts";
import * as AvalonRecords from "./AvalonRecords.ts";
import { AVALON_OWN_REFUSAL } from "../people/AvalonAccess.ts";
import * as LeadMoney from "./leadMoney.ts";
import { approvalDedupeKey, approvalEventId } from "../questions/approval.ts";
import * as LeadWork from "./leadWork.ts";
import * as RecordReads from "./recordReads.ts";
import { handlers as workHandlers } from "./mcp/handlers.ts";
import { AvalonWorkToolkit } from "./mcp/tools.ts";
import { typedFields } from "./leadFields.ts";
import { aboutTotal, addUp, dayIn, financialYearOf, formatMinor, parseAmount } from "./money.ts";
import { aboutInHome, type RecordedRate } from "./recordedRate.ts";
import { budgetFlags, budgetsAnswer, budgetsView } from "./budgets.ts";
import { cashAnswer, cashPosition, outlook, outlookAnswer } from "./moneyAnswers.ts";
import { markChatAttachments, markFileRead, markOutside } from "../lead/OutsideContent.ts";
import { MATCH_MOVED, partnersOwed } from "./partnersOwed.ts";
import {
  dates as datesView,
  moneySection,
  moneySummary,
  ownerLevelStillToInvoice,
} from "./moneyViews.ts";
import { AVALON_OWNER_LEVEL, seenBy, viewerOfPeople } from "./teamView.ts";
import * as Clients from "./ownerClients.ts";
import * as OwnerMoney from "./ownerMoney.ts";
import { weeklyFigures } from "../pulse/weekly.ts";
import {
  checkFields,
  defineProposed,
  listDef,
  owesIn,
  presetList,
  proposalFor,
} from "./registers.ts";
import { ensureBankList } from "./statements/bankList.ts";
import { waitLine } from "./statements/passwordBudget.ts";
import * as OwnerMoneyAnswers from "./ownerMoneyAnswers.ts";
import * as OwnerWork from "./ownerWork.ts";
import * as LeadDocuments from "../gendocs/leadDocuments.ts";
import * as Quotes from "../gendocs/quotes.ts";
import { backed, setAgainst } from "../gendocs/receipts.ts";
import { endOfDay } from "./recordRows.ts";
import { moneyOf } from "./projectSpine.ts";
import { agentPaid, agentPaymentTap, agentTook } from "./agentPayment.testkit.ts";
import { payloadHashOf } from "../operations/ActionGateway.ts";
import { SHARED_REFUSAL } from "../lead/Audience.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";

const decodeCash = Schema.decodeUnknownSync(AvalonCash);

// Invented org, people, amounts and files only; nothing here reads a real database.
const orgId = AvalonOrgId.make("org");
const otherOrg = AvalonOrgId.make("elsewhere");
const ownerId = AvalonPersonId.make("owner");
const lead = AvalonAgentId.make("lead");
const at = "2026-11-11T00:00:00.000Z";
const NOW = Date.parse("2026-11-12T06:00:00.000Z");
const people = [{ _tag: "person" as const, orgId, personId: ownerId }];
/** A PNG's signature and header, as a logo's size is read from them. */
const joined = (parts: ReadonlyArray<Uint8Array>) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};
const pngChunk = (type: string, data: Uint8Array) => {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, NodeZlib.crc32(out.subarray(4, 8 + data.length)));
  return out;
};
/** A real, blank RGBA PNG of this size. */
const photo: AvalonAttachment = {
  type: "image",
  id: "invented-photo",
  name: "photo.png",
  mimeType: "image/png",
  sizeBytes: 1,
};
const pngOf = (width: number, height: number) => {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 6, 0, 0, 0], 8);
  return joined([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", NodeZlib.deflateSync(new Uint8Array((width * 4 + 1) * height))),
    pngChunk("IEND", new Uint8Array()),
  ]);
};
/** A JPEG's headers, 120 × 400, cut off in its image data before it ends. */
const cutJpeg = new Uint8Array([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x78, 0x01, 0x90, 0x03, 0x01, 0x22, 0x00, 0x02,
  0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11,
  0x00, 0x3f, 0x00, 0xd2, 0xcf, 0x20, 0x8a, 0x28,
]);
const decodeCreateInput = Schema.decodeEffect(LeadWork.CreateInput);
const system = { actor: { _tag: "system" as const }, via: "import" as const };

const scope: McpInvocationScope = {
  environmentId: EnvironmentId.make("fixture"),
  requestNamespace: "fixture",
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: {
    threadId: ThreadId.make("lead-thread"),
    providerSessionId: "fixture",
    providerInstanceId: ProviderInstanceId.make("claude"),
  },
};
const identity = Layer.mock(AvalonIdentity)({
  owner: { _tag: "person" as const, orgId, personId: ownerId },
  isAgentThread: () => true,
  isLeadThread: () => true,
  resolveAgent: () =>
    Effect.succeed({
      _tag: "agent" as const,
      orgId,
      agentId: lead,
      ownerPersonId: ownerId,
      threadId: ThreadId.make("lead-thread"),
    }),
});
// Avalon's card for the owner, stored as the chat service stores a lead's question, and bound in the
// same transaction; no level gate here.
const gate = Layer.unwrap(
  Effect.map(SqlClient.SqlClient, (sql) =>
    Layer.mock(AvalonLevelGate)({
      ask: (agent, input, bind) =>
        Effect.gen(function* () {
          const messageId = `card-${input.clientMessageId}`;
          const widgetId = `choice:${messageId}`;
          const [{ seq }] = (yield* sql<{ seq: number }>`SELECT 1000 + COUNT(*) AS seq
            FROM avalon_widgets`) as [{ seq: number }];
          const state = {
            question: input.question,
            detail: input.detail ?? null,
            options: input.options.map((option, index) => ({
              optionId: `option-${index + 1}`,
              ...option,
            })),
            answer: null,
            ...(input.image === undefined ? {} : { image: input.image }),
          };
          yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
              author_agent_id, author_owner_person_id, author_thread_id, author_member_id,
              author_role, kind, body, mentions_json, status, created_at, client_message_id)
            VALUES (${messageId}, ${agent.orgId}, ${input.chatId}, ${seq}, 'agent', ${agent.agentId},
              ${ownerId}, 'lead-thread', 'lead-chat-lead', 'member', 'text', '', '[]', 'posted',
              ${at}, ${`send:${input.clientMessageId}`})
            ON CONFLICT DO NOTHING`;
          // Posted now, as the chat stamps it, so it takes taps for its day from now.
          const postedAt = DateTime.formatIso(DateTime.makeUnsafe(yield* Clock.currentTimeMillis));
          yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class,
              type, revision, state_json, awaiting_json, updated_at)
            VALUES (${widgetId}, ${agent.orgId}, ${input.chatId}, ${messageId}, 'native', 'choice', 1,
              ${JSON.stringify(state)}, ${JSON.stringify([ownerId])}, ${postedAt})
            ON CONFLICT DO NOTHING`;
          if (bind !== undefined) yield* bind({ widgetId } as never);
          return { widgetId } as never;
        }).pipe(sql.withTransaction, Effect.orDie),
      // As AvalonChatService.closeReplaced marks the card.
      closeReplaced: (_agent, widgetIds) =>
        Effect.forEach(
          widgetIds,
          (widgetId) => sql`UPDATE avalon_widgets SET closed_at = ${at},
            state_json = json_set(state_json, '$.replaced', json('true'))
            WHERE widget_id = ${widgetId}`,
        ).pipe(Effect.asVoid, Effect.orDie),
    }),
  ),
);
// No documents were made for these entries, so issuing one renders nothing (`DocJobs.test.ts`).
const documents = Layer.mergeAll(
  Layer.mock(AvalonDocRenderer)({ drawable: () => Effect.undefined }),
  Layer.mock(AvalonWorkspace)({}),
);
const sqlite = makeMigratedSqliteLayer();
const layer = Layer.mergeAll(
  AvalonRecords.layer,
  identity,
  gate,
  documents,
  AvalonShell.layer,
).pipe(
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(sqlite),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-money-" })),
  Layer.provideMerge(NodeServices.layer),
  withFixtureClock(NOW),
);

/**
 * A turn the owner woke with a message in the lead's chat; the turn before it ends. `files`
 * rides on the message as attachments.
 */
const turn = (n: number, body: string, files: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const attachments = files.map((name, index) => ({
      type: "file",
      id: `att-${n}-${index}`,
      name,
      mimeType: "image/jpeg",
      sizeBytes: 1000,
    }));
    yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
    yield* sql`UPDATE avalon_chats SET last_seq = ${n} WHERE chat_id = 'lead-chat'`;
    yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
        author_person_id, author_member_id, author_role, kind, body, mentions_json, status,
        created_at, attachments_json)
      VALUES (${`msg-${n}`}, ${orgId}, 'lead-chat', ${n}, 'human', ${ownerId}, 'lead-chat-owner',
        'owner', 'text', ${body}, '[]', 'posted', ${at}, ${JSON.stringify(attachments)})`;
    for (const [index] of files.entries())
      yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
        VALUES (${`att-${n}-${index}`}, ${orgId}, 'lead-chat', ${`msg-${n}`})`;
    yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
        status, event_ids, audience)
      VALUES (${`wake-${n}`}, ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running',
        ${JSON.stringify([`event-${n}`])}, 'owner_only')`;
    const event = {
      _tag: "chat.message",
      orgId,
      agentId: lead,
      eventId: `event-${n}`,
      receivedAt: at,
      dedupeKey: null,
      provenance: { _tag: "human", personId: ownerId, memberId: "lead-chat-owner" },
      chatId: "lead-chat",
      messageId: `msg-${n}`,
    };
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
        received_at, queued_at, state, wakeup_id)
      VALUES (${`event-${n}`}, ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify(event)},
        0, 0, 'claimed', ${`wake-${n}`})`;
    return `event-${n}`;
  });

/** A turn Avalon woke by itself for a pulse fact, with no person's word in it; the turn before ends. */
const pulseTurn = (n: number, factKey: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
    yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
        status, event_ids, audience)
      VALUES (${`wake-${n}`}, ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running',
        ${JSON.stringify([`event-${n}`])}, 'owner_only')`;
    const event = {
      _tag: "pulse",
      orgId,
      agentId: lead,
      eventId: `event-${n}`,
      receivedAt: at,
      dedupeKey: null,
      provenance: { _tag: "system" },
      factKeys: [factKey],
    };
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
        received_at, queued_at, state, wakeup_id)
      VALUES (${`event-${n}`}, ${orgId}, ${lead}, 'pulse', 'P2', ${JSON.stringify(event)},
        0, 0, 'claimed', ${`wake-${n}`})`;
    return `event-${n}`;
  });

/** The owner's hello to the lead at seq 1, before any `turn` from 2 on: not their set-up turn. */
const saidHello = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
      author_person_id, author_member_id, author_role, kind, body, mentions_json, status,
      created_at, attachments_json)
    VALUES ('msg-hello', ${orgId}, 'lead-chat', 1, 'human', ${ownerId}, 'lead-chat-owner',
      'owner', 'text', 'Hi', '[]', 'posted', ${at}, '[]')`;
});

/** The owner, one lead with its direct chat in India's time zone, and a second org. */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Co', ${at}), (${otherOrg}, 'Other', ${at})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
    VALUES (${ownerId}, ${orgId}, 'owner', 'Owner', ${at})`;
  yield* scopesNamed(orgId);
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at, retired_at) VALUES (${lead}, ${orgId}, 'Lead lead', 'lead', ${ownerId}, ${at}, NULL)`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('lead-chat', ${orgId}, 'direct', 'owner:lead', 0, ${at})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('lead-chat-owner', ${orgId}, 'lead-chat', 'person', ${ownerId}, 'owner', ${at})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES ('lead-chat-lead', ${orgId}, 'lead-chat', 'agent', ${lead}, 'member', ${at})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, thread_id, models_json,
      worker_projects_json, owner_chat_id)
    VALUES (${lead}, ${orgId}, 'Lead lead', 0, 'lead-thread', '{}', '[]', 'lead-chat')`;
});

/** The choices a list's Paid with field offers. */
const paidWith = (list: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ choices: string }>`SELECT json_extract(field.value, '$.choices')
        AS choices
      FROM avalon_registers r, json_each(json_extract(r.definition_json, '$.fields')) field
      WHERE r.register_id = ${list} AND json_extract(field.value, '$.key') = 'paidWith'`;
    return JSON.parse(row!.choices) as ReadonlyArray<string>;
  });

/** Proposes a list in one turn and creates it from the owner's yes in the next. */
const defined = (n: number, input: Omit<typeof LeadMoney.DefineInput.Type, "sourceEventId">) =>
  Effect.gen(function* () {
    const asked = yield* turn(n, "Start tracking this");
    const proposed = yield* LeadMoney.define(scope, { sourceEventId: asked, ...input });
    // Avalon's own invoices and quotes lists need no yes.
    if (proposed.status === "defined") return proposed;
    const yes = yield* turn(n + 1, "Yes, go ahead");
    return yield* LeadMoney.define(scope, { sourceEventId: yes, proposal: proposed.proposal! });
  });

/**
 * `personId`'s tap on Avalon's card, settled as the chat service settles a choice (the first answer
 * is the card's), with the tap row it posts and the turn it wakes.
 */
const tap = (n: number, widgetId: string, kind: "yes" | "no", personId: string = ownerId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [card] = yield* sql<{ state: string; messageId: string }>`SELECT state_json AS state,
        message_id AS "messageId" FROM avalon_widgets WHERE widget_id = ${widgetId}`;
    const state = JSON.parse(card!.state) as {
      options: Array<{ optionId: string; kind?: string }>;
    };
    const option = state.options.find((one) => one.kind === kind)!;
    const answer = { optionId: option.optionId, personId, via: "tap", emoji: null, answeredAt: at };
    yield* sql`UPDATE avalon_widgets SET state_json = ${JSON.stringify({ ...state, answer })},
        revision = revision + 1 WHERE widget_id = ${widgetId}`;
    yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
    yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
        author_person_id, author_member_id, author_role, kind, body, mentions_json, status,
        created_at, widget_id, reply_to)
      VALUES (${`tap-${n}`}, ${orgId}, 'lead-chat', ${2000 + n}, 'human', ${personId},
        'lead-chat-owner', 'owner', 'widget_action', '{}', '[]', 'posted', ${at}, ${widgetId},
        ${card!.messageId})`;
    yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
        status, event_ids, audience)
      VALUES (${`wake-${n}`}, ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running',
        ${JSON.stringify([`event-${n}`])}, 'owner_only')`;
    const event = {
      _tag: "widget.action",
      orgId,
      agentId: lead,
      eventId: `event-${n}`,
      receivedAt: at,
      dedupeKey: null,
      provenance: { _tag: "human", personId, memberId: "lead-chat-owner" },
      chatId: "lead-chat",
      messageId: `tap-${n}`,
      actionId: "choose",
    };
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
        received_at, queued_at, state, wakeup_id)
      VALUES (${`event-${n}`}, ${orgId}, ${lead}, 'widget.action', 'P0', ${JSON.stringify(event)},
        0, 0, 'claimed', ${`wake-${n}`})`;
    return `event-${n}`;
  });
/** What Money showed for a partner row: an address's not-yet-said group, or (Who is this) its owed one. */
const seenOf = (address: string | null, saying: boolean) =>
  OwnerMoneyAnswers.outlook(people, { orgId }).pipe(
    Effect.map((view) => {
      const unsaid = saying
        ? view.partnersUnsaid?.find((one) => one.address === address)
        : undefined;
      const owed = view.owedToPartners?.find(
        (one) => one.personId === null && one.address === address,
      );
      return unsaid !== undefined
        ? { entries: unsaid.entries ?? [], totals: unsaid.total }
        : { entries: owed?.entries ?? [], totals: owed?.owed ?? [] };
    }),
  );

const cardOf = (clientMessageId: string) => `choice:card-${clientMessageId}`;
/** Takes back every live payment on `key`, as the owner does on its page. */
const takeBackAll = (key: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const live = yield* sql<{ id: string }>`SELECT p.payment_id AS id FROM avalon_record_payments p
      JOIN avalon_records r ON r.org_id = p.org_id AND r.record_id = p.record_id
      WHERE r.org_id = ${orgId} AND r.key = ${key} AND p.voided_at IS NULL`;
    for (const { id } of live)
      yield* OwnerMoney.voidPayment(people, {
        orgId,
        key: AvalonRecordKey.make(key),
        paymentId: id,
      });
  });
/** The owner issues them: an invoice an agent made is a draft until then. */
const issueAll = (...keys: ReadonlyArray<string>) =>
  Effect.forEach(
    keys,
    (key) => OwnerMoney.issue(people, { orgId, key: AvalonRecordKey.make(key) }),
    {
      discard: true,
    },
  );

describe("amounts", () => {
  it("reads spoken and written amounts as exact minor units, and refuses the ambiguous", () => {
    for (const [text, minor, currency] of [
      ["4.2 lakh", 42_000_000, "INR"],
      ["₹1,23,456.78", 12_345_678, "INR"],
      ["Rs. 999/-", 99_900, "INR"],
      ["1.5 crore", 1_500_000_000, "INR"],
      ["12k", 1_200_000, "INR"],
      ["$12.5", 1_250, "USD"],
      ["EUR 0.10", 10, "EUR"],
      ["JPY 1500", 1_500, "JPY"],
      ["PKR 1,500", 1_500, "PKR"],
    ] as const)
      assert.deepStrictEqual(parseAmount(text, "INR"), { money: { minor, currency } }, text);
    for (const text of ["12.345", "$5 and ₹5", "a lot", "JPY 1.5", "99999999999999 crore", "-20"])
      assert.isTrue("error" in parseAmount(text, "INR"), text);
  });

  it("adds awkward amounts exactly and never mixes currencies", () => {
    const tenths = Array.from({ length: 10 }, () => ({ minor: 10, currency: "INR" }));
    assert.deepStrictEqual(
      addUp(
        [
          ...tenths,
          { minor: 1, currency: "USD" },
          { minor: Number.MAX_SAFE_INTEGER - 100, currency: "EUR" },
          { minor: 100, currency: "EUR" },
          { minor: 2, currency: "USD" },
        ],
        "INR",
      ),
      [
        { minor: 100, currency: "INR" },
        { minor: Number.MAX_SAFE_INTEGER, currency: "EUR" },
        { minor: 3, currency: "USD" },
      ],
    );
    // A refund row takes its part off, and a total may go below zero.
    assert.deepStrictEqual(
      addUp(
        [
          { minor: 500, currency: "INR" },
          { minor: -700, currency: "INR" },
        ],
        "INR",
      ),
      [{ minor: -200, currency: "INR" }],
    );
    // A company whose home currency is USD reads its own total first.
    assert.deepStrictEqual(
      addUp([...tenths, { minor: 3, currency: "USD" }], "USD").map((one) => one.currency),
      ["USD", "INR"],
    );
    assert.throws(() =>
      addUp(
        [
          { minor: Number.MAX_SAFE_INTEGER, currency: "INR" },
          { minor: 1, currency: "INR" },
        ],
        "INR",
      ),
    );
  });

  it("estimates totals at the owner's rates, summed exactly and rounded once", () => {
    const eur = [{ currency: "EUR", rate: "1.08", asOf: "2026-11-10" }];
    const usd = (minor: number) => ({ minor, currency: "USD" });
    const three = [
      usd(100_000),
      { minor: 50_000, currency: "EUR" },
      { minor: 2_000, currency: "AED" },
    ];
    assert.deepStrictEqual(aboutTotal(three, "USD", eur), {
      home: "USD",
      total: usd(154_000),
      missing: ["AED"],
    });
    // One currency says it exactly already; none with a rate is no estimate at all.
    assert.strictEqual(aboutTotal([usd(100_000)], "USD", eur), undefined);
    assert.strictEqual(
      aboutTotal(
        [
          { minor: 1, currency: "AED" },
          { minor: 1, currency: "GBP" },
        ],
        "USD",
        eur,
      ),
      undefined,
    );
    // A refund lowers the exact total and the estimate with it.
    const refunded = addUp(
      [usd(100_000), { minor: 50_000, currency: "EUR" }, { minor: -10_000, currency: "EUR" }],
      "USD",
    );
    assert.deepStrictEqual(refunded, [usd(100_000), { minor: 40_000, currency: "EUR" }]);
    assert.deepStrictEqual(aboutTotal(refunded, "USD", eur)?.total, usd(143_200));
    assert.deepStrictEqual(
      aboutTotal([usd(-100_000), { minor: -50_000, currency: "EUR" }], "USD", eur)?.total,
      usd(-154_000),
    );
    // $10.40 + €0.40 + £0.40 at 1.0 is $11.20, about $11; rounding each first would say $10.
    const par = [
      { currency: "EUR", rate: "1", asOf: "2026-11-10" },
      { currency: "GBP", rate: "1.0", asOf: "2026-11-10" },
    ];
    assert.deepStrictEqual(
      aboutTotal(
        [usd(1_040), { minor: 40, currency: "EUR" }, { minor: 40, currency: "GBP" }],
        "USD",
        par,
      )?.total,
      usd(1_100),
    );
    // Across decimals: ¥1,500 at 0.006543 is $9.8145 and KWD 1.000 at 3.25 is $3.25.
    assert.deepStrictEqual(
      aboutTotal(
        [usd(30), { minor: 1_500, currency: "JPY" }, { minor: 1_000, currency: "KWD" }],
        "USD",
        [
          { currency: "JPY", rate: "0.006543", asOf: "2026-11-10" },
          { currency: "KWD", rate: "3.25", asOf: "2026-11-10" },
        ],
      )?.total,
      usd(1_300),
    );
  });

  it.effect("estimates only when every foreign currency has a recorded rate", () =>
    Effect.gen(function* () {
      const at = Date.parse("2026-11-20T12:00:00Z");
      const totals = [
        { minor: 1_040, currency: "USD" },
        { minor: 40, currency: "EUR" },
        { minor: 40, currency: "GBP" },
        { minor: 10, currency: "CAD" },
      ];
      const rates: Record<string, RecordedRate> = {
        EUR: {
          invoiceCurrency: "EUR",
          receivedCurrency: "USD",
          rate: "1.000000",
          day: "2026-11-12",
        },
        GBP: {
          invoiceCurrency: "GBP",
          receivedCurrency: "USD",
          rate: "1.000000",
          day: "2026-11-03",
        },
        CAD: {
          invoiceCurrency: "CAD",
          receivedCurrency: "USD",
          rate: "0.700000",
          day: "2026-11-12",
        },
      };
      const read = (org: typeof orgId, from: string, to: string, asOf: number) =>
        Effect.succeed(org === orgId && to === "USD" && asOf === at ? rates[from] : undefined);
      assert.deepStrictEqual(yield* aboutInHome(orgId, totals, "USD", at, read), {
        total: { minor: 1_100, currency: "USD" },
        rateDays: ["2026-11-03", "2026-11-12"],
      });
      assert.isUndefined(yield* aboutInHome(orgId, totals.slice(0, 1), "USD", at, read));
      assert.isUndefined(
        yield* aboutInHome(orgId, [...totals, { minor: 10, currency: "JPY" }], "USD", at, read),
      );
    }).pipe(Effect.provide(sqlite)),
  );

  it("formats totals past a float's exact range digit for digit, signed", () => {
    const past = BigInt(Number.MAX_SAFE_INTEGER) * 10n + 7n;
    assert.strictEqual(formatMinor(past, "INR"), "₹90,07,19,92,54,74,099.17");
    assert.strictEqual(formatMinor(-past, "USD"), "-$900,719,925,474,099.17");
    assert.strictEqual(formatMinor(-5n, "INR"), "-₹0.05");
    const view = {
      month: "2026-11",
      budgets: [
        {
          budgetId: "bg",
          category: "travel",
          projectId: null,
          projectKey: null,
          projectTitle: null,
          currency: "INR",
          limitMinor: 100,
          spent: past,
          expenses: 2,
          status: "over" as const,
          notCounted: [],
        },
      ],
    };
    assert.deepInclude(budgetsAnswer(view).budgets[0], {
      spent: "₹90,07,19,92,54,74,099.17",
      over: "₹90,07,19,92,54,74,098.17",
    });
  });

  it("puts 31 March and 1 April in different financial years", () => {
    assert.strictEqual(financialYearOf("2026-03-31"), "FY2025-26");
    assert.strictEqual(financialYearOf("2026-04-01"), "FY2026-27");
    assert.strictEqual(financialYearOf("2099-12-31"), "FY2099-00");
    // A year from January is named by its one year; one from July spans two.
    assert.strictEqual(financialYearOf("2026-03-31", 1), "FY2026");
    assert.strictEqual(financialYearOf("2026-06-30", 7), "FY2025-26");
    assert.strictEqual(financialYearOf("2026-07-01", 7), "FY2026-27");
  });
});

describe("lists through the tools", () => {
  it.effect("the owner's later yes cannot carry an off-section list proposal out", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      for (const [n, template, id, label] of [
        [10, "expenses", "money", "Money"],
        [20, "invoices", "invoices", "Invoices and quotes"],
      ] as const) {
        const asked = yield* turn(n, `Track ${template}`);
        const proposed = yield* LeadMoney.define(scope, {
          sourceEventId: asked,
          template,
          fields: [{ label: "Batch", type: "text" }],
        });
        assert.equal(proposed.status, "proposed");
        yield* sql`INSERT INTO avalon_company_shell (org_id, shell_json, rev, set_by, set_at)
          VALUES (${orgId}, ${JSON.stringify([{ id, on: false }])}, 1, ${ownerId}, 0)`;
        yield* scopesNamed(orgId);
        const yes = yield* turn(n + 1, "Yes");
        const input = { sourceEventId: yes, proposal: proposed.proposal! };
        const off = yield* LeadMoney.define(scope, input).pipe(Effect.result);
        assert.equal(
          off._tag === "Failure" ? off.failure.message : off.success.status,
          `${label} is turned off for this company.`,
        );
        assert.lengthOf(
          yield* sql`SELECT 1 FROM avalon_registers WHERE org_id = ${orgId}
          AND register_id = ${template}`,
          0,
        );
        yield* sql`DELETE FROM avalon_company_shell WHERE org_id = ${orgId}`;
        yield* scopesNamed(orgId);
        assert.equal((yield* LeadMoney.define(scope, input)).status, "defined");
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("show a new or existing list as a section, with its check, on one card", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const listSections = sql<{ json: string | null }>`SELECT shell_json AS json
        FROM avalon_company_shell WHERE org_id = ${orgId}`.pipe(
        Effect.map(([row]) =>
          (
            JSON.parse(row?.json ?? "[]") as ReadonlyArray<{
              id: string;
              on: boolean;
              dock?: boolean;
            }>
          ).filter(({ id }) => id.startsWith("list:")),
        ),
      );
      const detail = (proposal: string) =>
        sql<{ state: string }>`SELECT state_json AS state FROM avalon_widgets
          WHERE widget_id = ${cardOf(`${STORED_ID.list}${proposal}`)}`.pipe(
          Effect.map(([row]) => (JSON.parse(row!.state) as { detail: string }).detail.split("\n")),
        );
      const asked = yield* turn(1, "We don't do deals. Give me Bookings with a date and a room");
      const bookings = {
        sourceEventId: asked,
        name: "Bookings",
        fields: [
          { label: "Booked for", type: "date" as const },
          { label: "Room", type: "text" as const },
          { label: "Counted", type: "yesno" as const },
          { label: "Format", type: "choice" as const, choices: ["In person", "Online"] },
        ],
        remindOn: "Booked for",
      };
      for (const [input, message] of [
        [
          { ...bookings, section: false },
          "Avalon Flow reminds and warns only for a list shown as a section: pass section true as well.",
        ],
        [
          { ...bookings, section: false, dock: true },
          "dock comes with section true: the phone's dock holds sections.",
        ],
        [
          { ...bookings, section: true, remindOn: "Room" },
          "remindOn names a date field, the list's own date or its due day; room isn't one.",
        ],
        [
          { sourceEventId: asked, template: "expenses" as const, section: true },
          "Expenses has its place in Avalon Flow already, so it can't be a section of its own.",
        ],
      ] as const)
        assert.include(yield* Effect.flip(LeadMoney.define(scope, input)), { message });
      const decodeDefine = Schema.decodeUnknownEffect(LeadMoney.DefineInput);
      const previousShape = {
        ...bookings,
        discussion: true,
        steps: true,
        children: [
          {
            from: "attendees",
            via: "booking",
            label: "Attendees",
            columns: ["title"],
            writable: { add: true, fields: ["title"] },
          },
        ],
        noun: "booking",
        prefix: "BK",
        fields: [
          ...bookings.fields,
          { label: "Site contact", type: "person" },
          { label: "Client link", type: "link", link: "clients", sensitive: true },
          { label: "Fee", type: "money" },
          { label: "Checklist file", type: "file" },
          { label: "Capacity", type: "number" },
        ],
        categories: ["Training"],
        states: ["open", "done"],
        stateNames: { open: "Booked", done: "Held" },
        amount: true,
        currency: "USD",
        sensitive: false,
        team: false,
        dueLabel: "Confirmation deadline",
        dateLabel: "Event day",
        section: true,
        dock: true,
        check: { field: "Capacity", below: 10 },
      };
      const dockedBookings = yield* decodeDefine(previousShape);
      const dockRefusal = {
        message: "The dock holds five places. Take one out of the dock first.",
      };
      assert.include(yield* Effect.flip(LeadMoney.define(scope, dockedBookings)), dockRefusal);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_list_proposals`, 0);
      yield* AvalonShell.set(orgId, ownerId, 0, [{ id: "clients", on: false }]);
      const before = yield* sql`SELECT * FROM avalon_widgets ORDER BY widget_id`;
      const misspelt = yield* decodeDefine({
        ...previousShape,
        fields: [
          { label: "Booked for", type: "date", senstive: true },
          ...previousShape.fields.slice(1),
        ],
      }).pipe(
        Effect.flatMap((input) => LeadMoney.define(scope, input)),
        Effect.result,
      );
      assert.strictEqual(misspelt._tag, "Failure");
      if (misspelt._tag === "Failure")
        assert.include(
          misspelt.failure.message,
          'List field takes no "senstive"; pass one of: label, type, choices, link, linkList, sensitive.',
        );
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_list_proposals`, 0);
      assert.deepStrictEqual(yield* sql`SELECT * FROM avalon_widgets ORDER BY widget_id`, before);
      const proposed = yield* LeadMoney.define(scope, dockedBookings);
      assert.strictEqual(proposed.status, "proposed");
      assert.includeMembers(yield* detail(proposed.proposal!), [
        "Counted (yes or no)",
        "Format (one of: In person, Online)",
        "Bookings will show as a section of its own, and in the phone's dock.",
        "Avalon Flow will remind whoever holds an entry on its Booked for day.",
      ]);
      assert.deepStrictEqual(yield* listSections, []);
      const yes = yield* turn(2, "Yes");
      const confirm = { sourceEventId: yes, proposal: proposed.proposal! };
      yield* AvalonShell.set(orgId, ownerId, 1, []);
      assert.include(yield* Effect.flip(LeadMoney.define(scope, confirm)), dockRefusal);
      assert.isUndefined(yield* listDef(orgId, "bookings"));
      assert.deepStrictEqual(yield* listSections, []);
      yield* AvalonShell.set(orgId, ownerId, 2, [{ id: "clients", on: false }]);
      yield* LeadMoney.define(scope, confirm);
      assert.deepStrictEqual(yield* listSections, [{ id: "list:bookings", on: true, dock: true }]);
      const definedBookings = yield* listDef(orgId, "bookings");
      assert.strictEqual(definedBookings?.remindOn, "bookedFor");
      assert.isTrue(definedBookings?.discussion);
      assert.isTrue(definedBookings?.steps);
      assert.deepStrictEqual(definedBookings?.children, previousShape.children);
      assert.includeMembers(definedBookings?.fields.map((field) => field.type) ?? [], [
        "date",
        "text",
        "yesno",
        "choice",
        "person",
        "link",
        "money",
        "file",
        "number",
      ]);
      const [setBy] = yield* sql<{ by: string }>`SELECT set_by AS by FROM avalon_company_shell`;
      assert.strictEqual(setBy?.by, ownerId);

      // An existing list asked to warn: the check and the section on one card, made on the yes.
      yield* defined(3, {
        name: "Stock",
        fields: [
          { label: "On hand", type: "number" },
          { label: "Reorder point", type: "number" },
          { label: "Shelf", type: "text" },
        ],
      });
      const warn = yield* turn(5, "Warn me when any item's on-hand goes below its reorder point");
      const check = { field: "On hand", below: "Reorder point" };
      for (const [input, message] of [
        [
          { check, section: false },
          "Avalon Flow reminds and warns only for a list shown as a section: pass section true as well.",
        ],
        [
          { check: { field: "Shelf", below: 3 }, section: true },
          "A check compares one of the list's number fields; shelf isn't one.",
        ],
        [
          { check: { field: "On hand", below: 3, above: 9 }, section: true },
          "A check is either below or above, not both.",
        ],
      ] as const)
        assert.include(
          yield* Effect.flip(
            LeadMoney.define(scope, { sourceEventId: warn, list: "stock", ...input }),
          ),
          { message },
        );
      const change = yield* LeadMoney.define(scope, {
        sourceEventId: warn,
        list: "stock",
        check,
        section: true,
      });
      assert.includeMembers(yield* detail(change.proposal!), [
        "Stock will show as a section of its own.",
        "Avalon Flow will warn about each entry whose On hand is below Reorder point.",
      ]);
      assert.isUndefined((yield* listDef(orgId, "stock"))?.check);
      const sure = yield* turn(6, "Yes");
      yield* LeadMoney.define(scope, { sourceEventId: sure, proposal: change.proposal! });
      assert.deepStrictEqual((yield* listDef(orgId, "stock"))?.check, {
        field: "onHand",
        below: "reorderPoint",
      });
      assert.deepStrictEqual(yield* listSections, [
        { id: "list:bookings", on: true, dock: true },
        { id: "list:stock", on: true },
      ]);
      // The way back: the same card stops the warning.
      const stop = yield* turn(7, "Stop warning me about stock");
      const unwatch = yield* LeadMoney.define(scope, {
        sourceEventId: stop,
        list: "stock",
        check: null,
      });
      assert.include(
        yield* detail(unwatch.proposal!),
        "Avalon Flow will stop warning about its entries.",
      );
      const fine = yield* turn(8, "Yes");
      yield* LeadMoney.define(scope, { sourceEventId: fine, proposal: unwatch.proposal! });
      assert.isUndefined((yield* listDef(orgId, "stock"))?.check);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a list asked to remind is set up in one call: its section and an Owner as holder",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const asked = yield* turn(1, "Track kit loans: who has what and when it's due back");
        const proposed = yield* LeadMoney.define(scope, {
          sourceEventId: asked,
          name: "Kit loans",
          fields: [
            { label: "Owner", type: "person" },
            { label: "Return date", type: "date" },
          ],
          remindOn: "Return date",
        });
        assert.strictEqual(proposed.status, "proposed");
        assert.deepStrictEqual(
          proposed.fields.map((one) => one.label),
          ["Return date"],
        );
        assert.include(proposed.next, "Owner is each entry's own owner, not a field.");
        assert.include(proposed.next, "Kit loans will show as a section of its own");
        const [card] = yield* sql<{ state: string }>`SELECT state_json AS state FROM avalon_widgets
        WHERE widget_id = ${cardOf(`${STORED_ID.list}${proposed.proposal!}`)}`;
        assert.include(
          (JSON.parse(card!.state) as { detail: string }).detail,
          "Kit loans will show as a section of its own.",
        );
        yield* LeadMoney.define(scope, {
          sourceEventId: yield* turn(2, "Yes"),
          proposal: proposed.proposal!,
        });
        assert.strictEqual((yield* listDef(orgId, "kit_loans"))?.remindOn, "returnDate");
        assert.isTrue(
          (yield* AvalonShell.get(orgId)).sections.some(({ id }) => id === "list:kit_loans"),
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "record tools accept a unique list name and offer ids for ambiguous and unknown names",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const proposed = yield* LeadMoney.define(scope, {
          sourceEventId: yield* turn(1, "Make a Room bookings list"),
          name: "Room bookings",
          fields: [{ label: "Room", type: "text" }],
        });
        const made = yield* LeadMoney.define(scope, {
          sourceEventId: yield* turn(2, "Yes"),
          proposal: proposed.proposal!,
        });
        const sourceEventId = yield* turn(3, "Book Juniper");
        const create = yield* decodeCreateInput({
          sourceEventId,
          records: [{ list: "  ROOM bookings ", title: "Juniper", fields: { room: "4" } }],
        });
        const result = yield* LeadWork.create(scope, create);
        const extended = yield* LeadMoney.define(scope, {
          sourceEventId: yield* turn(4, "Add an organiser"),
          list: " ROOM bookings ",
          fields: [{ label: "Organiser", type: "text" }],
        });
        assert.strictEqual(extended.list, made.list);
        const query = (list: string) => LeadWork.query(scope, { list });
        const found = yield* query(" room BOOKINGS ");
        assert.strictEqual(found.records[0]?.key, result.records[0]?.key);
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
        SELECT org_id, 'other', 'ROOM BOOKINGS', 'OTH', 0, created_at, definition_json
        FROM avalon_registers WHERE org_id = ${orgId} AND register_id = ${made.list}`;
        for (const name of ["Room bookings", "Room"]) {
          const refused = yield* query(name).pipe(Effect.flip);
          assert.include(refused.message, `Room bookings (${made.list})`);
          assert.include(refused.message, "ROOM BOOKINGS (other)");
        }
        assert.strictEqual((yield* query(made.list)).records[0]?.key, result.records[0]?.key);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a reminder names a date the way the list saved its field", () =>
    Effect.gen(function* () {
      yield* seed;
      const cases = [
        { label: "Due.", remindOn: "Due.", fields: ["room"], stored: undefined },
        { label: "Due date", remindOn: "Due date", fields: ["dueDate", "room"], stored: "dueDate" },
        { label: "Due date", remindOn: "Due", fields: ["dueDate", "room"], stored: undefined },
      ] as const;
      for (const [index, one] of cases.entries()) {
        const name = ["Kit loans", "Van hire", "Tool hire"][index]!;
        const asked = yield* turn(index * 2 + 1, "Track the kit and remind the holder when due");
        const proposed = yield* LeadMoney.define(scope, {
          sourceEventId: asked,
          name,
          fields: [
            { label: one.label, type: "date" },
            { label: "Room", type: "text" },
          ],
          remindOn: one.remindOn,
        });
        const yes = yield* turn(index * 2 + 2, "Yes");
        yield* LeadMoney.define(scope, { sourceEventId: yes, proposal: proposed.proposal! });
        const def = yield* listDef(orgId, name.toLowerCase().replace(" ", "_"));
        assert.deepStrictEqual(
          [def?.fields.map((field) => field.key), def?.remindOn],
          [one.fields, one.stored],
          name,
        );
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("remind on a list's own date: late and due today reach the holder; null stops it", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const detail = (proposal: string) =>
        sql<{ state: string }>`SELECT state_json AS state FROM avalon_widgets
          WHERE widget_id = ${cardOf(`${STORED_ID.list}${proposal}`)}`.pipe(
          Effect.map(([row]) => (JSON.parse(row!.state) as { detail: string }).detail.split("\n")),
        );
      const asked = yield* turn(1, "Give me Bookings with a room, and remind me on the day");
      const proposed = yield* LeadMoney.define(scope, {
        sourceEventId: asked,
        name: "Bookings",
        fields: [
          { label: "Room", type: "text" },
          { label: "Seats", type: "number" },
        ],
        dateLabel: "Booking date",
        section: true,
        remindOn: "Booking date",
      });
      assert.include(
        yield* detail(proposed.proposal!),
        "Avalon Flow will remind whoever holds an entry on its Booking date day.",
      );
      const yes = yield* turn(2, "Yes");
      yield* LeadMoney.define(scope, { sourceEventId: yes, proposal: proposed.proposal! });
      assert.strictEqual((yield* listDef(orgId, "bookings"))?.remindOn, "date");
      const add = yield* turn(3, "Two bookings");
      yield* LeadWork.create(scope, {
        sourceEventId: add,
        records: [
          {
            list: "bookings",
            title: "Tidewater Freight",
            date: "2026-11-11",
            fields: { room: "4" },
          },
          { list: "bookings", title: "Ambermill", date: "2026-11-12", fields: { room: "2" } },
        ],
      });
      const told = yield* AvalonPulse.tick(orgId, NOW);
      const entryTold = told.told.filter((one) => one.key.startsWith("entry_late:"));
      assert.deepStrictEqual(
        entryTold.map((one) => [one.to, one.key.split("=")[0]]),
        [
          ["owner", "entry_late:BOO-1:due"],
          ["owner", "entry_late:BOO-2:soon"],
        ],
      );
      const stop = yield* turn(4, "Stop the reminders");
      const unwatch = yield* LeadMoney.define(scope, {
        sourceEventId: stop,
        list: "bookings",
        remindOn: null,
      });
      assert.include(
        yield* detail(unwatch.proposal!),
        "Avalon Flow will stop reminding on its entries' date.",
      );
      const sure = yield* turn(5, "Yes");
      yield* LeadMoney.define(scope, { sourceEventId: sure, proposal: unwatch.proposal! });
      assert.isUndefined((yield* listDef(orgId, "bookings"))?.remindOn);
      const after = yield* AvalonPulse.read({ orgId, at: NOW, viewer: { _tag: "owner" } });
      assert.isFalse(after.facts.some((fact) => fact.sense === "entry_late"));
      // The due day needs nothing stored: the card says so, as today's reminder line.
      const onDue = yield* turn(6, "Remind on the due day");
      const due = yield* LeadMoney.define(scope, {
        sourceEventId: onDue,
        list: "bookings",
        remindOn: "due",
      });
      assert.deepStrictEqual(yield* detail(due.proposal!), [
        "Avalon Flow will remind whoever holds an entry on its due day.",
      ]);

      // A new entry has no prior delivery in the pulse ledger.
      const addAgain = yield* turn(7, "One more booking");
      yield* LeadWork.create(scope, {
        sourceEventId: addAgain,
        records: [{ list: "bookings", title: "Freight pickup", date: "2026-11-11" }],
      });
      const update = {
        orgId,
        list: "bookings",
        rev: (yield* listDef(orgId, "bookings"))!.rev,
        remindOn: "date",
        accept: ["remindOn", "check"],
      };
      const set = yield* OwnerMoney.updateList(people, update);
      assert.strictEqual(set.remindOn, "date");
      assert.strictEqual(set.rev, update.rev + 1);
      const retold = yield* AvalonPulse.tick(orgId, NOW + 1_000);
      assert.deepStrictEqual(
        retold.told
          .filter((one) => one.key.startsWith("entry_late:"))
          .map((one) => [one.to, one.key.split("=")[0]]),
        [["owner", "entry_late:BOO-3:due"]],
      );

      const cleared = yield* OwnerMoney.updateList(people, {
        ...update,
        rev: set.rev,
        remindOn: null,
      });
      assert.isUndefined(cleared.remindOn);
      assert.strictEqual(cleared.rev, set.rev + 1);

      const zoya = AvalonPersonId.make("zoya");
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES (${zoya}, ${orgId}, 'zoya', 'Zoya', ${at})`;
      yield* scopesNamed(orgId);
      assert.include(
        yield* Effect.flip(
          OwnerMoney.updateList([{ _tag: "person", orgId, personId: zoya }], {
            ...update,
            rev: cleared.rev,
          }),
        ),
        {
          reason: "not_allowed",
          message: "Only an owner can do that in Work.",
        },
      );
      assert.include(
        yield* Effect.flip(
          OwnerMoney.updateList(people, {
            ...update,
            rev: cleared.rev,
            check: { field: "room", below: 2 },
          }),
        ),
        {
          reason: "invalid_state",
          message: "A check compares one of the list's number fields; room isn't one.",
        },
      );

      const askRooms = yield* turn(8, "Track Rooms");
      const rooms = yield* LeadMoney.define(scope, { sourceEventId: askRooms, name: "Rooms" });
      const approveRooms = yield* turn(9, "Yes");
      yield* LeadMoney.define(scope, { sourceEventId: approveRooms, proposal: rooms.proposal! });
      assert.include(
        yield* Effect.flip(
          OwnerMoney.updateList(people, {
            ...update,
            list: "rooms",
            rev: (yield* listDef(orgId, "rooms"))!.rev,
          }),
        ),
        {
          reason: "invalid_state",
          message:
            "Avalon Flow reminds and warns only for a list shown as a section: pass section true as well.",
        },
      );

      const watched = yield* OwnerMoney.updateList(people, {
        ...update,
        rev: cleared.rev,
        check: { field: "seats", below: 2 },
      });
      assert.deepStrictEqual(watched.check, { field: "seats", below: 2 });
      const unchanged = yield* OwnerMoney.updateList(people, {
        ...update,
        rev: watched.rev,
        check: { field: "seats", below: 2 },
      });
      assert.strictEqual(unchanged.rev, watched.rev);
      const unwatched = yield* OwnerMoney.updateList(people, {
        ...update,
        rev: unchanged.rev,
        remindOn: "due",
        check: null,
      });
      assert.isUndefined(unwatched.remindOn);
      assert.isUndefined(unwatched.check);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("are created only from the owner's later yes, then take entries totalled exactly", () =>
    Effect.gen(function* () {
      yield* seed;
      const asked = yield* turn(1, "Start tracking expenses");
      // Before any list exists, an expense has nowhere to go.
      const early = yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [{ list: "expenses", title: "Invented taxi", amount: "450" }],
      }).pipe(Effect.flip);
      assert.include(early, { reason: "not_found" });
      const proposed = yield* LeadMoney.define(scope, {
        sourceEventId: asked,
        template: "expenses",
        fields: [{ label: "Project code", type: "text" }],
      });
      assert.strictEqual(proposed.status, "proposed");
      assert.include(
        proposed.fields.map((one) => one.key),
        "projectCode",
      );
      // The same turn can't carry its own proposal out: the owner hasn't answered.
      const same = yield* LeadMoney.define(scope, {
        sourceEventId: asked,
        proposal: proposed.proposal!,
      }).pipe(Effect.flip);
      assert.include(same, { reason: "not_allowed" });
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(
        yield* sql`SELECT register_id FROM avalon_registers WHERE register_id = 'expenses'`,
        [],
      );

      const yes = yield* turn(2, "Yes");
      const made = yield* LeadMoney.define(scope, {
        sourceEventId: yes,
        proposal: proposed.proposal!,
      });
      assert.strictEqual(made.status, "defined");
      // A retry of the yes returns the same list and adds nothing.
      yield* LeadMoney.define(scope, { sourceEventId: yes, proposal: proposed.proposal! });
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_registers WHERE register_id = 'expenses'`, 1);

      // An amount in the title is refused; the amount field takes it.
      const titled = yield* LeadWork.create(scope, {
        sourceEventId: yes,
        records: [{ list: "expenses", title: "Taxi ₹450" }],
      }).pipe(Effect.flip);
      assert.include(titled, { reason: "invalid_state" });
      const rows = [
        {
          list: "expenses",
          title: "Invented taxi",
          amount: "0.10",
          category: "travel",
          date: "2026-11-02",
        },
        {
          list: "expenses",
          title: "Invented cab",
          amount: "0.20",
          category: "travel",
          date: "2026-11-03",
        },
        {
          list: "expenses",
          title: "Invented stand",
          amount: "4.2 lakh",
          category: "hardware",
          date: "2026-11-04",
        },
        {
          list: "expenses",
          title: "Invented domain",
          amount: "$12.34",
          category: "software",
          date: "2026-11-05",
        },
        {
          list: "expenses",
          title: "Invented hosting",
          amount: "USD 0.66",
          category: "software",
          date: "2026-11-06",
        },
      ];
      // K023: 4.2 lakh after rows of paise reads like a slip until the agent says it is right.
      const slip = yield* LeadWork.create(scope, { sourceEventId: yes, records: rows }).pipe(
        Effect.flip,
      );
      assert.include(
        slip.message,
        'Row 3 ("Invented stand"): ₹4,20,000.00 is far above anything in Expenses (largest ₹0.20).',
      );
      const created = yield* LeadWork.create(scope, {
        sourceEventId: yes,
        records: rows.map((row) =>
          row.title === "Invented stand" ? { ...row, confirmed: true } : row,
        ),
      });
      assert.deepStrictEqual(
        created.records.map((one) => one.key),
        ["EXP-1", "EXP-2", "EXP-3", "EXP-4", "EXP-5"],
      );
      // A money list keeps its own rule: what the agent records there stays the agent's.
      const held = yield* sql<{
        held: string;
      }>`SELECT DISTINCT owner_kind || ':' || owner_id AS held
        FROM avalon_records WHERE register_id = 'expenses'`;
      assert.deepStrictEqual(held, [{ held: `agent:${lead}` }]);
      assert.isTrue(created.records.every((one) => one.routed === undefined));
      const all = yield* LeadWork.query(scope, { list: "expenses", groupBy: "category" });
      assert.deepStrictEqual(all.totals, ["₹4,20,000.30", "$13.00"]);
      assert.isTrue(all.sensitive);
      assert.deepStrictEqual(all.groups?.map((one) => [one.group, one.totals]).toSorted(), [
        ["hardware", ["₹4,20,000.00"]],
        ["software", ["$13.00"]],
        ["travel", ["₹0.30"]],
      ]);
      // summary keeps the count, exact totals and groups, and shrinks each row to its key.
      const compact = yield* LeadWork.query(scope, {
        list: "expenses",
        groupBy: "category",
        summary: true,
      });
      const { records: allRows, ...rest } = all;
      assert.deepStrictEqual(compact, {
        ...rest,
        records: [],
        keys: allRows.map((one) => one.key),
      });
      assert.deepStrictEqual(
        (yield* LeadWork.query(scope, { list: "expenses", summary: true, limit: 2 })).next,
        2,
      );
      // The service figures are integers per currency, never a float sum.
      const records = yield* AvalonRecords.AvalonRecords;
      const totals = yield* records.totals(orgId, { list: "expenses" });
      assert.deepStrictEqual(totals.total, [
        { minor: 42_000_030, currency: "INR" },
        { minor: 1_300, currency: "USD" },
      ]);

      // The owner's list screen: one category over some days, with every match summed.
      const travel = yield* OwnerWork.list(people, {
        orgId,
        list: "expenses",
        listCategory: "travel",
        dateFrom: "2026-11-03",
        dateTo: "2026-11-30",
        totalsBy: "month",
        limit: 1,
      });
      assert.deepStrictEqual(
        [travel.records.map((one) => one.key), travel.total, travel.totals],
        [
          ["EXP-2"],
          1,
          {
            total: [{ minor: 20, currency: "INR" }],
            groups: [{ group: "2026-11", count: 1, total: [{ minor: 20, currency: "INR" }] }],
          },
        ],
      );
      const byCategory = yield* OwnerWork.list(people, {
        orgId,
        list: "expenses",
        totalsBy: "category",
        limit: 1,
      });
      assert.deepStrictEqual(
        byCategory.totals?.groups.map((one) => [one.group, one.count]).toSorted(),
        [
          ["hardware", 1],
          ["software", 2],
          ["travel", 2],
        ],
      );

      // The owner renames a state the list uses; one it doesn't use is refused.
      const [expenses] = (yield* OwnerMoney.lists(people, { orgId })).lists.filter(
        (one) => one.list === "expenses",
      );
      const renamed = yield* OwnerMoney.updateList(people, {
        orgId,
        list: "expenses",
        rev: expenses!.rev,
        stateLabels: { done: "Settled" },
      });
      assert.deepStrictEqual(
        [renamed.stateLabels.done, renamed.stateLabels.open, renamed.rev],
        ["Settled", "To pay", expenses!.rev + 1],
      );
      const unused = yield* OwnerMoney.updateList(people, {
        orgId,
        list: "expenses",
        rev: renamed.rev,
        stateLabels: { doing: "Under way" },
      }).pipe(Effect.flip);
      assert.include(unused, { reason: "invalid_state" });

      // A void entry stays in the list and out of its sum, unless void is what was asked for.
      yield* LeadWork.update(scope, { key: "EXP-3", sourceEventId: yes, state: "dropped" });
      const everything = yield* OwnerWork.list(people, {
        orgId,
        list: "expenses",
        totalsBy: "none",
        limit: 1,
      });
      const voided = yield* OwnerWork.list(people, {
        orgId,
        list: "expenses",
        states: ["dropped"],
        totalsBy: "none",
      });
      assert.deepStrictEqual(
        [everything.total, everything.totals?.total, voided.totals?.total],
        [
          5,
          [
            { minor: 30, currency: "INR" },
            { minor: 1_300, currency: "USD" },
          ],
          [{ minor: 42_000_000, currency: "INR" }],
        ],
      );
      // K004: an amount-only edit of a dollar expense stays in dollars, not the list's rupees.
      yield* LeadWork.update(scope, { sourceEventId: yes, key: "EXP-4", amount: "15" });
      assert.deepStrictEqual((yield* records.get(orgId, "EXP-4"))?.currency, "USD");
      assert.strictEqual((yield* records.get(orgId, "EXP-4"))?.amountMinor, 1_500);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "take a tap only on the proposal's own card, a typed yes for all pending, and a No as final",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const asked = yield* turn(1, "Track receipts and expenses, and dates too");
        const receipts = yield* LeadMoney.define(scope, {
          sourceEventId: asked,
          template: "receipts",
        });
        const expenses = yield* LeadMoney.define(scope, {
          sourceEventId: asked,
          template: "expenses",
        });
        const dates = yield* LeadMoney.define(scope, { sourceEventId: asked, template: "dates" });
        // Each proposal is put to the owner on a card of its own, with its fields.
        const [card] = yield* sql<{ widgetId: string; state: string }>`SELECT p.widget_id AS
            "widgetId", w.state_json AS state FROM avalon_list_proposals p
          JOIN avalon_widgets w ON w.widget_id = p.widget_id
          WHERE p.proposal_id = ${receipts.proposal!}`;
        assert.strictEqual(card!.widgetId, cardOf(`${STORED_ID.list}${receipts.proposal!}`));
        assert.include(JSON.parse(card!.state).question, "Receipts");
        assert.include(JSON.parse(card!.state).detail.split("\n"), "Receipt number");
        assert.deepInclude(receipts.fields, {
          key: "number",
          label: "Receipt number",
          type: "text",
        });
        const define = (sourceEventId: string, proposal: string) =>
          LeadMoney.define(scope, { sourceEventId, proposal });

        // A teammate's tap is no answer, and nor is the owner's yes on some other question.
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES ('mate', ${orgId}, 'mate', 'Mate', ${at})`;
        yield* scopesNamed(orgId);
        const strangers = yield* tap(
          2,
          cardOf(`${STORED_ID.list}${receipts.proposal!}`),
          "yes",
          "mate",
        );
        assert.include(yield* Effect.flip(define(strangers, receipts.proposal!)), {
          reason: "not_allowed",
        });
        const other = yield* tap(3, cardOf(`${STORED_ID.list}${expenses.proposal!}`), "yes");
        assert.include(yield* Effect.flip(define(other, dates.proposal!)), {
          reason: "not_allowed",
        });
        // That yes was for expenses, so it carries expenses out, once.
        assert.strictEqual((yield* define(other, expenses.proposal!)).status, "defined");
        assert.strictEqual((yield* define(other, expenses.proposal!)).status, "defined");
        assert.lengthOf(
          yield* sql`SELECT 1 FROM avalon_registers WHERE register_id = 'expenses'`,
          1,
        );

        // A No on its card ends a proposal: no later message carries it out.
        const no = yield* tap(4, cardOf(`${STORED_ID.list}${dates.proposal!}`), "no");
        assert.include(yield* Effect.flip(define(no, dates.proposal!)), { reason: "not_allowed" });
        const later = yield* turn(5, "Yes, do it");
        assert.include(yield* Effect.flip(define(later, dates.proposal!)), {
          reason: "not_allowed",
        });
        // One typed yes may answer every proposal still pending before it; the model judges it.
        assert.strictEqual((yield* define(later, receipts.proposal!)).status, "defined");
        assert.deepStrictEqual(
          yield* sql`SELECT register_id FROM avalon_registers WHERE register_id = 'dates'`,
          [],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("keep a defined list's sensitive fields out of what search shows as public", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, {
        name: "Leave",
        fields: [
          { label: "Reason", type: "text", sensitive: true },
          { label: "Cover", type: "text" },
        ],
      });
      const asked = yield* turn(3, "Log my leave");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          {
            list: "leave",
            title: "Invented week off",
            fields: { reason: "zqsurgery", cover: "zqcolleague" },
          },
        ],
      });
      const sql = yield* SqlClient.SqlClient;
      const parts = (word: string) =>
        sql<{ part: string }>`SELECT m.part FROM avalon_search s
          JOIN avalon_search_rows m ON m.id = s.rowid WHERE avalon_search MATCH ${word}`;
      assert.deepStrictEqual(yield* parts("zqsurgery"), [{ part: "sensitive" }]);
      assert.deepStrictEqual(yield* parts("zqcolleague"), [{ part: "public" }]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("groups by Indian financial year in the owner's zone, not UTC", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "expenses" });
      const records = yield* AvalonRecords.AvalonRecords;
      // 20:00 UTC on 31 March is already 1 April in India.
      for (const [title, dateAt] of [
        ["Invented March rent", Date.parse("2026-03-31T12:00:00.000Z")],
        ["Invented April rent", Date.parse("2026-03-31T20:00:00.000Z")],
      ] as const)
        yield* records.create(orgId, system, {
          list: "expenses",
          title,
          owner: { _tag: "person", personId: ownerId },
          amount: { minor: 100_00, currency: "INR" },
          dateAt,
          originKey: title,
        });
      const byYear = yield* records.totals(orgId, { list: "expenses" }, "financialYear");
      assert.deepStrictEqual(byYear.groups, [
        { group: "FY2025-26", count: 1, total: [{ minor: 100_00, currency: "INR" }] },
        { group: "FY2026-27", count: 1, total: [{ minor: 100_00, currency: "INR" }] },
      ]);
      // Undated, it belongs to the month it was added in, wherever it is due.
      yield* records.create(orgId, system, {
        list: "expenses",
        title: "Invented undated bill",
        owner: { _tag: "person", personId: ownerId },
        amount: { minor: 100_00, currency: "INR" },
        dueAt: Date.parse("2026-12-01T06:00:00.000Z"),
        originKey: "undated",
      });
      const november = yield* records.totals(
        orgId,
        {
          list: "expenses",
          dateFrom: Date.parse("2026-10-31T18:30:00.000Z"),
          dateTo: Date.parse("2026-11-30T18:30:00.000Z"),
        },
        "month",
      );
      assert.deepStrictEqual(
        november.groups?.map((one) => one.group),
        ["2026-11"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("totals any number of entries, added up by the database", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "expenses" });
      const records = yield* AvalonRecords.AvalonRecords;
      const sql = yield* SqlClient.SqlClient;
      yield* records.create(orgId, system, {
        list: "expenses",
        title: "Invented coffee",
        owner: { _tag: "person", personId: ownerId },
        amount: { minor: 1, currency: "INR" },
        dateAt: Date.parse("2026-11-10T06:00:00.000Z"),
        category: "travel",
        originKey: "coffee",
      });
      // Past the 20,000 entries totals used to refuse.
      yield* sql`CREATE TEMP TABLE copies AS
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20500)
        SELECT r.* FROM avalon_records r JOIN n WHERE r.org_id = ${orgId} AND r.origin_key = 'coffee'`;
      yield* sql`UPDATE copies SET record_id = record_id || '-' || rowid,
        key = key || '-' || rowid, origin_key = origin_key || '-' || rowid`;
      yield* sql`INSERT INTO avalon_records SELECT * FROM copies`;
      yield* scopesNamed(orgId);
      const all = yield* records.totals(orgId, { list: "expenses" });
      assert.strictEqual(all.counted, 20_501);
      assert.deepStrictEqual(all.total, [{ minor: 20_501, currency: "INR" }]);
      const byMonth = yield* records.totals(orgId, { list: "expenses" }, "month");
      assert.deepStrictEqual(byMonth.groups, [
        { group: "2026-11", count: 20_501, total: [{ minor: 20_501, currency: "INR" }] },
      ]);
      const byCategory = yield* records.totals(orgId, { list: "expenses" }, "category");
      assert.deepStrictEqual(byCategory.groups, [
        { group: "travel", count: 20_501, total: [{ minor: 20_501, currency: "INR" }] },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "keep a receipt from the turn's own message, and an unreadable one as a suggestion",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "expenses" });
        const sent = yield* turn(3, "Receipts", ["taxi.jpg", "blurry.jpg"]);
        const kept = yield* LeadWork.create(scope, {
          sourceEventId: sent,
          records: [
            {
              list: "expenses",
              title: "Invented taxi",
              amount: "₹450",
              date: "2026-11-10",
              fields: { vendor: "Invented Cabs", receipt: ["taxi.jpg"] },
            },
            {
              list: "expenses",
              title: "Receipt to check",
              date: "2026-11-10",
              suggested: true,
              fields: { receipt: ["blurry.jpg"] },
            },
          ],
        });
        const records = yield* AvalonRecords.AvalonRecords;
        const taxi = yield* records.get(orgId, kept.records[0]!.key);
        const detail = yield* records.detail(taxi!);
        assert.deepStrictEqual(
          detail.files?.map((one) => one.name),
          ["taxi.jpg"],
        );
        // A file this turn's messages don't carry is refused, so no entry points at it.
        const missing = yield* LeadWork.create(scope, {
          sourceEventId: sent,
          records: [
            { list: "expenses", title: "Invented lunch", fields: { receipt: ["lunch.jpg"] } },
          ],
        }).pipe(Effect.flip);
        assert.include(missing, { reason: "invalid_state" });
        // W-26: a vendor is who was paid, never the document's word for itself or its file name.
        for (const vendor of ["Receipt", "invoice #123", "Bill No. 4", "IMG_1234.jpg", "scan.PDF"])
          assert.include(
            (yield* LeadWork.create(scope, {
              sourceEventId: sent,
              records: [{ list: "expenses", title: "Invented taxi", fields: { vendor } }],
            }).pipe(Effect.flip)).message,
            "is not a vendor",
            vendor,
          );
        // An agent reading a bill for 0, such as a free plan's, records nothing.
        const free = { list: "expenses", title: "Invented hosting", date: "2026-11-10" };
        for (const amount of ["0", "$0.00"])
          assert.include(
            (yield* LeadWork.create(scope, {
              sourceEventId: sent,
              records: [{ ...free, amount }],
            }).pipe(Effect.flip)).message,
            "An expense for 0 cost nothing",
          );
        assert.include(
          (yield* LeadWork.update(scope, {
            sourceEventId: sent,
            key: taxi!.key,
            amount: "0",
          }).pipe(Effect.flip)).message,
          "An expense for 0 cost nothing",
        );
        // The owner may keep one for 0, but a vendor named Receipt is refused for them too.
        const ownerEdit = (
          patch: Omit<Parameters<typeof OwnerWork.update>[1], "orgId" | "key" | "rev">,
        ) =>
          Effect.gen(function* () {
            const row = yield* records.get(orgId, taxi!.key);
            return yield* OwnerWork.update(people, {
              orgId,
              key: taxi!.key,
              rev: row!.rev,
              ...patch,
            });
          });
        assert.strictEqual(
          (yield* ownerEdit({ amount: { minor: 0, currency: "INR" } })).amount?.minor,
          0,
        );
        assert.include(
          (yield* Effect.flip(ownerEdit({ fields: { vendor: "RECEIPT" } }))).message,
          "is not a vendor",
        );
        // The suggestion waits for the owner, who confirms it once they've read the receipt.
        const blurry = yield* records.get(orgId, kept.records[1]!.key);
        assert.strictEqual(blurry!.confirmed, 0);
        yield* OwnerWork.confirm(people, { orgId, key: blurry!.key, rev: blurry!.rev });
        assert.strictEqual((yield* records.get(orgId, blurry!.key))!.confirmed, 1);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps an undated refund separate from the original charge", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "expenses" });
      const entry = { list: "expenses", title: "Invented hosting", state: "open" as const };
      const add = (sourceEventId: Effect.Success<ReturnType<typeof turn>>, amount: string) =>
        LeadWork.create(scope, { sourceEventId, records: [{ ...entry, amount }] });
      const charge = yield* add(yield* turn(3, "Log a charge"), "500");
      const refund = yield* add(yield* turn(4, "Log a refund"), "-500");
      assert.deepInclude(charge.records[0], { key: "EXP-1", created: true });
      assert.deepInclude(refund.records[0], { key: "EXP-2", created: true });
      const duplicate = yield* add(yield* turn(5, "Log the refund again"), "-500").pipe(
        Effect.flip,
      );
      assert.include(duplicate.message, 'EXP-2 "Invented hosting" is open');
    }).pipe(Effect.provide(layer)),
  );

  it.effect("record one charge mailed as an invoice and a receipt once, keeping both files", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "expenses" });
      const charge = (title: string, file: string, date = "2026-11-10") => ({
        list: "expenses",
        title,
        amount: "₹1,770",
        date,
        fields: { vendor: "Invented Cloud", receipt: [file] },
      });
      const mailed = yield* turn(3, "Fwd: Your receipt", ["invoice-77.pdf", "receipt-77.pdf"]);
      const pair = [
        charge("Invented Cloud invoice", "invoice-77.pdf"),
        charge("Invented Cloud receipt", "receipt-77.pdf"),
      ];
      const kept = yield* LeadWork.create(scope, { sourceEventId: mailed, records: pair });
      assert.deepStrictEqual(
        kept.records.map((one) => [one.key, one.created]),
        [
          ["EXP-1", true],
          ["EXP-1", false],
        ],
      );
      const records = yield* AvalonRecords.AvalonRecords;
      const files = (key: string) =>
        records.get(orgId, key).pipe(
          Effect.flatMap((entry) => records.detail(entry!)),
          Effect.map((detail) => detail.files?.map((one) => one.name)),
        );
      assert.deepStrictEqual(yield* files("EXP-1"), ["invoice-77.pdf", "receipt-77.pdf"]);
      // A retry is the same entry, and keeps each file once.
      const again = yield* LeadWork.create(scope, { sourceEventId: mailed, records: pair });
      assert.deepStrictEqual(
        again.records.map((one) => one.key),
        ["EXP-1", "EXP-1"],
      );
      assert.deepStrictEqual(yield* files("EXP-1"), ["invoice-77.pdf", "receipt-77.pdf"]);
      // The same charge in another mail is another charge.
      const next = yield* turn(4, "Fwd: Your receipt", ["receipt-78.pdf"]);
      const other = yield* LeadWork.create(scope, {
        sourceEventId: next,
        records: [charge("Invented Cloud receipt", "receipt-78.pdf", "2026-11-11")],
      });
      assert.deepInclude(other.records[0], { key: "EXP-2", created: true });
      // Two receipts for the same price in one mail are two purchases.
      const two = yield* turn(5, "Fwd: Your receipts", ["Receipt-2001.pdf", "Receipt-2002.pdf"]);
      const bought = yield* LeadWork.create(scope, {
        sourceEventId: two,
        records: [
          charge("Invented Cloud seat", "Receipt-2001.pdf", "2026-11-12"),
          charge("Invented Cloud domain", "Receipt-2002.pdf", "2026-11-13"),
        ],
      });
      assert.deepStrictEqual(
        bought.records.map((one) => [one.key, one.created]),
        [
          ["EXP-3", true],
          ["EXP-4", true],
        ],
      );
      // Named in besides, an invoice and a receipt stay apart too.
      const told = yield* turn(6, "Fwd: Two orders", ["Invoice-88.pdf", "Receipt-88.pdf"]);
      const plan = { ...charge("Invented Cloud plan", "Invoice-88.pdf"), amount: "₹590" };
      yield* LeadWork.create(scope, { sourceEventId: told, records: [plan] });
      const apart = yield* LeadWork.create(scope, {
        sourceEventId: told,
        records: [
          {
            ...plan,
            title: "Invented Cloud plan, second seat",
            fields: { vendor: "Invented Cloud", receipt: ["Receipt-88.pdf"] },
            besides: ["EXP-5"],
          },
        ],
      });
      assert.deepInclude(apart.records[0], { key: "EXP-6", created: true });
      // The receipt attaches to the invoice without changing its state or day.
      const invoice = (amount: string, file: string, date?: string) => ({
        list: "expenses",
        title: "Invented Cloud invoice",
        amount,
        state: "open" as const,
        due: "2026-11-20",
        ...(date === undefined ? {} : { date }),
        fields: { vendor: "Invented Cloud", receipt: [file] },
      });
      const receipt = (amount: string, file: string) => ({
        list: "expenses",
        title: "Invented Cloud receipt",
        amount,
        date: "2026-11-12",
        fields: { vendor: "Invented Cloud", paidWith: "card", receipt: [file] },
      });
      for (const [n, amount, first] of [
        [7, "₹2,950", "invoice"],
        [8, "₹3,540", "receipt"],
      ] as const) {
        const names = [`Invoice-${n}.pdf`, `Receipt-${n}.pdf`];
        const both = yield* turn(n, "Fwd: Your receipt", names);
        // The invoice first carries its issue day; the one after it, none.
        const issued = first === "invoice" ? "2026-11-10" : undefined;
        const docs = [invoice(amount, names[0]!, issued), receipt(amount, names[1]!)];
        const one = yield* LeadWork.create(scope, {
          sourceEventId: both,
          records: first === "invoice" ? docs : docs.toReversed(),
        });
        assert.strictEqual(one.records[0]!.key, one.records[1]!.key, first);
        const entry = (yield* records.get(orgId, one.records[0]!.key))!;
        assert.strictEqual(entry.state, first === "invoice" ? "open" : "done", first);
        assert.strictEqual(entry.dateAt, endOfDay(issued ?? "2026-11-12", "Asia/Kolkata"));
        if (first === "invoice")
          assert.strictEqual(
            one.records[1]!.bill,
            `${entry.key} keeps the receipt and stays To pay: only an owner or whoever keeps the books marks it paid, by a tap. Say so, or offer mark_bill_paid if they say it was paid or a bank debit paid it.`,
          );
        assert.include(entry.fieldsJson, '"card"');
        assert.sameMembers((yield* files(entry.key))!, names);
      }
    }).pipe(Effect.provide(layer)),
  );
});

describe("goals through the tools", () => {
  it.effect("asks for a fresh target when a goal's measure changes between money and a count", () =>
    Effect.gen(function* () {
      yield* seed;
      const asked = yield* turn(1, "Set a goal of 12 tasks done by December");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          {
            list: "goals",
            title: "Invented: twelve tasks",
            measure: "tasks_done",
            target: "12",
            due: "2026-12-31",
          },
        ],
      });
      const changed = yield* turn(2, "Make that goal about revenue received instead");
      const measureOnly = LeadWork.update(scope, {
        sourceEventId: changed,
        key: "G-1",
        measure: "revenue_received",
      });
      assert.strictEqual(
        (yield* Effect.flip(measureOnly)).message,
        `A revenue received goal's target is an amount: send the target with the measure, such as target "50,000".`,
      );
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(
        yield* sql`SELECT json_extract(fields_json, '$.measure') AS measure,
            json_extract(fields_json, '$.target') AS target
          FROM avalon_records WHERE register_id = 'goals'`,
        [{ measure: "tasks_done", target: "12" }],
      );
      yield* LeadWork.update(scope, {
        sourceEventId: changed,
        key: "G-1",
        measure: "revenue_received",
        target: "50,000",
      });
      assert.deepStrictEqual(
        yield* sql`SELECT json_extract(fields_json, '$.target.minor') AS minor
          FROM avalon_records WHERE register_id = 'goals'`,
        [{ minor: 5_000_000 }],
      );
    }).pipe(Effect.provide(layer)),
  );
});

describe("a list proposed again", () => {
  it.effect("a newer list proposal closes the older card", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const sourceEventId = yield* turn(1, "Track invented dispatches");
      const elsewhere = yield* LeadMoney.define(scope, {
        sourceEventId,
        name: "Dispatches",
        fields: [{ label: "Pier", type: "text" }],
      });
      yield* sql`UPDATE avalon_list_proposals SET chat_id = 'other-chat'
        WHERE org_id = ${orgId} AND proposal_id = ${elsewhere.proposal!}`;
      const first = yield* LeadMoney.define(scope, {
        sourceEventId,
        name: "Dispatches",
        fields: [{ label: "Dock", type: "text" }],
      });
      const newer = yield* LeadMoney.define(scope, {
        sourceEventId,
        name: "Dispatches",
        fields: [{ label: "Bay", type: "text" }],
      });
      assert.notStrictEqual(newer.proposal, first.proposal);
      const oldWidget = cardOf(`${STORED_ID.list}${first.proposal!}`);
      const closed = yield* sql<{ closedAt: string | null; text: string }>`SELECT
        closed_at AS "closedAt", json_extract(state_json, '$.outcome.text') AS text
        FROM avalon_widgets WHERE org_id = ${orgId} AND widget_id = ${oldWidget}`;
      assert.isNotNull(closed[0]!.closedAt);
      assert.strictEqual(closed[0]!.text, "Replaced by a newer card.");
      const [otherChat] = yield* sql<{ closedAt: string | null }>`SELECT closed_at AS "closedAt"
        FROM avalon_widgets WHERE org_id = ${orgId}
          AND widget_id = ${cardOf(`${STORED_ID.list}${elsewhere.proposal!}`)}`;
      assert.isNull(otherChat!.closedAt);
      const [old] = yield* sql<{ definition: string }>`SELECT definition_json AS definition
        FROM avalon_list_proposals WHERE org_id = ${orgId} AND proposal_id = ${first.proposal!}`;
      assert.strictEqual(
        yield* defineProposed({
          orgId,
          agentId: lead,
          proposalId: first.proposal!,
          definition: old!.definition,
          now: NOW,
          by: ownerId,
        }),
        "Replaced by a newer card.",
      );
      const yes = yield* turn(2, "Yes, use the older proposal");
      const stale = yield* LeadMoney.define(scope, {
        sourceEventId: yes,
        proposal: first.proposal!,
      }).pipe(Effect.flip);
      assert.include(stale, { message: "Replaced by a newer card." });
      assert.isUndefined(yield* listDef(orgId, first.list!));
      assert.strictEqual(
        (yield* LeadMoney.define(scope, {
          sourceEventId: yes,
          proposal: newer.proposal!,
        })).status,
        "defined",
      );
    }).pipe(
      Effect.provide(
        Layer.unwrap(
          Effect.map(SqlClient.SqlClient, (sql) =>
            Layer.mock(AvalonChatService)({
              closeReplaced: ({ orgId, widgetId, outcome }) =>
                sql`UPDATE avalon_widgets SET closed_at = ${at},
              state_json = json_set(state_json, '$.outcome', json(${JSON.stringify(outcome)}))
              WHERE org_id = ${orgId} AND widget_id = ${widgetId}`.pipe(
                  Effect.asVoid,
                  Effect.orDie,
                ),
            }),
          ),
        ).pipe(Layer.provideMerge(layer)),
      ),
    ),
  );

  it.effect(
    "after a co-owner's yes is the same proposal and card; after a no it is a new one",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('co-owner', ${orgId}, 'co', 'Co', ${at}, 'co_owner')`;
        yield* scopesNamed(orgId);
        const cards = () =>
          sql`SELECT 1 FROM avalon_widgets WHERE type = 'choice' AND state_json LIKE '%Create the list%'`;
        // Avalon's own quotes list is made at once, with no card to tap.
        const quotes = yield* turn(9, "Track quotes");
        const plain = yield* LeadMoney.define(scope, { sourceEventId: quotes, template: "quotes" });
        assert.strictEqual(plain.status, "defined");
        assert.lengthOf(yield* cards(), 0);
        const asked = yield* turn(1, "Track dates");
        const first = yield* LeadMoney.define(scope, { sourceEventId: asked, template: "dates" });
        // The card is in the turn's own chat, whoever's it is: the reply must not send them elsewhere.
        assert.include(first.next, "posted the card in this chat");
        // A co-owner taps Create it; the tap's turn proposes the same list instead of carrying it out.
        const yes = yield* tap(2, cardOf(`${STORED_ID.list}${first.proposal!}`), "yes", "co-owner");
        const again = yield* LeadMoney.define(scope, { sourceEventId: yes, template: "dates" });
        assert.strictEqual(again.proposal, first.proposal);
        assert.lengthOf(yield* cards(), 1);
        const made = yield* LeadMoney.define(scope, {
          sourceEventId: yes,
          proposal: again.proposal!,
        });
        assert.strictEqual(made.status, "defined");
        // A no stands: asked again later, it is a new question on a new card.
        const later = yield* turn(3, "Track expenses");
        const declined = yield* LeadMoney.define(scope, {
          sourceEventId: later,
          template: "expenses",
        });
        yield* tap(4, cardOf(`${STORED_ID.list}${declined.proposal!}`), "no", "co-owner");
        const asks = yield* turn(5, "Actually, do track expenses");
        const fresh = yield* LeadMoney.define(scope, { sourceEventId: asks, template: "expenses" });
        assert.notStrictEqual(fresh.proposal, declined.proposal);
        assert.lengthOf(yield* cards(), 3);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "list_define validates allowed status moves, shows them plainly to the owner, and enforces them after approval",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const detail = (proposal: string) =>
          sql<{ state: string }>`SELECT state_json AS state FROM avalon_widgets
            WHERE widget_id = ${cardOf(`${STORED_ID.list}${proposal}`)}`.pipe(
            Effect.map(([row]) =>
              (JSON.parse(row!.state) as { detail: string }).detail.split("\n"),
            ),
          );

        const asked = yield* turn(
          1,
          "Track leave requests with an approval flow for the whole team",
        );
        const badCases: ReadonlyArray<
          readonly [string, Omit<typeof LeadMoney.DefineInput.Type, "sourceEventId">, string]
        > = [
          ["empty moves", { name: "Leave", states: ["open", "done"], moves: [] }, "can't be empty"],
          [
            "unknown from status",
            {
              name: "Leave",
              states: ["open", "done"],
              moves: [{ from: "doing", to: "done" }],
            },
            "Move from doing isn't one of this list's statuses",
          ],
          [
            "unknown to status",
            {
              name: "Leave",
              states: ["open", "done"],
              moves: [{ from: "open", to: "waiting" }],
            },
            "Move to waiting isn't one of this list's statuses",
          ],
          [
            "self move",
            {
              name: "Leave",
              states: ["open", "done"],
              moves: [
                { from: "open", to: "open" },
                { from: "open", to: "done" },
              ],
            },
            "to itself",
          ],
          [
            "duplicate move",
            {
              name: "Leave",
              states: ["open", "doing", "done"],
              moves: [
                { from: "open", to: "doing" },
                { from: "open", to: "doing" },
                { from: "doing", to: "done" },
              ],
            },
            "Duplicate status move",
          ],
          [
            "inaccessible status",
            {
              name: "Leave",
              states: ["open", "doing", "waiting", "done"],
              moves: [
                { from: "open", to: "doing" },
                { from: "doing", to: "done" },
              ],
            },
            "can't be reached from Open",
          ],
          [
            "stuck dead-end open status",
            {
              name: "Leave",
              states: ["open", "doing", "waiting", "done"],
              moves: [
                { from: "open", to: "doing" },
                { from: "doing", to: "done" },
                { from: "open", to: "waiting" },
              ],
            },
            "would be stuck",
          ],
          [
            "stuck open cycle with no exit to closed",
            {
              name: "Leave",
              states: ["open", "doing", "waiting", "done"],
              moves: [
                { from: "open", to: "done" },
                { from: "open", to: "doing" },
                { from: "doing", to: "waiting" },
                { from: "waiting", to: "doing" },
              ],
            },
            "would be stuck",
          ],
          [
            "stuck sink when list has no closed statuses",
            {
              name: "Rotations",
              states: ["open", "doing"],
              moves: [{ from: "open", to: "doing" }],
            },
            "would be stuck with no next status",
          ],
          [
            "preset template refuses moves",
            {
              template: "dates",
              moves: [
                { from: "open", to: "doing" },
                { from: "doing", to: "waiting" },
                { from: "waiting", to: "done" },
                { from: "open", to: "dropped" },
              ],
            },
            "status moves are fixed",
          ],
        ];
        for (const [label, input, expected] of badCases) {
          const err = yield* Effect.flip(
            LeadMoney.define(scope, { sourceEventId: asked, ...input }),
          );
          assert.include(err, { reason: "invalid_state" }, label);
          assert.include(err.message, expected, label);
        }

        // Valid custom team list with a reversible review step and terminal close states.
        const leaveMoves = [
          { from: "open", to: "doing" },
          { from: "doing", to: "open" },
          { from: "doing", to: "done" },
          { from: "open", to: "dropped" },
          { from: "doing", to: "dropped" },
        ] as const;
        const proposed = yield* LeadMoney.define(scope, {
          sourceEventId: asked,
          name: "Leave requests",
          noun: "leave request",
          team: true,
          states: ["open", "doing", "done", "dropped"],
          stateNames: {
            open: "Requested",
            doing: "In review",
            done: "Approved",
            dropped: "Cancelled",
          },
          fields: [{ label: "Days", type: "number" }],
          moves: leaveMoves,
        });
        assert.strictEqual(proposed.status, "proposed");
        assert.deepStrictEqual(proposed.moves, [
          "open -> doing",
          "doing -> open",
          "doing -> done",
          "open -> dropped",
          "doing -> dropped",
        ]);
        assert.isUndefined(yield* listDef(orgId, "leave_requests"));

        // The owner's confirmation card explains the constraint in plain labels, without code ids.
        const cardLines = yield* detail(proposed.proposal!);
        assert.includeMembers(cardLines, [
          "The whole team will see and add entries.",
          "Only these status moves are allowed (starts as Requested):",
          "Requested → In review, Cancelled",
          "In review → Requested, Approved, Cancelled",
        ]);

        // Unapproved carry-out is refused.
        const premature = yield* Effect.flip(
          LeadMoney.define(scope, { sourceEventId: asked, proposal: proposed.proposal! }),
        );
        assert.include(premature, { reason: "not_allowed" });

        // Owner says yes -> list is created with moves stored.
        const yes = yield* turn(2, "Yes, create it");
        const defined = yield* LeadMoney.define(scope, {
          sourceEventId: yes,
          proposal: proposed.proposal!,
        });
        assert.strictEqual(defined.status, "defined");
        assert.deepStrictEqual(defined.moves, proposed.moves);
        const stored = yield* listDef(orgId, "leave_requests");
        assert.strictEqual(stored?.team, true);
        assert.deepStrictEqual(stored?.moves, leaveMoves);

        // Extending an existing list refuses moves, and extending fields preserves stored moves.
        const extTurn = yield* turn(3, "Add a Reason field to Leave requests");
        const badExt = yield* Effect.flip(
          LeadMoney.define(scope, {
            sourceEventId: extTurn,
            list: "leave_requests",
            moves: [{ from: "open", to: "done" }],
          }),
        );
        assert.include(badExt, { reason: "invalid_state" });
        assert.include(badExt.message, "extending an existing list");

        const extProposed = yield* LeadMoney.define(scope, {
          sourceEventId: extTurn,
          list: "leave_requests",
          fields: [{ label: "Reason", type: "text" }],
        });
        const extYes = yield* turn(4, "Yes");
        yield* LeadMoney.define(scope, { sourceEventId: extYes, proposal: extProposed.proposal! });
        assert.deepStrictEqual((yield* listDef(orgId, "leave_requests"))?.moves, leaveMoves);

        // Enforced across both agent tools (LeadWork) and owner RPCs (OwnerWork).
        const workTurn = yield* turn(5, "Log a leave request");
        const badCreate = yield* Effect.flip(
          LeadWork.create(scope, {
            sourceEventId: workTurn,
            records: [{ list: "leave_requests", title: "Skip flow", state: "done" }],
          }),
        );
        assert.include(badCreate, { reason: "invalid_state" });
        assert.include(badCreate.message, "Requested (open)");

        const created = yield* LeadWork.create(scope, {
          sourceEventId: workTurn,
          records: [{ list: "leave_requests", title: "Annual break" }],
        });
        const key = created.records[0]!.key;
        const badJump = yield* Effect.flip(
          LeadWork.update(scope, { sourceEventId: workTurn, key, state: "done" }),
        );
        assert.include(badJump, { reason: "invalid_state" });
        assert.include(badJump.message, "In review (doing)");

        yield* LeadWork.update(scope, { sourceEventId: workTurn, key, state: "doing" });
        const sentBack = yield* LeadWork.update(scope, {
          sourceEventId: workTurn,
          key,
          state: "open",
        });
        assert.strictEqual(sentBack.state, "open");

        const inReview = yield* OwnerWork.update(people, {
          orgId,
          key: AvalonRecordKey.make(key),
          rev: sentBack.rev,
          state: "doing",
        });
        const approved = yield* OwnerWork.update(people, {
          orgId,
          key: AvalonRecordKey.make(key),
          rev: inReview.rev,
          state: "done",
        });
        assert.strictEqual(approved.state, "done");
        const badReopen = yield* Effect.flip(
          OwnerWork.update(people, {
            orgId,
            key: AvalonRecordKey.make(key),
            rev: approved.rev,
            state: "open",
          }),
        );
        assert.strictEqual(badReopen.reason, "invalid_state");
        assert.include(badReopen.message, "no next status");

        // Card-tap approval (defineProposed) also persists moves on a non-closed cyclic list.
        const rotTurn = yield* turn(6, "Track on-call rotations");
        const rotProposed = yield* LeadMoney.define(scope, {
          sourceEventId: rotTurn,
          name: "Rotations",
          team: true,
          states: ["open", "doing", "waiting"],
          moves: [
            { from: "open", to: "doing" },
            { from: "doing", to: "waiting" },
            { from: "waiting", to: "open" },
          ],
        });
        const [proposalRow] = yield* sql<{ json: string }>`SELECT definition_json AS json
          FROM avalon_list_proposals WHERE org_id = ${orgId} AND proposal_id = ${rotProposed.proposal!}`;
        const tapWhy = yield* defineProposed({
          orgId,
          agentId: lead,
          proposalId: rotProposed.proposal!,
          definition: proposalRow!.json,
          now: NOW,
          by: ownerId,
        });
        assert.isUndefined(tapWhy);
        assert.lengthOf((yield* listDef(orgId, "rotations"))?.moves ?? [], 3);
      }).pipe(Effect.provide(layer)),
  );
});

describe("who asked", () => {
  it.effect("is the tapper by the tap's own stored row, never the message a tap event names", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('mate', ${orgId}, 'mate', 'Mate', ${at})`;
      yield* scopesNamed(orgId);
      const asked = yield* turn(1, "Track dates");
      const proposed = yield* LeadMoney.define(scope, {
        sourceEventId: asked,
        template: "dates",
      });
      const askedBy = (n: number) =>
        LeadWork.askedBy({ orgId, agentId: lead, wakeupId: `wake-${n}` } as LeadWork.Lead);
      // A tap event naming the owner's own message, not a tap row, is nobody's tap.
      for (const personId of ["mate", ownerId]) {
        yield* turn(2, "Here is a message");
        yield* sql`UPDATE avalon_events SET tag = 'widget.action', json = json_set(json,
            '$._tag', 'widget.action', '$.actionId', 'choose',
            '$.provenance.personId', ${personId}) WHERE event_id = 'event-2'`;
        assert.isNull(yield* askedBy(2));
        yield* sql`DELETE FROM avalon_events WHERE event_id = 'event-2'`;
        yield* sql`DELETE FROM avalon_wakeups WHERE wakeup_id = 'wake-2'`;
        yield* sql`DELETE FROM avalon_messages WHERE message_id = 'msg-2'`;
      }
      yield* tap(3, cardOf(`${STORED_ID.list}${proposed.proposal!}`), "yes");
      assert.strictEqual(yield* askedBy(3), ownerId);
      yield* tap(4, cardOf(`${STORED_ID.list}${proposed.proposal!}`), "yes", "mate");
      assert.isNull(yield* askedBy(4));
    }).pipe(Effect.provide(layer)),
  );
});

describe("repeating entries", () => {
  it.effect("advances timed tasks by local calendar dates without moving their wall time", () =>
    Effect.gen(function* () {
      yield* seed;
      const records = yield* AvalonRecords.AvalonRecords;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_trigger_settings SET time_zone = 'America/New_York' WHERE org_id = ${orgId}`;
      const cases = [
        [{ every: "days", days: 1 }, "2026-01-15T14:00:10.125Z", ["2026-01-16T14:00:10.125Z"]],
        [{ every: "days", days: 7 }, "2026-03-04T14:00Z", ["2026-03-11T13:00Z"]],
        [{ every: "month" }, "2026-01-15T14:00Z", ["2026-02-15T14:00Z"]],
        [{ every: "month" }, "2028-01-31T14:00Z", ["2028-02-29T14:00Z", "2028-03-31T13:00Z"]],
        [{ every: "quarter" }, "2026-01-15T14:00Z", ["2026-04-15T13:00Z"]],
        [{ every: "year" }, "2024-02-29T14:00Z", ["2025-02-28T14:00Z"]],
        // 02:30 doesn't exist on March 8. Only that occurrence moves to 03:30.
        [
          { every: "days", days: 1 },
          "2026-03-07T07:30Z",
          ["2026-03-08T07:30Z", "2026-03-09T06:30Z"],
        ],
        // At the autumn overlap, keep the first 01:30 and advance to the next local day.
        [
          { every: "days", days: 1 },
          "2026-10-31T05:30Z",
          ["2026-11-01T05:30Z", "2026-11-02T06:30Z"],
        ],
      ] as const;
      for (const [index, [repeat, first, expected]] of cases.entries()) {
        const title = `Invented recurring check ${index}`;
        let { row } = yield* records.create(orgId, system, {
          title,
          owner: { _tag: "person", personId: ownerId },
          originKey: title,
          dueAt: Date.parse(first),
          dueAllDay: false,
          repeat,
        });
        for (const instant of expected) {
          yield* records.update(orgId, system, row.key, { state: "done" });
          const successors = (yield* records.query(orgId, { text: title })).rows.filter(
            (one) => one.state === "open",
          );
          assert.lengthOf(successors, 1);
          row = successors[0]!;
          assert.strictEqual(row.dueAt, Date.parse(instant), first);
        }
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps only the untouched clock when a date is edited during a spring gap", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_trigger_settings SET time_zone = 'America/New_York' WHERE org_id = ${orgId}`;
      const records = yield* AvalonRecords.AvalonRecords;
      const repeat = { every: "days", days: 1 } as const;
      const title = "Invented repeating meeting";
      const { row } = yield* records.create(orgId, system, {
        title,
        owner: { _tag: "person", personId: ownerId },
        originKey: "repeating-meeting",
        dueAt: Date.parse("2026-03-07T07:30Z"),
        dateAt: Date.parse("2026-03-07T07:15Z"),
        repeat,
      });
      const next = (key: string) =>
        Effect.gen(function* () {
          yield* records.update(orgId, system, key, { state: "done" });
          const open = (yield* records.query(orgId, { text: title })).rows.filter(
            (one) => one.state === "open",
          );
          assert.lengthOf(open, 1);
          return open[0]!;
        });
      const sunday = yield* next(row.key);
      yield* records.update(orgId, system, sunday.key, {
        dueAt: Date.parse("2026-03-08T12:00Z"),
        repeat,
      });
      const monday = yield* next(sunday.key);
      assert.strictEqual(monday.dueAt, Date.parse("2026-03-09T12:00Z"));
      assert.strictEqual(monday.dateAt, Date.parse("2026-03-09T06:15Z"));
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "forecasts timed charges across a spring gap once each, returning to the original hour",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "expenses" });
        const records = yield* AvalonRecords.AvalonRecords;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_trigger_settings SET time_zone = 'America/New_York' WHERE org_id = ${orgId}`;
        yield* records.create(orgId, system, {
          list: "expenses",
          title: "Invented daily hosting",
          originKey: "timed-charge",
          owner: { _tag: "person", personId: ownerId },
          amount: { minor: 1000, currency: "INR" },
          dateAt: Date.parse("2024-01-01T07:30Z"),
          dateAllDay: false,
          repeat: { every: "days", days: 1 },
        });
        const view = yield* outlook(orgId, Date.parse("2026-03-07T05:00Z"), 2);
        assert.deepStrictEqual(
          view.dueOut.map((one) => one.at),
          [
            Date.parse("2026-03-07T07:30Z"),
            Date.parse("2026-03-08T07:30Z"),
            Date.parse("2026-03-09T06:30Z"),
          ],
        );
        assert.deepStrictEqual(view.incomplete, []);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("spawn exactly one successor however often the close is retried", () =>
    Effect.gen(function* () {
      yield* seed;
      const records = yield* AvalonRecords.AvalonRecords;
      const owner = { _tag: "person" as const, personId: ownerId };
      const { row } = yield* records.create(orgId, system, {
        title: "Invented GST return",
        owner,
        // The last day of January, all day, in India: the next one is the last of February.
        dueAt: Date.parse("2027-01-31T18:29:59.999Z"),
        dueAllDay: true,
        repeat: { every: "month" },
        originKey: "gst",
      });
      for (let attempt = 0; attempt < 3; attempt++)
        yield* records.update(orgId, system, row.key, { state: "done" });
      // Reopened and closed again, it already has its successor.
      yield* records.update(orgId, system, row.key, { state: "open" });
      yield* records.update(orgId, system, row.key, { state: "done" });
      const all = yield* records.query(orgId, { text: "Invented GST return" });
      assert.lengthOf(all.rows, 2);
      const next = all.rows.find((one) => one.recordId !== row.recordId)!;
      assert.strictEqual(next.state, "open");
      assert.strictEqual(next.dueAt, Date.parse("2027-02-28T18:29:59.999Z"));
      assert.deepStrictEqual(next.repeatJson === null ? null : JSON.parse(next.repeatJson).rule, {
        every: "month",
      });
      // An issued invoice closes; its next one is a draft without the number, to be issued.
      yield* defined(1, { template: "invoices" });
      const { row: invoice } = yield* records.create(orgId, system, {
        list: "invoices",
        title: "Invented hosting",
        owner,
        amount: { minor: 236_000, currency: "INR" },
        dueAt: Date.parse("2027-01-31T18:29:59.999Z"),
        dueAllDay: true,
        repeat: { every: "month" },
        originKey: "hosting",
      });
      const issued = yield* OwnerMoney.issue(people, {
        orgId,
        key: AvalonRecordKey.make(invoice.key),
      });
      yield* records.update(orgId, system, invoice.key, { state: "done" });
      const sql = yield* SqlClient.SqlClient;
      const hosting = yield* sql<{ state: string; number: string | null }>`SELECT state,
          json_extract(fields_json, '$.number') AS number FROM avalon_records
        WHERE register_id = 'invoices' AND title = 'Invented hosting' ORDER BY key`;
      assert.deepStrictEqual(
        hosting.map((one) => [one.state, one.number]),
        [
          ["done", issued.number],
          ["open", null],
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("start an entry's next one with no number and nothing paid back yet", () =>
    Effect.gen(function* () {
      yield* seed;
      const records = yield* AvalonRecords.AvalonRecords;
      const owner = { _tag: "person" as const, personId: ownerId };
      const writer = { actor: owner, via: "owner" } as const;
      yield* defined(1, { template: "invoices" });
      // Issued elsewhere, so typed with its own number, and billed every month.
      const { row } = yield* records.create(orgId, writer, {
        list: "invoices",
        title: "Invented retainer",
        owner,
        originKey: "retainer",
        fields: { number: "OLD/2026/041" },
        amount: { minor: 4_720_000, currency: "INR" },
        dueAt: Date.parse("2027-01-31T18:29:59.999Z"),
        dueAllDay: true,
        repeat: { every: "month" },
      });
      yield* records.update(orgId, writer, row.key, { state: "done" });
      const sql = yield* SqlClient.SqlClient;
      const all = yield* sql<{ key: string; state: string; fields: string }>`SELECT key, state,
          fields_json AS fields FROM avalon_records
        WHERE org_id = ${orgId} AND title = 'Invented retainer' ORDER BY created_at, key`;
      assert.deepStrictEqual(
        all.map((one) => [one.state, JSON.parse(one.fields).number ?? null]),
        [
          ["done", "OLD/2026/041"],
          ["open", null],
        ],
      );
      yield* defined(3, { template: "expenses" });
      const { row: rent } = yield* records.create(orgId, writer, {
        list: "expenses",
        title: "Invented desk",
        owner,
        originKey: "desk",
        fields: { fundedBy: `person:${ownerId}`, reimbursement: "repaid", repaidOn: "2026-10-01" },
        amount: { minor: 90_000, currency: "INR" },
        dueAt: Date.parse("2027-01-31T18:29:59.999Z"),
        dueAllDay: true,
        repeat: { every: "month" },
      });
      yield* records.update(orgId, writer, rent.key, { state: "done" });
      const [next] = yield* sql<{ fields: string }>`SELECT fields_json AS fields FROM avalon_records
        WHERE org_id = ${orgId} AND title = 'Invented desk' AND state <> 'done'`;
      assert.deepInclude(JSON.parse(next!.fields), { reimbursement: "owed" });
      assert.notProperty(JSON.parse(next!.fields), "repaidOn");
    }).pipe(Effect.provide(layer)),
  );
});

describe("invoices", () => {
  it("count as owed on the invoice page exactly where the card and Money home count them", () => {
    for (const list of ["invoices", "expenses"])
      for (const state of AvalonRecordState.literals)
        assert.strictEqual(
          avalonRecordOwes({ list: AvalonListId.make(list), state }),
          owesIn({ id: list }, state),
          `${list} ${state}`,
        );
  });

  it.effect("reach an agent's dates once each, issue and due day on one row", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const asked = yield* turn(3, "Invoice Invented Acme");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          { list: "clients", title: "Invented Acme" },
          { title: "Invented review", due: "2026-11-21" },
        ],
      });
      // Issued from the 13th, each due a week later, so later invoices issue after earlier fall due.
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: Array.from({ length: 10 }, (_, at) => ({
          list: "invoices",
          title: `Invented retainer ${at + 1}`,
          client: "Invented Acme",
          amount: "10,000",
          date: `2026-11-${13 + at}`,
          due: `2026-11-${20 + at}`,
        })),
      });
      yield* issueAll(...Array.from({ length: 10 }, (_, at) => `INV-${at + 1}`));
      const told = yield* LeadMoney.datesQuery(scope, { from: "2026-11-13", to: "2026-12-11" });
      const invoices = told.dates.filter((one) => one.key.startsWith("INV-"));
      assert.deepStrictEqual([told.total, told.dates.length, invoices.length], [11, 11, 10]);
      assert.deepStrictEqual(
        invoices.map(({ key, issued, due, what, on }) => ({ key, issued, due, what, on })),
        Array.from({ length: 10 }, (_, at) => ({
          key: `INV-${at + 1}`,
          issued: `2026-11-${13 + at}`,
          due: `2026-11-${20 + at}`,
          what: undefined,
          on: undefined,
        })),
      );
      // Anything else is as it was: what the day is, and the day.
      assert.deepStrictEqual(
        told.dates.filter((one) => !one.key.startsWith("INV-")).map(({ what, on }) => [what, on]),
        [["Due", "2026-11-21"]],
      );

      const section = moneySection(yield* OwnerMoney.money(people, { orgId }), "Asia/Kolkata");
      // By their due day, one entry each; Money's dates are money's only, so the review is not here.
      assert.deepStrictEqual(
        section?.next30Days.map((one) => [one.key, one.issued, one.due]),
        Array.from({ length: 10 }, (_, at) => [
          `INV-${at + 1}`,
          `2026-11-${13 + at}`,
          `2026-11-${20 + at}`,
        ]),
      );
      assert.strictEqual(section?.moreDates, undefined);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "an agent's suggestion is owed nowhere, takes no payment or number, and counts once a person with the right keeps it",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('co-owner', ${orgId}, 'co', 'Co', ${at}, 'co_owner'),
            ('mate', ${orgId}, 'mate', 'Mate', ${at}, 'member')`;
        yield* scopesNamed(orgId);
        const inr = (minor: number) => [{ minor, currency: "INR" }];
        const as = (personId: string) => [
          { _tag: "person" as const, orgId, personId: AvalonPersonId.make(personId) },
        ];
        yield* defined(1, { template: "invoices" });
        const asked = yield* turn(3, "Invoice Invented Orbit");
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [{ list: "clients", title: "Invented Orbit" }],
        });
        const invoice = (title: string, date: string, suggested?: true) => ({
          list: "invoices",
          title,
          client: "Invented Orbit",
          amount: "47,200",
          date,
          due: "2026-11-01",
          ...(suggested === undefined ? {} : { suggested }),
        });
        // Asked for "issued" by its date or its state, the agent's kept invoice is a draft.
        const made = yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            { ...invoice("Invented retainer", "2026-10-01"), state: "waiting" },
            invoice("Invented renewal", "2026-10-02", true),
            invoice("Invented second renewal", "2026-10-03", true),
            invoice("Invented third renewal", "2026-10-04", true),
          ],
        });
        assert.include(made.records[0], {
          key: "INV-1",
          state: "open",
          stateLabel:
            "Draft: waits for the owner or a co-owner to issue it in Money → Invoices → Drafts",
        });
        const owed = Effect.gen(function* () {
          const summary = yield* OwnerMoney.money(people, { orgId });
          const page = yield* OwnerWork.list(people, { orgId, list: "invoices", totalsBy: "none" });
          const client = yield* LeadWork.get(scope, { key: "C-1" });
          const outlookView = outlookAnswer(yield* outlook(orgId, NOW));
          const pulse = yield* AvalonPulse.read({ orgId, at: NOW, viewer: { _tag: "owner" } });
          return {
            owed: summary.owed.total,
            overdue: summary.owed.overdue,
            byClient: summary.owed.byClient.map((one) => one.owed),
            listOwed: page.totals?.owed,
            clientUnpaid: client.owed?.money?.unpaid,
            overdueIn: outlookView.overdueNotCounted.map((one) => one.key),
            pulse: pulse.facts
              .filter((fact) => fact.sense === "invoice_overdue")
              .map((fact) => fact.subject.key),
            suggested: (summary.suggested ?? []).map((one) => one.record.key),
            late: page.records
              .filter((one) => one.late)
              .map((one) => one.key)
              .toSorted(),
          };
        });
        const nothingOwed = {
          owed: [],
          overdue: [],
          byClient: [],
          listOwed: [],
          clientUnpaid: [],
          overdueIn: [],
          pulse: [],
          suggested: ["INV-2", "INV-3", "INV-4"],
          // An invoice is late as Overdue counts it: a draft or a suggestion is owed by nobody.
          late: [],
        };
        assert.deepStrictEqual(yield* owed, nothingOwed);
        // Nor does asking for it Issued or Paid by its state: the draft stays as it was.
        for (const state of ["waiting", "done"] as const)
          assert.include(
            yield* LeadWork.update(scope, { sourceEventId: asked, key: "INV-1", state }),
            {
              state: "open",
              stateLabel:
                "Draft: waits for the owner or a co-owner to issue it in Money → Invoices → Drafts",
            },
          );
        assert.deepStrictEqual(yield* owed, nothingOwed);
        // Issued by the owner, it has its number and counts.
        yield* OwnerMoney.issue(people, { orgId, key: AvalonRecordKey.make("INV-1") });
        assert.deepStrictEqual(yield* owed, {
          owed: inr(4_720_000),
          overdue: inr(4_720_000),
          byClient: [inr(4_720_000)],
          listOwed: inr(4_720_000),
          clientUnpaid: ["₹47,200.00"],
          overdueIn: ["INV-1"],
          pulse: ["INV-1"],
          suggested: ["INV-2", "INV-3", "INV-4"],
          late: ["INV-1"],
        });
        // With Invoices and quotes off, the outlook counts no invoice, overdue or coming in.
        const invoicesOn = (on: boolean) =>
          AvalonShell.AvalonShell.use((shell) =>
            shell
              .get(orgId)
              .pipe(
                Effect.flatMap(({ rev }) =>
                  shell.set(orgId, ownerId, rev, [{ id: "invoices", on }]),
                ),
              ),
          ).pipe(Effect.provide(AvalonShell.layer));
        yield* invoicesOn(false);
        assert.deepStrictEqual(outlookAnswer(yield* outlook(orgId, NOW)).overdueNotCounted, []);
        yield* invoicesOn(true);
        assert.lengthOf(outlookAnswer(yield* outlook(orgId, NOW)).overdueNotCounted, 1);
        // The agent reads it as a suggestion, and it waits on a person with the right.
        assert.include(yield* LeadWork.get(scope, { key: "INV-2" }), {
          suggested: true,
          stateLabel:
            "Suggested invoice, not kept: nobody has kept it yet, so it can't be issued, sent, paid or receipted. The owner or a co-owner keeps it with Keep on its page; call it a suggestion until then.",
        });
        const section = moneySection(yield* OwnerMoney.money(people, { orgId }), "Asia/Kolkata");
        assert.deepStrictEqual(
          [section?.owedToUs, section?.suggestedNotKept?.entries.map((one) => one.key)],
          ["₹47,200.00", ["INV-2", "INV-3", "INV-4"]],
        );
        const waits =
          "INV-2 is still a suggestion: the owner or a co-owner hasn't kept it. They keep it with Keep on its page, or by asking you to keep it themselves. Nothing changed.";
        const paid = yield* LeadMoney.payment(scope, {
          sourceEventId: asked,
          key: "INV-2",
          amount: "47,200",
          paidOn: "2026-11-05",
        }).pipe(Effect.flip);
        assert.strictEqual(paid.message, waits);
        const numbered = yield* OwnerMoney.issue(people, {
          orgId,
          key: AvalonRecordKey.make("INV-2"),
        }).pipe(Effect.flip);
        assert.strictEqual(numbered.message, waits);
        // On a turn nobody asked for, an agent's keep is not one.
        yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
        yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
            started_at, status, event_ids, audience)
          VALUES ('wake-routine', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running',
            '["event-routine"]', 'owner_only')`;
        yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
            received_at, queued_at, state, wakeup_id)
          VALUES ('event-routine', ${orgId}, ${lead}, 'schedule.fired', 'P0',
            ${JSON.stringify({ _tag: "schedule.fired" })}, 0, 0, 'claimed', 'wake-routine')`;
        yield* LeadWork.update(scope, {
          sourceEventId: "event-routine",
          key: "INV-2",
          confirmed: true,
        });
        yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE wakeup_id = 'wake-routine'`;
        yield* sql`UPDATE avalon_wakeups SET status = 'running' WHERE wakeup_id = 'wake-3'`;
        const rev = (key: string) =>
          OwnerWork.list(people, { orgId, list: "invoices" }).pipe(
            Effect.map((page) => page.records.find((one) => one.key === key)!.rev),
          );
        for (const tried of [
          OwnerWork.confirm(as("mate"), { orgId, key: "INV-2", rev: yield* rev("INV-2") }),
          OwnerWork.decline(as("mate"), { orgId, key: "INV-2", rev: yield* rev("INV-2") }),
        ]) {
          const refused = yield* Effect.flip(tried);
          assert.deepStrictEqual(
            [refused.reason, refused.message],
            ["not_allowed", "Only an owner can do that in Work."],
          );
        }
        assert.deepStrictEqual((yield* owed).suggested, ["INV-2", "INV-3", "INV-4"]);

        // A co-owner's keep and the owner's each count from then; a decline drops it.
        yield* OwnerWork.confirm(as("co-owner"), { orgId, key: "INV-2", rev: yield* rev("INV-2") });
        yield* OwnerWork.confirm(people, { orgId, key: "INV-3", rev: yield* rev("INV-3") });
        yield* OwnerWork.decline(people, { orgId, key: "INV-4", rev: yield* rev("INV-4") });
        // It started as a draft, so kept it is a draft: owed once it is issued.
        assert.deepStrictEqual((yield* owed).owed, inr(4_720_000));
        const balanceOf = (key: string) =>
          LeadWork.get(scope, { key }).pipe(Effect.map((one) => [one.amount, one.balance]));
        assert.deepStrictEqual(yield* balanceOf("INV-2"), ["₹47,200.00", undefined]);
        for (const key of ["INV-2", "INV-3"])
          yield* OwnerMoney.issue(people, { orgId, key: AvalonRecordKey.make(key) });
        assert.deepStrictEqual(yield* balanceOf("INV-2"), ["₹47,200.00", "₹47,200.00"]);
        assert.deepStrictEqual(yield* owed, {
          owed: inr(14_160_000),
          overdue: inr(14_160_000),
          byClient: [inr(14_160_000)],
          listOwed: inr(14_160_000),
          clientUnpaid: ["₹1,41,600.00"],
          overdueIn: ["INV-1", "INV-2", "INV-3"],
          pulse: ["INV-1", "INV-2", "INV-3"],
          suggested: [],
          late: ["INV-1", "INV-2", "INV-3"],
        });
        const records = yield* AvalonRecords.AvalonRecords;
        assert.strictEqual((yield* records.get(orgId, "INV-4"))!.state, "dropped");
        // An issued invoice is opened by the number on its page too, and named by it.
        const number = String(JSON.parse((yield* records.get(orgId, "INV-2"))!.fieldsJson).number);
        assert.strictEqual((yield* LeadWork.get(scope, { key: number })).key, "INV-2");
        const lines = (yield* LeadWork.get(scope, { key: "C-1" })).owed?.money?.invoices ?? [];
        assert.isTrue(lines.some((line) => line.startsWith(`${number} (INV-2): `)));
        yield* agentPaid(scope, orgId, ownerId, {
          sourceEventId: asked,
          key: "INV-2",
          amount: "47,200",
          paidOn: "2026-11-05",
        });
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    "agent wrote it",
    "agent edited it",
    "not from the bank",
    "sender approval removed",
    "another client",
    "already used",
    "another currency",
    "too small",
    "approved alert",
    "confirmed statement",
  ] as const)("payment claim checks bank evidence: %s", (evidence) =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const asked = yield* turn(3, "Invoice Juniper Cold Chain");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [{ list: "clients", title: "Juniper Cold Chain" }],
      });
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          {
            list: "invoices",
            title: "November retainer",
            client: "Juniper Cold Chain",
            amount: "100,000",
            date: "2026-10-01",
          },
        ],
      });
      yield* LeadDocuments.issue(scope, {
        sourceEventId: asked,
        entry: AvalonRecordKey.make("INV-1"),
      });
      const paid = yield* turn(4, "Juniper Cold Chain says it paid");
      const records = yield* AvalonRecords.AvalonRecords;
      const sql = yield* SqlClient.SqlClient;
      const bankList = yield* ensureBankList(orgId, NOW);
      const agent = { actor: { _tag: "agent" as const, agentId: lead }, via: "lead" as const };
      const approved = evidence === "approved alert";
      const statement = evidence === "confirmed statement";
      const alert = approved || evidence === "sender approval removed";
      const address = "alerts@bank.example";
      const { row } = yield* records.create(orgId, evidence === "agent wrote it" ? agent : system, {
        list: bankList.id,
        originKey:
          evidence === "not from the bank" || evidence === "agent wrote it"
            ? "mail:fixture"
            : alert
              ? "alert:fixture"
              : "bank:fixture",
        title:
          evidence === "another client"
            ? "NEFT CR-TIDEWATER FREIGHT"
            : "NEFT CR-JUNIPER COLD CHAIN",
        owner: { _tag: "person", personId: ownerId },
        state: evidence === "already used" ? "done" : "open",
        amount: {
          minor: evidence === "too small" ? 3_999_999 : 4_000_000,
          currency: evidence === "another currency" ? "USD" : "INR",
        },
        dateAt: Date.parse("2026-11-05T06:00:00Z"),
        fields: { direction: "credit" },
      });
      if (evidence === "agent edited it")
        yield* sql`UPDATE avalon_record_changes SET actor_kind = 'agent', kind = 'updated'
            WHERE org_id = ${orgId} AND record_id = ${row.recordId}`;
      if (alert) {
        yield* sql`INSERT INTO avalon_bank_senders (org_id, address, bank_key, bank_name, state, created_at)
            VALUES (${orgId}, ${address}, 'invented', 'Invented Bank', ${approved ? "approved" : "removed"}, ${NOW})`;
        yield* sql`INSERT INTO avalon_bank_alerts (org_id, alert_id, connection_id, thread_id, outcome,
            record_id, seen_at, sender_address)
            VALUES (${orgId}, 'alert', 'mailbox', 'thread', 'recorded', ${row.recordId}, ${NOW}, ${address})`;
      }
      const claim = (amount: string) =>
        LeadMoney.payment(scope, {
          sourceEventId: paid,
          key: "INV-1",
          amount,
          paidOn: "2026-11-05",
        }).pipe(
          Effect.map((one) =>
            "status" in one && one.status === "proposed" ? one : assert.fail("expected a card"),
          ),
        );
      const warning =
        "No bank statement or alert shows this money yet. This rests on what Avalon Flow was told.";
      const sentence =
        "The card tells the owner that no bank statement or alert shows this money yet.";
      const exact = yield* claim("40,000");
      if (approved || statement) {
        assert.notInclude(exact.shown, warning);
        assert.notInclude(exact.next, sentence);
        const more = yield* claim("40,001");
        assert.include(more.shown, warning);
        assert.include(more.next, sentence);
        // Part of a bigger credit isn't shown by it either: that credit is other money.
        const less = yield* claim("39,999");
        assert.include(less.shown, warning);
        yield* records.update(orgId, system, row.key, { state: "done" });
        assert.deepStrictEqual(yield* claim("40,000"), exact);
      } else {
        assert.include(exact.shown, warning);
        assert.include(exact.next, sentence);
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "put money a mail told of to the owner on a card that says so, recorded once on Confirm",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "invoices" });
        const asked = yield* turn(3, "Invoice Invented Acme");
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [{ list: "clients", title: "Invented Acme" }],
        });
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            {
              list: "invoices",
              title: "Invented October retainer",
              client: "Invented Acme",
              amount: "45,000",
              date: "2026-10-01",
              due: "2026-11-01",
            },
          ],
        });
        yield* LeadDocuments.issue(scope, {
          sourceEventId: asked,
          entry: AvalonRecordKey.make("INV-1"),
        });
        // The turn read a bank's mail it couldn't confirm: the agent still puts up the one card,
        // with what was received and the tax held back, and the card says what it rests on.
        const paid = yield* turn(4, "Anything in the mail?");
        yield* markOutside({ orgId, wakeupId: "wake-4" }, "mail:invented");
        const said = {
          sourceEventId: paid,
          key: "INV-1",
          amount: "40,500",
          withheld: "4,500",
          paidOn: "2026-11-05",
        };
        const proposed = yield* LeadMoney.payment(scope, said);
        if (!("status" in proposed) || proposed.status !== "proposed")
          return assert.fail("expected a card");
        assert.includeMembers(proposed.shown, [
          "Received: ₹40,500.00",
          "Tax the client withheld: ₹4,500.00",
          "It settles the invoice in full",
          "No bank statement or alert shows this money yet. This rests on a mail or other outside text Avalon Flow couldn't confirm came from your bank.",
        ]);
        const sql = yield* SqlClient.SqlClient;
        const payments = sql`SELECT COUNT(*) AS n FROM avalon_record_payments WHERE org_id = ${orgId}`;
        assert.deepStrictEqual(yield* payments, [{ n: 0 }]);
        yield* agentPaymentTap(orgId, ownerId, proposed.proposal);
        // One row for the cash, one for the tax held back.
        assert.deepStrictEqual(yield* payments, [{ n: 2 }]);
        // The same call again finds the payment recorded: no second card, nothing more recorded.
        assert.deepInclude(yield* LeadMoney.payment(scope, said), { status: "already_recorded" });
        assert.deepStrictEqual(yield* payments, [{ n: 2 }]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "after outside text, a draft is the owner's to issue and cards stop at one per invoice and five a turn",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "invoices" });
        const asked = yield* turn(3, "Invoice Invented Acme");
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [{ list: "clients", title: "Invented Acme" }],
        });
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: ["1", "2", "3", "4", "5", "6", "7"].map((one) => ({
            list: "invoices",
            title: `Invented retainer ${one}`,
            client: "Invented Acme",
            amount: "1 lakh",
            date: `2026-10-0${one}`,
          })),
        });
        for (const one of ["1", "2", "3", "4", "5", "6"])
          yield* LeadDocuments.issue(scope, {
            sourceEventId: asked,
            entry: AvalonRecordKey.make(`INV-${one}`),
          });
        const read = yield* turn(4, "Anything in the mail?");
        yield* markOutside({ orgId, wakeupId: "wake-4" }, "mail:invented");
        const pay = (key: string, amount: string, sourceEventId = read) =>
          LeadMoney.payment(scope, { sourceEventId, key, amount, paidOn: "2026-11-05" });
        const refused = (key: string, amount: string) =>
          Effect.map(Effect.flip(pay(key, amount)), (error) => error.message);
        assert.strictEqual(
          yield* refused("INV-7", "100"),
          "INV-7 is still a draft, so nothing is owed on it yet. The owner must issue it before a payment on it can be recorded; tell them so. Nothing was recorded.",
        );
        const first = yield* pay("INV-1", "100");
        assert.deepInclude(first, { status: "proposed" });
        assert.deepStrictEqual(yield* pay("INV-1", "100"), first);
        assert.strictEqual(
          yield* refused("INV-1", "200"),
          "A payment card for INV-1 is already up in this turn. List any other payment on it in words for the owner to check. Nothing was recorded.",
        );
        for (const key of ["INV-2", "INV-3", "INV-4", "INV-5"])
          assert.deepInclude(yield* pay(key, "100"), { status: "proposed" });
        assert.strictEqual(
          yield* refused("INV-6", "100"),
          "5 payment cards are already up in this turn; list the rest in words for the owner to check. Nothing was recorded.",
        );
        // A turn that read nothing from outside asks as before.
        const owner = yield* turn(5, "Acme paid 200 and 300 on INV-1");
        assert.deepInclude(yield* pay("INV-1", "200", owner), { status: "proposed" });
        assert.deepInclude(yield* pay("INV-1", "300", owner), { status: "proposed" });
      }).pipe(Effect.provide(layer)),
  );

  it.effect("take part payments exactly once each, refuse overpaying, and reopen on a void", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const asked = yield* turn(3, "Invoice Invented Acme");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [{ list: "clients", title: "Invented Acme" }],
      });
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          {
            list: "invoices",
            title: "Invented October retainer",
            client: "Invented Acme",
            amount: "1 lakh",
            date: "2026-10-01",
            due: "2026-11-01",
          },
        ],
      });
      // Issued on the owner's ask, by the agent, so the owner changed nothing it is asked about later.
      yield* LeadDocuments.issue(scope, {
        sourceEventId: asked,
        entry: AvalonRecordKey.make("INV-1"),
      });
      // Issued and overdue, yet only its due day is late: the day it was issued never is.
      const lateOn = (day: string) =>
        LeadMoney.datesQuery(scope, { from: day, to: day }).pipe(
          Effect.map((told) => told.dates.map((one) => one.late === true)),
        );
      assert.deepStrictEqual(
        [yield* lateOn("2026-10-01"), yield* lateOn("2026-11-01")],
        [[false], [true]],
      );
      const paid = yield* turn(4, "Acme paid 40k");
      const said = {
        sourceEventId: paid,
        key: "INV-1",
        amount: "40k",
        paidOn: "2026-11-05",
        note: "Invented Acme said it paid.",
      };
      // The agent's call records nothing: it puts the payment to the owner on one card, which
      // the same call again finds. Only the owner's Confirm records it.
      const proposed = yield* LeadMoney.payment(scope, said);
      const again = yield* LeadMoney.payment(scope, said);
      if (!("status" in proposed) || proposed.status !== "proposed")
        return assert.fail("expected a card");
      assert.deepInclude(again, { status: "proposed", proposal: proposed.proposal });
      const sqlPaid = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(
        yield* sqlPaid`SELECT COUNT(*) AS n FROM avalon_record_payments WHERE org_id = ${orgId}`,
        [{ n: 0 }],
      );
      assert.lengthOf(
        yield* sqlPaid`SELECT 1 FROM avalon_widgets WHERE org_id = ${orgId}
          AND widget_id LIKE ${`choice:card-${STORED_ID.receipt}%`}`,
        1,
      );
      assert.deepStrictEqual(proposed.shown, [
        "Client: Invented Acme",
        "Received: ₹40,000.00",
        "Received on: Thu, 5 Nov 2026",
        `Invoice: ${String((yield* LeadWork.get(scope, { key: "INV-1" })).fields?.number)}, Invented October retainer`,
        "Already received on it: ₹0.00 of ₹1,00,000.00",
        "Still owed after: ₹60,000.00",
        "No bank statement or alert shows this money yet. This rests on what Avalon Flow was told.",
        "Agent's note: Invented Acme said it paid.",
      ]);
      assert.include(
        proposed.next,
        "The card tells the owner that no bank statement or alert shows this money yet.",
      );
      const detail = sqlPaid<{
        detail: string;
      }>`SELECT json_extract(state_json, '$.detail') AS detail
        FROM avalon_widgets WHERE org_id = ${orgId} AND widget_id = ${`choice:card-${STORED_ID.receipt}${proposed.proposal}`}`;
      assert.strictEqual((yield* detail)[0]?.detail, proposed.shown.join("\n"));
      const first = yield* agentPaid(scope, orgId, ownerId, said);
      assert.deepStrictEqual(
        [first.received, first.balance, first.state],
        ["₹40,000.00", "₹60,000.00", "waiting"],
      );
      assert.strictEqual((yield* detail)[0]?.detail, proposed.shown.join("\n"));
      // The owner's Confirm recorded it, and the read says so beside the bank.
      const read = yield* LeadWork.get(scope, { key: "INV-1" });
      assert.strictEqual(read.payments?.[0]?.source, "recorded by Owner (owner)");
      assert.deepStrictEqual(read.bank, {
        knownThrough: null,
        note: "No bank statement is confirmed, so Avalon Flow can't see what reached the bank.",
      });
      // Unexplained credits the statement matcher would offer for it are named beside the bank;
      // an explained, ignored or outgoing one isn't, and at most five, newest first.
      const number = String(read.fields?.number);
      const bankList = yield* ensureBankList(orgId, NOW);
      const credit = (
        title: string,
        rupees: number,
        day: string,
        more: { state?: "done" | "dropped"; currency?: string; direction?: string } = {},
      ) =>
        Effect.flatMap(AvalonRecords.AvalonRecords, (records) =>
          records.create(orgId, system, {
            list: bankList.id,
            originKey: `credit:${title}:${day}:${JSON.stringify(more)}`,
            title,
            owner: { _tag: "person", personId: ownerId },
            amount: { minor: rupees * 100, currency: more.currency ?? "INR" },
            dateAt: Date.parse(`${day}T06:00:00.000Z`),
            fields: { direction: more.direction ?? "credit" },
            ...(more.state === undefined ? {} : { state: more.state }),
          }),
        ).pipe(Effect.map(({ row }) => row.key));
      const cited = yield* credit(`NEFT CR-INVENTED ACME-${number}`, 60_000, "2026-11-10");
      // One an agent typed in from a client's mail is never the bank's word, and its read says so.
      const typed = yield* Effect.flatMap(AvalonRecords.AvalonRecords, (records) =>
        records.create(
          orgId,
          { actor: { _tag: "agent", agentId: lead }, via: "lead" },
          {
            list: bankList.id,
            originKey: "credit:typed-from-mail",
            title: `NEFT CR-INVENTED ACME-${number}`,
            owner: { _tag: "person", personId: ownerId },
            amount: { minor: 60_000 * 100, currency: "INR" },
            dateAt: Date.parse("2026-11-09T06:00:00.000Z"),
            fields: { direction: "credit" },
          },
        ),
      ).pipe(Effect.map(({ row }) => row.key));
      assert.strictEqual(
        (yield* LeadWork.get(scope, { key: typed })).notBankWord,
        "An agent wrote or changed this entry, so it isn't the bank's word that this money moved: it may be only what someone's mail said. Avalon Flow offers no card from it; until a bank statement or alert shows the money, say the bank doesn't show it yet.",
      );
      assert.isUndefined((yield* LeadWork.get(scope, { key: cited })).notBankWord);
      yield* credit(`NEFT CR-INVENTED ACME-${number}`, 60_000, "2026-11-11", { state: "done" });
      yield* credit(`NEFT CR-INVENTED ACME-${number}`, 60_000, "2026-11-11", { state: "dropped" });
      const foreign = yield* credit(`SWIFT CR-INVENTED ACME-${number}`, 600, "2026-11-11", {
        currency: "USD",
      });
      yield* credit(`NEFT DR-INVENTED ACME-${number}`, 60_000, "2026-11-11", {
        direction: "debit",
      });
      const credits = () =>
        LeadWork.get(scope, { key: "INV-1" }).pipe(Effect.map((one) => one.bank?.credits));
      assert.deepStrictEqual((yield* LeadWork.get(scope, { key: "INV-1" })).bank, {
        knownThrough: null,
        note: `No bank statement is confirmed. Bank transactions has unexplained credits that look like this invoice's payment: ${foreign}, USD 600.00 on 11 Nov; ${cited}, ₹60,000.00 on 10 Nov. The invoice isn't recorded as paid until the owner confirms.`,
        credits: [
          {
            key: foreign,
            date: "2026-11-11",
            amount: "USD 600.00",
            title: `SWIFT CR-INVENTED ACME-${number}`,
            reason: `USD 600.00 for INR 60,000.00 owed, a rate of 0.01, and it cites ${number}`,
          },
          {
            key: cited,
            date: "2026-11-10",
            amount: "₹60,000.00",
            title: `NEFT CR-INVENTED ACME-${number}`,
            reason: `cites ${number}`,
          },
        ],
      });
      const same = yield* credit("NEFT CR-INVENTED ACME", 60_000, "2026-11-09");
      for (const day of ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"])
        yield* credit("UPI CR-INVENTED ACME", 10_000, day);
      const five = yield* credits();
      assert.deepStrictEqual(
        five?.map((one) => [one.date, one.reason]),
        [
          [
            "2026-11-11",
            `USD 600.00 for INR 60,000.00 owed, a rate of 0.01, and it cites ${number}`,
          ],
          ["2026-11-10", `cites ${number}`],
          ["2026-11-09", "same amount from Invented Acme"],
          ["2026-11-05", "part of what is owed from Invented Acme"],
          ["2026-11-04", "part of what is owed from Invented Acme"],
        ],
      );
      assert.deepStrictEqual(
        five?.slice(0, 3).map((one) => one.key),
        [foreign, cited, same],
      );
      const stored = yield* (yield* AvalonRecords.AvalonRecords).detail(
        (yield* (yield* AvalonRecords.AvalonRecords).get(orgId, "INV-1"))!,
      );
      assert.deepStrictEqual(stored.payments?.[0]?.source, { _tag: "person", personId: ownerId });
      const over = yield* LeadMoney.payment(scope, {
        sourceEventId: paid,
        key: "INV-1",
        amount: "60,000.01",
        paidOn: "2026-11-06",
      }).pipe(Effect.flip);
      assert.include(over, { reason: "invalid_state" });

      const summary = yield* OwnerMoney.money(people, { orgId });
      assert.deepStrictEqual(summary.owed.total, [{ minor: 6_000_000, currency: "INR" }]);
      assert.deepStrictEqual(summary.owed.overdue, [{ minor: 6_000_000, currency: "INR" }]);
      assert.strictEqual(summary.owed.byClient[0]!.party?.title, "Invented Acme");
      // The one invoice owed is named, so Money opens it from its row.
      assert.strictEqual(summary.owed.only?.key, "INV-1");
      // Due the 1st, read the 12th in the company's zone: 11 calendar days.
      assert.strictEqual(summary.owed.byClient[0]!.oldestOverdueDays, 11);
      assert.deepStrictEqual(summary.received.thisMonth, [{ minor: 4_000_000, currency: "INR" }]);
      // The morning summary's section carries the same figures, formatted in code.
      const section = moneySection(summary, summary.timeZone);
      assert.deepStrictEqual(
        [section?.owedToUs, section?.byClient[0]?.daysOverdue],
        ["₹60,000.00", 11],
      );
      // "Don't remind me till the 17th": the agent sets it aside on the owner's word. The money
      // an agent reads marks it, by whom and until when, and drops the mark once that day comes.
      const now = yield* Clock.currentTimeMillis;
      yield* AvalonPulse.aside({
        orgId,
        at: now,
        viewer: { _tag: "owner" },
        by: { _tag: "agent", agentId: lead },
        recordKey: "INV-1",
        action: "set",
        until: now + 5 * 86_400_000,
        note: null,
        holding: { _tag: "may", forPersonId: null, onWordOf: ownerId },
      });
      const parked = (at: number) =>
        setAsideOverdue({ orgId, now: at, viewer: AVALON_OWNER_LEVEL }).pipe(
          Effect.map((setAside) => moneySection(summary, summary.timeZone, setAside)),
        );
      const setAside = (yield* parked(now))?.overdueSetAside;
      assert.lengthOf(setAside ?? [], 1);
      assert.deepInclude(setAside?.[0], {
        invoice: "INV-1",
        client: "Invented Acme (C-1)",
        owed: "₹60,000.00",
        daysOverdue: 11,
        until: "2026-11-17",
        by: "Lead lead on Owner's word",
      });
      assert.deepNestedInclude(yield* LeadMoney.money(scope, {}), {
        "summary.overdueSetAside": setAside,
      });
      assert.isUndefined((yield* parked(now + 5 * 86_400_000))?.overdueSetAside);
      yield* AvalonPulse.aside({
        orgId,
        at: now,
        viewer: { _tag: "owner" },
        by: { _tag: "person", personId: ownerId },
        recordKey: "INV-1",
        action: "lift",
        until: null,
        note: null,
        holding: { _tag: "may", forPersonId: null, onWordOf: null },
      });

      const personal = {
        orgId,
        at: now,
        viewer: { _tag: "owner" as const },
        by: { _tag: "agent" as const, agentId: lead },
        recordKey: "INV-1",
        until: now + 5 * 86_400_000,
        note: null,
        holding: { _tag: "may" as const, forPersonId: ownerId, onWordOf: ownerId },
      };
      const privateHold = yield* AvalonPulse.aside({ ...personal, action: "set" });
      assert.include(privateHold, { mine: true, liftable: true, yourWord: true });
      assert.isUndefined((yield* parked(now))?.overdueSetAside);
      assert.deepNestedInclude(yield* LeadMoney.money(scope, {}), {
        "summary.overdueSetAside": setAside,
      });
      yield* AvalonPulse.aside({ ...personal, action: "lift" });

      // "Received this month" opens the invoices a payment came in against that month.
      const receivedIn = (paidFrom: string, paidTo: string) =>
        OwnerWork.list(people, { orgId, list: "invoices", paidFrom, paidTo }).pipe(
          Effect.map((page) => page.records.map((one) => one.key)),
        );
      assert.deepStrictEqual(yield* receivedIn("2026-11-01", "2026-11-30"), ["INV-1"]);
      assert.deepStrictEqual(yield* receivedIn("2026-10-01", "2026-10-31"), []);

      const rest = yield* agentPaid(scope, orgId, ownerId, {
        sourceEventId: paid,
        key: "INV-1",
        amount: "60,000",
        paidOn: "2026-11-06",
      });
      assert.deepStrictEqual([rest.balance, rest.state], ["₹0.00", "done"]);
      assert.isUndefined(yield* credits());
      // Taking one back is the owner's tap too: the agent's call draws its card, once.
      const records = yield* AvalonRecords.AvalonRecords;
      const takeBack = { sourceEventId: paid, key: "INV-1", void: first.paymentId! };
      const toTake = yield* LeadMoney.payment(scope, takeBack);
      if (!("status" in toTake) || toTake.status !== "proposed")
        return assert.fail("expected a card");
      assert.deepInclude(
        yield* LeadMoney.payment(scope, { ...takeBack, amount: "40k", paidOn: "2026-11-05" }),
        {
          proposal: toTake.proposal,
          shown: toTake.shown,
          next: toTake.next,
        },
      );
      assert.strictEqual((yield* records.get(orgId, "INV-1"))!.paid, 10_000_000);
      const [takeCard] = yield* sqlPaid<{ state: string }>`SELECT w.state_json AS state
        FROM avalon_widgets w JOIN avalon_receipt_proposals p ON p.widget_id = w.widget_id
        WHERE p.proposal_id = ${toTake.proposal}`;
      assert.strictEqual(
        JSON.parse(takeCard!.state).question,
        `Take back the payment of ₹40,000.00 on Thu, 5 Nov 2026 from ${number}?`,
      );
      assert.deepStrictEqual(toTake.shown, [
        "Client: Invented Acme",
        "Payment: ₹40,000.00 received on Thu, 5 Nov 2026",
        `Invoice: ${number}, Invented October retainer`,
        "Received on it now: ₹1,00,000.00 of ₹1,00,000.00",
        "Owed after: ₹40,000.00",
      ]);
      yield* agentTook(orgId, ownerId, toTake.proposal);
      const after = yield* records.get(orgId, "INV-1");
      assert.deepStrictEqual([after!.state, after!.paid], ["waiting", 6_000_000]);
      // Taken back, asking again draws nothing and says so.
      assert.strictEqual(
        (yield* Effect.flip(LeadMoney.payment(scope, takeBack))).message,
        "That payment was already taken back, so nothing changed.",
      );
      // The voided payment's own call again is no retry of a live payment: it is refused.
      const voidedRetry = yield* LeadMoney.payment(scope, said).pipe(Effect.flip);
      assert.include(voidedRetry, { reason: "conflict" });
      assert.strictEqual((yield* records.get(orgId, "INV-1"))!.paid, 6_000_000);

      // A turn a teammate reads gets the invoice and the bank's line, never Bank transactions.
      const reopened = (yield* credits()) ?? [];
      assert.lengthOf(reopened, 5);
      assert.deepStrictEqual(
        reopened.slice(1, 3).map(({ key, reason }) => [key, reason]),
        [
          [cited, `it cites ${number}`],
          [same, "it names Invented Acme"],
        ],
      );
      const sqlTeam = yield* SqlClient.SqlClient;
      yield* sqlTeam`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, sees_money)
        VALUES ('banker-mate', ${orgId}, 'banker-mate', 'Banker Mate', ${at}, 1)`;
      yield* sqlTeam`UPDATE avalon_records SET team_shared = 1 WHERE org_id = ${orgId} AND key = 'INV-1'`;
      yield* scopesNamed(orgId);
      yield* sqlTeam`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, role, joined_at, joined_seq)
        VALUES ('lead-chat-banker', ${orgId}, 'lead-chat', 'person', 'banker-mate', 'member', ${at}, 4)`;
      const teamTurn = yield* turn(5, "Did Acme pay?");
      const teamRead = yield* LeadWork.get(scope, { key: "INV-1" });
      assert.deepStrictEqual(teamRead.bank, {
        knownThrough: null,
        note: "No bank statement is confirmed, so Avalon Flow can't see what reached the bank.",
      });
      // Nor can it put a payment to anyone: refused as a shared turn's money always was, no card.
      const proposals = sqlTeam`SELECT COUNT(*) AS n FROM avalon_receipt_proposals`;
      const proposedBefore = yield* proposals;
      const teamPays = yield* LeadMoney.payment(scope, {
        sourceEventId: teamTurn,
        key: "INV-1",
        amount: "1,000",
        paidOn: "2026-11-06",
      }).pipe(Effect.flip);
      assert.deepInclude(teamPays, { reason: "not_allowed", message: SHARED_REFUSAL });
      assert.deepStrictEqual(yield* proposals, proposedBefore);
      yield* sqlTeam`DELETE FROM avalon_chat_members WHERE member_id = 'lead-chat-banker'`;
      yield* sqlTeam`UPDATE avalon_records SET team_shared = 0 WHERE org_id = ${orgId} AND key = 'INV-1'`;

      // A refusal that quotes what is owed or received marks the turn as having read figures.
      const sql = yield* SqlClient.SqlClient;
      const marked = (wakeupId: string) =>
        sql`SELECT 1 FROM avalon_wakeup_sensitive_reads WHERE org_id = ${orgId} AND wakeup_id = ${wakeupId}`;
      const fixed = yield* turn(6, "It was only 50k");
      const below = yield* LeadWork.update(scope, {
        sourceEventId: fixed,
        key: "INV-1",
        amount: "50,000",
      }).pipe(Effect.flip);
      assert.include(below, { reason: "invalid_state" });
      assert.include(below.message, "₹60,000.00");
      assert.include(below.message, "Void a payment");
      assert.lengthOf(yield* marked("wake-6"), 1);
      const overpaid = yield* turn(7, "They paid the rest");
      // Said after the owner's taps that recorded INV-1's payments, so they don't hold it back.
      yield* sql`UPDATE avalon_events SET received_at = ${(yield* Clock.currentTimeMillis) + 1}
        WHERE event_id = ${overpaid}`;
      yield* LeadMoney.payment(scope, {
        sourceEventId: overpaid,
        key: "INV-1",
        amount: "50,000",
        paidOn: "2026-11-07",
      }).pipe(Effect.flip);
      assert.lengthOf(yield* marked("wake-7"), 1);
      // An issued invoice's amount is the owner's to change, on a card.
      const agentAmount = yield* LeadWork.update(scope, {
        sourceEventId: overpaid,
        key: "INV-1",
        amount: "60,000",
      }).pipe(Effect.flip);
      assert.strictEqual(
        agentAmount.message,
        "An issued invoice's amount changes on a card: money_propose invoice_amount.",
      );
      // An amount down to what was received is paid; up again, it is owed again.
      for (const [minor, state] of [
        [6_000_000, "done"],
        [7_000_000, "waiting"],
      ] as const) {
        const changed = yield* records.update(orgId, system, "INV-1", {
          amount: { minor, currency: "INR" },
        });
        assert.strictEqual(changed.state, state);
      }
      // A state given with a new amount can't contradict the balance; Draft and Void still can be.
      for (const [minor, given, outcome] of [
        [8_000_000, "done", "₹20,000.00 owed"],
        [6_000_000, "waiting", "fully paid"],
        [8_000_000, "open", "open"],
        [7_000_000, "waiting", "waiting"],
      ] as const) {
        const update = records.update(orgId, system, "INV-1", {
          amount: { minor, currency: "INR" },
          state: given,
        });
        if (outcome === given) assert.strictEqual((yield* update).state, outcome);
        else assert.include((yield* Effect.flip(update)).message, outcome);
      }
      const kept = yield* records.get(orgId, "INV-1");
      assert.deepStrictEqual([kept!.state, kept!.amountMinor], ["waiting", 7_000_000]);

      // A payment retried with any detail changed is refused, the currency included.
      const once = {
        amount: { minor: 100, currency: "INR" },
        paidOn: "2026-11-08",
        originKey: "x",
      };
      yield* records.pay(orgId, system, "INV-1", once);
      for (const changed of [
        { ...once, amount: { minor: 100, currency: "USD" } },
        { ...once, note: "Another" },
      ])
        assert.include(yield* Effect.flip(records.pay(orgId, system, "INV-1", changed)), {
          reason: "not_allowed",
        });
      assert.strictEqual((yield* records.pay(orgId, system, "INV-1", once)).row.paid, 6_000_100);

      // F20: "paid ₹1,00,000, deducted ₹18,000 TDS" is one settlement: cash, and tax withheld.
      yield* LeadWork.create(scope, {
        sourceEventId: overpaid,
        records: [
          {
            list: "invoices",
            title: "Invented November retainer",
            client: "Invented Acme",
            amount: "1,18,000",
            date: "2026-11-08",
          },
        ],
      });
      yield* LeadDocuments.issue(scope, {
        sourceEventId: overpaid,
        entry: AvalonRecordKey.make("INV-2"),
      });
      const unsettled = yield* OwnerMoney.money(people, { orgId });
      const tds = {
        sourceEventId: overpaid,
        key: "INV-2",
        amount: "1,00,000",
        withheld: "18,000",
        paidOn: "2026-11-09",
      };
      const settled = yield* agentPaid(scope, orgId, ownerId, tds);
      assert.deepStrictEqual(
        [settled.received, settled.tdsWithheld, settled.balance, settled.state],
        ["₹1,00,000.00", "₹18,000.00", "₹0.00", "done"],
      );
      // Asked again, it is the payment already recorded: nothing more is recorded or asked.
      assert.include(yield* LeadMoney.payment(scope, tds), { status: "already_recorded" });
      assert.strictEqual((yield* records.get(orgId, "INV-2"))!.paid, 11_800_000);

      const settledMoney = yield* OwnerMoney.money(people, { orgId });
      const minor = (money: ReadonlyArray<{ readonly minor: number }>) => money[0]?.minor ?? 0;
      assert.deepStrictEqual(
        [
          minor(settledMoney.received.thisMonth) - minor(unsettled.received.thisMonth),
          settledMoney.tdsDeducted?.thisMonth,
        ],
        [10_000_000, [{ minor: 1_800_000, currency: "INR" }]],
      );
      const movedMonth = yield* LeadMoney.payment(scope, {
        sourceEventId: overpaid,
        key: "INV-2",
        void: settled.paymentId!,
        paidOn: "2026-10-09",
      });
      if (!("status" in movedMonth) || movedMonth.status !== "proposed")
        return assert.fail("expected a card");
      yield* agentPaymentTap(orgId, ownerId, movedMonth.proposal);
      const shiftedMoney = yield* OwnerMoney.money(people, { orgId });
      assert.deepStrictEqual(
        [
          minor(shiftedMoney.received.thisMonth),
          minor(shiftedMoney.received.lastMonth),
          shiftedMoney.tdsDeducted?.thisMonth,
        ],
        [minor(unsettled.received.thisMonth), 10_000_000, settledMoney.tdsDeducted?.thisMonth],
      );

      // More than is owed records neither part.
      yield* LeadWork.create(scope, {
        sourceEventId: overpaid,
        records: [
          {
            list: "invoices",
            title: "Invented extra",
            client: "Invented Acme",
            amount: "1,000",
            date: "2026-11-08",
          },
        ],
      });
      yield* LeadDocuments.issue(scope, {
        sourceEventId: overpaid,
        entry: AvalonRecordKey.make("INV-3"),
      });
      yield* LeadMoney.payment(scope, {
        ...tds,
        key: "INV-3",
        amount: "900",
        withheld: "101",
      }).pipe(Effect.flip);
      assert.strictEqual((yield* records.get(orgId, "INV-3"))!.paid, 0);
      // Review 45: ₹900 and ₹100 TDS, asked again as more than is left, is refused: TDS stays ₹100.
      yield* LeadWork.create(scope, {
        sourceEventId: overpaid,
        records: [
          {
            list: "invoices",
            title: "Invented part",
            client: "Invented Acme",
            amount: "2,000",
            date: "2026-11-08",
          },
        ],
      });
      yield* LeadDocuments.issue(scope, {
        sourceEventId: overpaid,
        entry: AvalonRecordKey.make("INV-4"),
      });
      const part = { ...tds, key: "INV-4", amount: "900", withheld: "100" };
      yield* agentPaid(scope, orgId, ownerId, part);
      for (const changed of [{ withheld: "101" }, { amount: "901" }])
        assert.include(yield* LeadMoney.payment(scope, { ...part, ...changed }).pipe(Effect.flip), {
          reason: "invalid_state",
        });
      // Asked otherwise, it is another card for the owner, and records nothing until tapped.
      assert.include(yield* LeadMoney.payment(scope, { ...part, withheld: undefined }), {
        status: "proposed",
      });
      const parted = (yield* records.get(orgId, "INV-4"))!;
      assert.deepStrictEqual([parted.paid, parted.withheld], [100_000, 10_000]);

      // K085: an invoice with no issue day and no number is a Draft, and nothing is owed on it.
      const owedBefore = (yield* OwnerMoney.money(people, { orgId })).owed.total;
      yield* LeadWork.create(scope, {
        sourceEventId: overpaid,
        records: [
          { list: "invoices", title: "Invented draft", client: "Invented Acme", amount: "5,000" },
        ],
      });
      assert.strictEqual((yield* records.get(orgId, "INV-5"))!.state, "open");
      assert.deepStrictEqual((yield* OwnerMoney.money(people, { orgId })).owed.total, owedBefore);
      // K234: issued after its own due day reads like a slip, until the agent says it is right.
      const backwards = {
        list: "invoices",
        title: "Invented backwards",
        client: "Invented Acme",
        amount: "3,000",
        date: "2026-11-09",
        due: "2026-11-01",
      };
      assert.include(
        (yield* LeadWork.create(scope, { sourceEventId: overpaid, records: [backwards] }).pipe(
          Effect.flip,
        )).message,
        "An invoice issued 2026-11-09 can't fall due 2026-11-01, before it.",
      );
      yield* LeadWork.create(scope, {
        sourceEventId: overpaid,
        records: [{ ...backwards, confirmed: true }],
      });
      yield* LeadDocuments.issue(scope, {
        sourceEventId: overpaid,
        entry: AvalonRecordKey.make("INV-6"),
      });

      // K150: an invoice for 0 is refused on the owner's own path too.
      const ownerEdit = (amount: { minor: number; currency: string }) =>
        Effect.gen(function* () {
          const row = yield* records.get(orgId, "INV-5");
          return yield* OwnerWork.update(people, { orgId, key: "INV-5", rev: row!.rev, amount });
        });
      assert.include(
        (yield* Effect.flip(ownerEdit({ minor: 0, currency: "INR" }))).message,
        "An invoice for 0 isn't owed; leave the amount off or drop it.",
      );
      // An agent's figure a thousand times the largest invoice is checked first...
      assert.include(
        (yield* LeadWork.update(scope, {
          sourceEventId: overpaid,
          key: "INV-4",
          amount: "900 crore",
        }).pipe(Effect.flip)).message,
        "is far above anything in Invoices",
      );

      // ...while the owner typed theirs, so it is not asked again.
      assert.strictEqual(
        (yield* ownerEdit({ minor: 900_000_000_000, currency: "INR" })).amount?.minor,
        900_000_000_000,
      );
      // K086: a client with money owed can't be dropped, and the refusal names what is unpaid.
      const dropped = yield* LeadWork.update(scope, {
        sourceEventId: overpaid,
        key: "C-1",
        state: "dropped",
      }).pipe(Effect.flip);
      assert.strictEqual(
        dropped.message,
        "C-1 still owes on 4 unpaid invoices: INV-1 (₹9,999.00 owed), INV-6 (₹3,000.00 owed), INV-3 (₹1,000.00 owed), INV-4 (₹1,000.00 owed). Record their payments or void them first.",
      );
      assert.strictEqual((yield* records.get(orgId, "C-1"))!.state, "open");

      // W-18: an invoice dated ahead with no number hasn't gone out, so it is a Draft, not owed.
      const owedNow = (yield* OwnerMoney.money(people, { orgId })).owed.total;
      yield* LeadWork.create(scope, {
        sourceEventId: overpaid,
        records: [
          {
            list: "invoices",
            title: "Invented December retainer",
            client: "Invented Acme",
            amount: "8,000",
            date: "2026-12-01",
            due: "2026-12-15",
          },
        ],
      });
      assert.strictEqual((yield* records.get(orgId, "INV-7"))!.state, "open");
      assert.deepStrictEqual((yield* OwnerMoney.money(people, { orgId })).owed.total, owedNow);
      assert.notInclude(
        (yield* outlook(orgId, NOW)).incoming.map((one) => one.key),
        "INV-7",
      );
      // People's Money leaves a draft out of its dates (S9); an agent's dates read its day as "Date".
      const december = yield* OwnerMoney.dates(people, {
        orgId,
        from: "2026-12-01T00:00:00.000Z",
        to: "2026-12-31T00:00:00.000Z",
      });
      assert.notInclude(
        december.rows.map((one) => one.record.key),
        "INV-7",
      );
      const told = yield* LeadMoney.datesQuery(scope, { from: "2026-12-01", to: "2026-12-31" });
      assert.deepStrictEqual(
        told.dates
          .filter((one) => one.key === "INV-7")
          .map((one) => [one.date !== undefined, one.issued, one.due !== undefined]),
        [[true, undefined, true]],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "issue consecutive numbers per financial year, once per entry, kept when voided, never by an agent",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "invoices" });
        const asked = yield* turn(3, "Draft five invoices for Invented Acme");
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            { list: "clients", title: "Invented Acme" },
            ...[1, 2, 3, 4, 5].map((n) => ({
              list: "invoices",
              title: `Invented retainer ${n}`,
              client: "Invented Acme",
              amount: "1 lakh",
              state: "open" as const,
            })),
          ],
        });
        const own = yield* LeadWork.update(scope, {
          sourceEventId: asked,
          key: "INV-1",
          fields: { number: "INV/26-27/999" },
        }).pipe(Effect.flip);
        assert.include(own.message, "when they are issued");
        // A draft isn't owed yet, so a payment on it waits for its number.
        const unissued = yield* OwnerMoney.recordPayment(people, {
          orgId,
          key: "INV-1",
          amount: { minor: 100_000, currency: "INR" },
          paidOn: "2026-11-05",
          clientRequestId: "on-a-draft",
        }).pipe(Effect.flip);
        assert.include(unissued, { reason: "invalid_state" });
        assert.include(unissued.message, "Issue it first");
        // The agent's payment on a draft is refused by the same rule, and writes nothing.
        const agentPays = LeadMoney.payment(scope, {
          sourceEventId: asked,
          key: "INV-1",
          amount: "1,000",
          paidOn: "2026-11-05",
        });
        const refused = yield* Effect.flip(agentPays);
        assert.include(refused, { reason: "invalid_state" });
        assert.strictEqual(
          refused.message,
          "INV-1 is a draft, so nothing is owed on it yet. Issue it first with avalon_issue, which takes its date as the issue day (else today; set date with record_update first if the owner gave another), then record the payment.",
        );
        const sql = yield* SqlClient.SqlClient;
        const paymentsOn = sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_record_payments p
          JOIN avalon_records r ON r.org_id = p.org_id AND r.record_id = p.record_id
          WHERE p.org_id = ${orgId} AND r.key = 'INV-1'`;
        assert.deepStrictEqual(yield* paymentsOn, [{ n: 0 }]);
        // Two issues at once get consecutive numbers, one each.
        const both = yield* Effect.all(
          [
            OwnerMoney.issue(people, { orgId, key: "INV-1" }),
            OwnerMoney.issue(people, { orgId, key: "INV-2" }),
          ],
          { concurrency: 2 },
        );
        assert.deepStrictEqual(both.map((one) => one.number).toSorted(), [
          "INV/26-27/001",
          "INV/26-27/002",
        ]);
        assert.deepStrictEqual(
          both.map((one) => [one.state, one.issued]),
          [
            ["waiting", true],
            ["waiting", true],
          ],
        );
        const first = both.find((one) => one.key === "INV-1")!;
        // Issued, the same payment is recorded, once.
        assert.strictEqual(
          (yield* agentPaid(scope, orgId, ownerId, {
            sourceEventId: asked,
            key: "INV-1",
            amount: "1,000",
            paidOn: "2026-11-05",
          })).received,
          "₹1,000.00",
        );
        // Asked again, it is the payment already recorded: no card, nothing more.
        assert.include(yield* agentPays, { status: "already_recorded" });
        assert.deepStrictEqual(yield* paymentsOn, [{ n: 1 }]);
        // A failed build is retried with the number it was given; asking again issues nothing.
        const again = yield* OwnerMoney.issue(people, { orgId, key: "INV-1" });
        assert.deepStrictEqual(again, { ...first, issued: false });
        const changed = yield* (yield* AvalonRecords.AvalonRecords)
          .update(orgId, OwnerWork.ownerWriter(people[0]!), "INV-1", {
            fields: { number: "INV/26-27/777" },
          })
          .pipe(Effect.flip);
        assert.include(changed.message, "never changes");
        // Issue's confirmation reads the number it would give, taking none.
        const preview = () => OwnerMoney.nextNumber(people, { orgId, key: "INV-3" });
        assert.deepStrictEqual(
          [yield* preview(), yield* preview()].map((one) => one.number),
          ["INV/26-27/003", "INV/26-27/003"],
        );
        assert.isNull((yield* OwnerMoney.nextNumber(people, { orgId, key: "INV-1" })).number);
        assert.include(
          yield* Effect.flip(
            OwnerMoney.nextNumber([{ ...people[0]!, personId: AvalonPersonId.make("someone") }], {
              orgId,
              key: "INV-3",
            }),
          ),
          { reason: "not_allowed" },
        );
        // Money received on it is never dropped with it: the payment is taken back first.
        const partPaid = yield* Effect.flip(OwnerMoney.voidEntry(people, { orgId, key: "INV-1" }));
        assert.include(partPaid, { reason: "invalid_state" });
        assert.match(partPaid.message, /take the payment back first, or make a credit note/i);
        yield* takeBackAll("INV-1");
        // Voided, it keeps its number, and the next one is never that number again.
        const voided = yield* OwnerMoney.voidEntry(people, { orgId, key: "INV-1" });
        assert.deepStrictEqual([voided.state, voided.number], ["dropped", first.number]);
        // Undoing the void makes it owed again with that number; paid in full, it is paid.
        const back = yield* OwnerMoney.unvoidEntry(people, { orgId, key: "INV-1" });
        assert.deepStrictEqual([back.state, back.number], ["waiting", first.number]);
        yield* OwnerMoney.recordPayment(people, {
          orgId,
          key: "INV-2",
          amount: { minor: 10_000_000, currency: "INR" },
          paidOn: "2026-11-12",
          clientRequestId: "paid-2",
        });
        const settled = yield* Effect.flip(OwnerMoney.voidEntry(people, { orgId, key: "INV-2" }));
        assert.match(settled.message, /take the payment back first/i);
        assert.notInclude(settled.message, "credit note");
        // One an earlier release voided with its payment still comes back paid.
        yield* sql`UPDATE avalon_records SET state = 'dropped' WHERE org_id = ${orgId}
          AND key = 'INV-2'`;
        const paid = yield* OwnerMoney.unvoidEntry(people, { orgId, key: "INV-2" });
        assert.deepStrictEqual([paid.state, paid.number], ["done", "INV/26-27/002"]);
        yield* OwnerMoney.voidEntry(people, { orgId, key: "INV-1" });
        const third = yield* OwnerMoney.issue(people, { orgId, key: "INV-3" });
        assert.strictEqual(third.number, "INV/26-27/003");
        // The series follows India's financial year in the owner's zone.
        yield* TestClock.setTime(Date.parse("2027-03-31T18:29:59.000Z"));
        const march = yield* OwnerMoney.issue(people, { orgId, key: "INV-4" });
        yield* TestClock.setTime(Date.parse("2027-03-31T18:30:00.000Z"));
        const april = yield* OwnerMoney.issue(people, { orgId, key: "INV-5" });
        assert.deepStrictEqual([march.number, april.number], ["INV/26-27/004", "INV/27-28/001"]);
        const records = yield* AvalonRecords.AvalonRecords;
        const row = yield* records.get(orgId, "INV-5");
        assert.include(row!.fieldsJson, "INV/27-28/001");
        // F22: dated before one issued already, it still takes the next number, and says so.
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            {
              list: "invoices",
              title: "Invented March work",
              client: "Invented Acme",
              amount: "1 lakh",
              state: "open",
              date: "2027-03-20",
            },
          ],
        });
        const backdated = yield* OwnerMoney.issue(people, { orgId, key: "INV-6" });
        const notice =
          "INV/27-28/002 is dated 20 Mar 2027, before INV/27-28/001 (1 Apr 2027), which was issued first: its number comes after entries dated later.";
        assert.deepStrictEqual([backdated.number, backdated.notice], ["INV/27-28/002", notice]);
        assert.strictEqual((yield* records.get(orgId, "INV-6"))!.notes, notice);
        // Avalon's own words, written as Avalon's: not the owner's, whatever the list calls its entries.
        assert.deepStrictEqual(
          yield* sql`SELECT c.actor_kind AS kind FROM avalon_record_changes c
            JOIN avalon_records r ON r.org_id = c.org_id AND r.record_id = c.record_id
            WHERE r.org_id = ${orgId} AND r.key = 'INV-6' AND c.fields_json LIKE '%"notes"%'`,
          [{ kind: "system" }],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "an hourly estimate commits only on confirmation, against the invoices still issued",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "invoices" });
        yield* defined(3, { template: "quotes" });
        const money = (minor: number) => ({ minor, currency: "INR" });
        const project = yield* Clients.createProject(people, {
          orgId,
          name: "Invented design",
          billing: "hourly",
          value: money(350_000),
          clientRequestId: "hourly",
        });
        const lookup = { orgId, key: project.key };
        const page = () => Clients.project(people, lookup);
        assert.deepStrictEqual(yield* ownerLevelStillToInvoice(orgId), []);
        assert.deepStrictEqual((yield* page()).hourlyEstimate, { problem: "hoursAndRate" });
        const capped = yield* Clients.updateProject(people, {
          ...lookup,
          rev: project.rev,
          billableHours: "4.5",
          hourlyRate: money(350_000),
          hourlyCap: money(1_500_000),
        });
        assert.deepStrictEqual((yield* page()).hourlyEstimate, {
          total: money(1_500_000),
          invoiced: money(0),
          remaining: money(1_500_000),
        });
        const priced = yield* Clients.updateProject(people, {
          ...lookup,
          rev: capped.rev,
          billableHours: "4",
          hourlyCap: null,
        });
        const asked = yield* turn(5, "Prepare an invoice and quote for Invented design");
        const entries = yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            {
              list: "quotes",
              title: "Invented quote",
              project: project.key,
              amount: "24,000",
              state: "waiting",
            },
            {
              list: "invoices",
              title: "Invented deposit",
              project: project.key,
              amount: "3,500",
              date: "2026-11-10",
            },
          ],
        });
        const before = yield* page();
        assert.deepStrictEqual(before.money?.awaitingAcceptance, [money(2_400_000)]);
        assert.deepStrictEqual(before.hourlyEstimate, {
          total: money(1_400_000),
          invoiced: money(0),
          remaining: money(1_400_000),
        });
        yield* issueAll(entries.records[1]!.key);
        const confirm = (minor: number) =>
          Clients.updateProject(people, {
            ...lookup,
            rev: priced.rev,
            confirmHourly: money(minor),
          });
        assert.propertyVal(yield* confirm(1_400_000).pipe(Effect.flip), "reason", "conflict");
        assert.deepStrictEqual(yield* ownerLevelStillToInvoice(orgId), []);
        const current = yield* page();
        assert.deepStrictEqual(current.hourlyEstimate, {
          total: money(1_400_000),
          invoiced: money(350_000),
          remaining: money(1_050_000),
        });
        const confirmed = yield* confirm(1_050_000);
        assert.deepStrictEqual(confirmed.agreedTotal, money(1_400_000));
        assert.deepStrictEqual(confirmed.value, money(350_000));
        const after = yield* page();
        assert.isUndefined(after.hourlyEstimate);
        assert.deepStrictEqual(after.money, current.money);
        assert.deepStrictEqual(
          (yield* ownerLevelStillToInvoice(orgId)).map((row) => row.stillToInvoice),
          ["₹10,500.00"],
        );
        const cleared = yield* Clients.updateProject(people, {
          ...lookup,
          rev: confirmed.rev,
          agreedTotal: null,
        });
        assert.deepStrictEqual((yield* page()).hourlyEstimate, current.hourlyEstimate);
        const records = yield* AvalonRecords.AvalonRecords;
        yield* records.update(
          orgId,
          { actor: { _tag: "person", personId: ownerId }, via: "owner" },
          entries.records[0]!.key,
          { state: "done" },
        );
        assert.isUndefined((yield* page()).hourlyEstimate);
        assert.propertyVal(
          yield* Clients.updateProject(people, {
            ...lookup,
            rev: cleared.rev,
            confirmHourly: money(1_050_000),
          }).pipe(Effect.flip),
          "reason",
          "conflict",
        );
        assert.deepStrictEqual(
          (yield* ownerLevelStillToInvoice(orgId)).map((row) => row.stillToInvoice),
          ["₹20,500.00"],
        );
      }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "file a project's invoices under it however they are made, and count them against it",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "invoices" });
        yield* defined(3, { template: "quotes" });
        yield* defined(7, { template: "receipts" });
        const records = yield* AvalonRecords.AvalonRecords;
        const owner: AvalonRecords.Writer = {
          actor: { _tag: "person", personId: ownerId },
          via: "owner",
        };
        const asked = yield* turn(5, "Set up Acme's work and bill it");
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [{ list: "clients", title: "Invented Acme" }],
        });
        const projects = yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            { list: "projects", title: "Invented site", client: "Invented Acme", value: "1 lakh" },
            {
              list: "projects",
              title: "Invented retainer",
              client: "Invented Acme",
              billing: "retainer",
              value: "20,000",
            },
          ],
        });
        const site = (yield* records.get(orgId, projects.records[0]!.key))!;
        const retainer = (yield* records.get(orgId, projects.records[1]!.key))!;
        const made = yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            {
              list: "quotes",
              title: "Invented site quote",
              client: "Invented Acme",
              project: site.key,
              amount: "1,00,000",
              state: "done",
            },
            {
              list: "invoices",
              title: "Invented site deposit",
              client: "Invented Acme",
              project: site.key,
              amount: "30,000",
              date: "2026-11-10",
              state: "waiting",
            },
            {
              list: "invoices",
              title: "Invented retainer November",
              client: "Invented Acme",
              project: "Invented retainer",
              amount: "20,000",
              date: "2026-11-01",
              due: "2026-11-15",
              state: "waiting",
              repeat: { every: "month" },
            },
            {
              list: "receipts",
              title: "Invented site deposit received",
              client: "Invented Acme",
              project: site.key,
              amount: "30,000",
              date: "2026-11-12",
            },
          ],
        });
        const [quote, deposit, monthly] = made.records.map((one) => one.key);
        yield* issueAll(deposit!);
        // From the project's quote, from the agent that named it, and the retainer's next one.
        const { entry: invoiced } = yield* Quotes.invoiceFromQuote(orgId, owner, quote!);
        yield* records.update(orgId, owner, monthly!, { state: "done" });
        const next = (yield* records.query(orgId, { list: "invoices" })).rows.find(
          (one) => one.title === "Invented retainer November" && one.key !== monthly,
        );
        assert.deepStrictEqual(
          [(yield* records.get(orgId, deposit!))?.projectId, invoiced.projectId, next?.projectId],
          [site.recordId, site.recordId, retainer.recordId],
        );
        // Received is money recorded as received, as Money counts it: a part payment on the
        // project's invoice, never tax withheld, nor the paper receipt nobody recorded money on.
        const receivedOnSite = Effect.map(
          moneyOf(orgId, site.recordId, AVALON_OWNER_LEVEL),
          (money) => money.received,
        );
        assert.deepStrictEqual(yield* receivedOnSite, []);
        for (const [originKey, minor, withheld] of [
          ["part", 40_000, false],
          ["tds", 300_000, true],
        ] as const)
          yield* records.pay(orgId, owner, deposit!, {
            amount: { minor, currency: "INR" },
            paidOn: "2026-11-11",
            withheld,
            originKey,
          });
        assert.deepStrictEqual(yield* receivedOnSite, [{ minor: 40_000, currency: "INR" }]);
        // An advance on the project counts until it is set against its invoice, then there, once.
        const { row: advance } = yield* records.create(orgId, owner, {
          list: "receipts",
          title: "Invented site advance",
          owner: { _tag: "person", personId: ownerId },
          partyId: site.partyId,
          projectId: site.recordId,
          amount: { minor: 100_000, currency: "INR" },
          dateAt: endOfDay("2026-11-11", "Asia/Kolkata"),
          originKey: "advance",
        });
        yield* backed(orgId, owner, advance.key, false);
        const withAdvance = [{ minor: 140_000, currency: "INR" }];
        assert.deepStrictEqual(yield* receivedOnSite, withAdvance);
        yield* setAgainst(orgId, owner, advance.key, deposit!, false);
        assert.deepStrictEqual(yield* receivedOnSite, withAdvance);
        // The quote's invoice is a draft until issued, so only the deposit counts so far.
        assert.deepStrictEqual(
          [
            (yield* moneyOf(orgId, site.recordId, AVALON_OWNER_LEVEL)).invoiced,
            (yield* moneyOf(orgId, retainer.recordId, AVALON_OWNER_LEVEL)).invoiced,
            yield* ownerLevelStillToInvoice(orgId),
          ],
          [
            [{ minor: 3_000_000, currency: "INR" }],
            [{ minor: 2_000_000, currency: "INR" }],
            [
              {
                project: `${site.key} Invented site (Invented Acme)`,
                stillToInvoice: "₹70,000.00",
                agreed: "₹1,00,000.00, from accepted quotes",
                invoicedSoFar: "₹30,000.00",
              },
            ],
          ],
        );
      }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "a turn Avalon woke by itself issues, voids and records no payment, but may put one on a card; the owner's turn does",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "invoices" });
        const sql = yield* SqlClient.SqlClient;
        const asked = yield* turn(3, "Invoice Invented Acme for October and November");
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [{ list: "clients", title: "Invented Acme" }],
        });
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: ["10", "11"].map((month) => ({
            list: "invoices",
            title: `Invented retainer ${month}`,
            client: "Invented Acme",
            amount: "1 lakh",
            date: `2026-${month}-01`,
            due: `2026-${month}-20`,
          })),
        });
        yield* LeadDocuments.issue(scope, {
          sourceEventId: asked,
          entry: AvalonRecordKey.make("INV-1"),
        });
        const first = yield* agentPaid(scope, orgId, ownerId, {
          sourceEventId: asked,
          key: "INV-1",
          amount: "10k",
          paidOn: "2026-11-05",
        });
        const books = sql`SELECT r.key, r.state, r.rev,
          (SELECT COUNT(*) FROM avalon_issued_numbers n WHERE n.org_id = r.org_id
            AND n.record_id = r.record_id) AS numbers,
          (SELECT COUNT(*) FROM avalon_record_payments p WHERE p.org_id = r.org_id
            AND p.record_id = r.record_id AND p.voided_at IS NULL) AS payments
        FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'invoices' ORDER BY r.key`;
        const before = yield* books;

        // A renewal woke the agent with nobody's word: whatever it tries, the books stay as they were.
        const woke = yield* pulseTurn(4, "renewal_due:INV-2:due=1");
        const refusal = <A, R>(call: Effect.Effect<A, { readonly message: string }, R>) =>
          Effect.map(Effect.flip(call), (error) => error.message);
        const messages = [
          yield* refusal(
            LeadDocuments.issue(scope, {
              sourceEventId: woke,
              entry: AvalonRecordKey.make("INV-2"),
            }),
          ),
          yield* refusal(
            LeadDocuments.issue(scope, {
              sourceEventId: woke,
              entry: AvalonRecordKey.make("INV-1"),
              void: true,
            }),
          ),
          yield* refusal(
            LeadMoney.payment(scope, { sourceEventId: woke, key: "INV-1", void: first.paymentId! }),
          ),
          yield* refusal(
            LeadWork.update(scope, {
              sourceEventId: woke,
              key: AvalonRecordKey.make("INV-1"),
              state: "dropped",
            }),
          ),
          yield* refusal(
            LeadWork.update(scope, {
              sourceEventId: woke,
              key: AvalonRecordKey.make("INV-1"),
              state: "done",
            }),
          ),
        ];
        assert.deepStrictEqual(messages, [
          AVALON_OWN_REFUSAL.number,
          AVALON_OWN_REFUSAL.number,
          AVALON_OWN_REFUSAL.payment,
          AVALON_OWN_REFUSAL.number,
          AVALON_OWN_REFUSAL.payment,
        ]);
        // A new payment is only put to the owner on a card: nothing is recorded until they tap.
        const card = yield* LeadMoney.payment(scope, {
          sourceEventId: woke,
          key: "INV-1",
          amount: "90k",
          paidOn: "2026-11-06",
        });
        if (!("status" in card) || card.status !== "proposed")
          return assert.fail("expected a card");
        assert.deepStrictEqual(yield* books, before);
        // The owner's one tap records it, though no person started the turn that asked.
        yield* agentPaymentTap(orgId, ownerId, card.proposal);
        const [settled] = yield* sql<{ state: string; payments: number }>`SELECT r.state,
          (SELECT COUNT(*) FROM avalon_record_payments p WHERE p.org_id = r.org_id
            AND p.record_id = r.record_id AND p.voided_at IS NULL) AS payments
          FROM avalon_records r WHERE r.org_id = ${orgId} AND r.key = 'INV-1'`;
        assert.deepStrictEqual(settled, { state: "done", payments: 2 });

        // The owner's own word in the next turn issues as before.
        const owner = yield* turn(5, "Issue November");
        const issued = yield* LeadDocuments.issue(scope, {
          sourceEventId: owner,
          entry: AvalonRecordKey.make("INV-2"),
        });
        assert.isTrue(issued.issued);
      }).pipe(Effect.provide(layer)),
  );
});

describe("the owner's taps", () => {
  const inr = (minor: number) => [{ minor, currency: "INR" }];

  it.effect("a file kept on an entry still lists and stays editable once its chat is cleared", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, {
        name: "Vendor bills",
        prefix: "VB",
        amount: true,
        fields: [{ label: "Bill", type: "file" }],
      });
      const asked = yield* turn(3, "A bill", ["bill.pdf", "photo.jpg"]);
      const made = yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [{ list: "vendor_bills", title: "Invented rent", amount: "50,000" }],
      });
      const key = made.records[0]!.key;
      const records = yield* AvalonRecords.AvalonRecords;
      const edit = (fields: Record<string, ReadonlyArray<string>>) =>
        Effect.gen(function* () {
          const row = yield* records.get(orgId, key);
          return yield* OwnerWork.update(people, { orgId, key, rev: row!.rev, fields });
        });
      yield* edit({ bill: ["att-3-0"] });

      // As AvalonChatService.clear does: the chat empties, and only a file no entry holds is let go.
      const sql = yield* SqlClient.SqlClient;
      // Only a list's file fields hold files: an id typed into a client's tags is just text, and
      // the clear reads no entry of a list without a file field.
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES (${orgId}, 'clients', 'Clients', 'C', 1, 0) ON CONFLICT DO NOTHING`;
      yield* scopesNamed(orgId);
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, created_by_kind, origin_key, created_at, updated_at, confirmed, fields_json)
        VALUES (${orgId}, 'tagged-client', 'clients', 'C-1', 'Invented client', 'person', ${ownerId},
          'system', 'tagged-client', 0, 0, 1, '{"tags":["att-3-1"]}')`;
      yield* scopesNamed(orgId);
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
      const repo = yield* AvalonChatRepository.AvalonChatRepository;
      const cleared = yield* repo.clearChat({
        orgId,
        chatId: AvalonChatId.make("lead-chat"),
        clearedAt: at,
        clearedAtMs: Date.parse(at),
      });
      assert.deepStrictEqual(cleared.attachmentIds, ["att-3-1"]);
      assert.deepStrictEqual(yield* sql`SELECT COUNT(*) AS n FROM avalon_messages`, [{ n: 0 }]);

      const row = yield* records.get(orgId, key);
      const after = yield* OwnerWork.get(people, {
        orgId,
        recordId: AvalonRecordId.make(row!.recordId),
      });
      assert.deepStrictEqual(
        after.files?.map((file) => [file.attachmentId, file.name, file.mimeType]),
        [["att-3-0", "bill.pdf", "image/jpeg"]],
      );
      // Saving the entry with its kept file, and a new one sent after the clear, still works.
      yield* turn(5, "The second page", ["page-2.pdf"]);
      const saved = yield* edit({ bill: ["att-3-0", "att-5-0"] });
      assert.deepStrictEqual(
        saved.files?.map((file) => file.name),
        ["page-2.pdf", "bill.pdf"],
      );
      // A file from the cleared chat that nothing kept can't be put on it again.
      assert.include(yield* Effect.flip(edit({ bill: ["att-3-0", "att-3-1"] })), {
        reason: "not_found",
      });
    }).pipe(Effect.provide(Layer.provideMerge(AvalonChatRepository.layer, layer))),
  );

  it.effect("edit every kind of detail, checked as an agent's are, and log each change", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, {
        name: "Vendor bills",
        prefix: "VB",
        amount: true,
        categories: ["rent", "gst"],
        fields: [
          { label: "Reference", type: "text" },
          { label: "Mode", type: "choice", choices: ["card", "upi"] },
          { label: "Paid day", type: "date" },
          { label: "Approver", type: "person" },
          { label: "For client", type: "link", link: "clients" },
          { label: "Tax", type: "money" },
          { label: "Bill", type: "file" },
        ],
      });
      const asked = yield* turn(3, "A bill", ["bill.pdf"]);
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [{ list: "clients", title: "Invented Acme" }],
      });
      const made = yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [{ list: "vendor_bills", title: "Invented rent", amount: "50,000" }],
      });
      const key = made.records[0]!.key;
      const records = yield* AvalonRecords.AvalonRecords;
      const client = (yield* records.query(orgId, { list: "clients" })).rows[0]!;
      const edit = (patch: Omit<Parameters<typeof OwnerWork.update>[1], "orgId" | "key" | "rev">) =>
        Effect.gen(function* () {
          const row = yield* records.get(orgId, key);
          return yield* OwnerWork.update(people, { orgId, key, rev: row!.rev, ...patch });
        });
      const fields = {
        reference: "Q3 lease",
        mode: "upi",
        paidDay: "2026-11-10",
        approver: `person:${ownerId}`,
        forClient: client.recordId,
        tax: { minor: 900_000, currency: "INR" },
        bill: ["att-3-0"],
      };
      const saved = yield* edit({
        listCategory: "gst" as never,
        amount: { minor: 6_000_000, currency: "INR" },
        party: client.key,
        fields,
      });
      assert.deepStrictEqual(
        [saved.listCategory, saved.amount, saved.party?.key, saved.fields],
        ["gst", { minor: 6_000_000, currency: "INR" }, client.key, fields],
      );
      assert.deepStrictEqual(
        saved.files?.map((file) => file.name),
        ["bill.pdf"],
      );
      const logged = saved.changes[0]!;
      assert.strictEqual(logged.via, "owner");
      assert.deepInclude(logged.fields, { field: "tax", from: null, to: "₹9,000.00" });
      assert.deepInclude(logged.fields, { field: "category", from: null, to: "gst" });

      // F54: a date field keeps a time, and its days are on All dates under the list's name.
      const timed = yield* edit({ fields: { paidDay: "2026-11-18T15:00" } });
      assert.strictEqual(timed.fields?.paidDay, "2026-11-18T15:00");
      const onDates = (from: string, to: string) =>
        OwnerMoney.dates(people, { orgId, from, to }).pipe(
          Effect.map(({ rows, total }) => ({
            total,
            rows: rows
              .filter((row) => row.field !== undefined)
              .map(({ record, label, field, at, allDay }) => ({
                key: record.key,
                label,
                field,
                at,
                allDay,
              })),
          })),
        );
      const shown = yield* onDates("2026-11-18T00:00:00.000Z", "2026-11-19T00:00:00.000Z");
      assert.deepStrictEqual(shown.rows, [
        { key, label: "Paid day", field: "paidDay", at: "2026-11-18T09:30:00.000Z", allDay: false },
      ]);
      assert.deepStrictEqual(
        (yield* onDates("2026-11-18T09:31:00.000Z", "2026-11-19T00:00:00.000Z")).rows,
        [],
      );
      yield* edit({ fields: { paidDay: "2026-11-10" } });

      // A file on a message in a chat the owner is not in is not the owner's to keep.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('elsewhere-chat', ${orgId}, 'direct', 'a:b', 1, ${at})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('mate', ${orgId}, 'mate', 'Mate', ${at})`;
      yield* scopesNamed(orgId);
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, role, joined_at)
        VALUES ('else-mate', ${orgId}, 'elsewhere-chat', 'person', 'mate', 'member', ${at})`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, status,
          created_at, attachments_json)
        VALUES ('msg-else', ${orgId}, 'elsewhere-chat', 1, 'human', 'mate', 'else-mate', 'member',
          'text', 'x', '[]', 'posted', ${at},
          ${JSON.stringify([{ type: "file", id: "att-else", name: "payroll.pdf", mimeType: "application/pdf", sizeBytes: 9 }])})`;
      yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
        VALUES ('att-else', ${orgId}, 'elsewhere-chat', 'msg-else')`;
      for (const [patch, reason] of [
        [{ fields: { mode: "cheque" } }, "invalid_state"],
        [{ fields: { paidDay: "2026-02-30" } }, "invalid_state"],
        [{ fields: { approver: "person:nobody" } }, "not_found"],
        [{ fields: { forClient: "rec_nope" } }, "not_found"],
        [{ fields: { tax: { minor: 1, currency: "ZZZ" } } }, "invalid_state"],
        [{ fields: { bill: ["att-none"] } }, "not_found"],
        [{ fields: { bill: ["att-3-0", "att-else"] } }, "not_found"],
        [{ fields: { vendor: "No such field" } }, "invalid_state"],
        [{ listCategory: "travel" as never }, "invalid_state"],
      ] as const)
        assert.include(yield* Effect.flip(edit(patch)), { reason }, JSON.stringify(patch));
      // The picker offers only what would be accepted.
      const offered = yield* OwnerMoney.files(people, { orgId });
      assert.deepStrictEqual(
        offered.files.map((file) => file.name),
        ["bill.pdf"],
      );
      assert.lengthOf((yield* OwnerMoney.files(people, { orgId, text: "BILL" })).files, 1);
      assert.lengthOf((yield* OwnerMoney.files(people, { orgId, text: "payroll" })).files, 0);
      // A teammate who joined after the bill was sent is never offered it; the owner still is.
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', ${at})`;
      yield* scopesNamed(orgId);
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, role, joined_at, joined_seq)
        VALUES ('lead-chat-teammate', ${orgId}, 'lead-chat', 'person', 'teammate', 'member', ${at}, 4)`;
      yield* turn(5, "The new bill", ["later.pdf"]);
      const names = (personId: string) =>
        OwnerMoney.readableFiles(orgId, personId, {}).pipe(
          Effect.map((page) => page.files.map((file) => file.name).toSorted()),
        );
      assert.deepStrictEqual(yield* names("teammate"), ["later.pdf"]);
      assert.deepStrictEqual(yield* names(ownerId), ["bill.pdf", "later.pdf"]);
      const allFiles = yield* OwnerMoney.files(people, { orgId });
      const firstFile = yield* OwnerMoney.files(people, { orgId, limit: 1 });
      assert.deepStrictEqual(firstFile, { files: allFiles.files.slice(0, 1), nextCursor: "o:1" });
      assert.deepStrictEqual(yield* OwnerMoney.files(people, { orgId, limit: 1, cursor: "o:1" }), {
        files: allFiles.files.slice(1),
        nextCursor: null,
      });

      const cleared = yield* edit({ listCategory: null, fields: { bill: null, mode: null } });
      assert.deepStrictEqual(
        [cleared.listCategory, cleared.files, cleared.fields?.mode, cleared.fields?.reference],
        [undefined, undefined, undefined, "Q3 lease"],
      );
      // Work's own entries have no details of this kind.
      const task = yield* OwnerWork.create(people, {
        orgId,
        title: "A task",
        clientRequestId: "t",
      });
      assert.include(
        yield* Effect.flip(
          OwnerWork.update(people, {
            orgId,
            key: task.key,
            rev: task.rev,
            fields: { reference: "x" },
          }),
        ),
        { reason: "invalid_state" },
      );
    }).pipe(Effect.provide(layer)),
  );

  const correctionFixture = Effect.fn("Test.correctionFixture")(function* (paidOn = "2026-11-05") {
    yield* seed;
    yield* defined(1, { template: "invoices" });
    const sourceEventId = yield* turn(3, "Invoice Juniper Cold Chain and Tidewater Freight");
    yield* LeadWork.create(scope, {
      sourceEventId,
      records: ["Juniper Cold Chain", "Tidewater Freight"].map((title) => ({
        list: "clients",
        title,
      })),
    });
    yield* LeadWork.create(scope, {
      sourceEventId,
      records: ["Original", "Target", "Other client", "Draft"].map((title, i) => ({
        list: "invoices",
        title,
        client: i === 2 ? "Tidewater Freight" : "Juniper Cold Chain",
        amount: i === 0 ? "100k" : "90k",
        date: i === 3 ? "2026-10-02" : "2026-10-01",
      })),
    });
    yield* issueAll("INV-1", "INV-2", "INV-3");
    const first = yield* agentPaid(scope, orgId, ownerId, {
      sourceEventId,
      key: "INV-1",
      amount: "90k",
      withheld: "10k",
      received: "USD 1000",
      paidOn,
      note: "Invented wire",
    });
    const paymentId = first.paymentId ?? assert.fail("expected a cash payment");
    const records = yield* AvalonRecords.AvalonRecords;
    const read = Effect.fn("Test.correctionInvoice")(function* (key = "INV-1") {
      return yield* records.detail((yield* records.get(orgId, key))!);
    });
    const call = (patch: Partial<Parameters<typeof LeadMoney.payment>[1]>) =>
      LeadMoney.payment(scope, { sourceEventId, key: "INV-1", void: paymentId, ...patch });
    const draw = (patch: Parameters<typeof call>[0]) =>
      call(patch).pipe(
        Effect.map((one) =>
          "status" in one && one.status === "proposed" ? one : assert.fail("expected a card"),
        ),
      );
    return { first: { ...first, paymentId }, read, call, draw, records };
  });

  it.effect("correct a recorded amount and day on one owner card", () =>
    Effect.gen(function* () {
      const { first, draw, read } = yield* correctionFixture();
      const before = yield* read();
      const number = before.fields?.number;
      const again = { amount: "80k", paidOn: "2026-10-27" };
      const drawn = yield* draw(again);
      assert.deepStrictEqual(yield* draw(again), drawn);
      assert.deepStrictEqual(yield* read(), before);
      const sql = yield* SqlClient.SqlClient;
      const cards = yield* sql<{ state: string }>`SELECT w.state_json AS state
        FROM avalon_widgets w JOIN avalon_receipt_proposals p ON p.widget_id = w.widget_id
        WHERE p.proposal_id = ${drawn.proposal}`;
      assert.lengthOf(cards, 1);
      const state = JSON.parse(cards[0]!.state);
      assert.strictEqual(state.question, "Correct this payment from Juniper Cold Chain?");
      assert.deepStrictEqual(
        state.options.map((one: { label: string }) => one.label),
        ["Confirm", "Cancel"],
      );
      assert.deepStrictEqual(drawn.shown, [
        `Recorded: ₹90,000.00 on Thu, 5 Nov 2026, on ${number}.`,
        "Correct to: ₹80,000.00 on Tue, 27 Oct 2026.",
        "This fixes what was recorded. If money was sent back to Juniper Cold Chain, that is a refund, not this.",
        "The tax withheld on it stays as it is.",
        "October's and November's money received change with it.",
      ]);
      assert.strictEqual(
        drawn.next,
        "Nothing is changed yet. Avalon Flow put the correction to the owner on one card. Say in one short line that it is there to check and confirm; the payment stays as it is until then.",
      );
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('zoya', ${orgId}, 'zoya', 'Zoya', ${at})`;
      yield* scopesNamed(orgId);
      const tap = (personId: string) => agentPaymentTap(orgId, personId, drawn.proposal);
      // What Confirm ran is on the governed record once, sealed over the proposal it showed.
      const [proposal] = yield* sql<{ widgetId: string; json: string; snapshot: string }>`SELECT
          widget_id AS "widgetId", request_json AS json, snapshot_json AS snapshot
        FROM avalon_receipt_proposals WHERE proposal_id = ${drawn.proposal}`;
      const governed = sql<{ status: string; tappedBy: string; via: string; args: string }>`SELECT
          status, tapped_by AS "tappedBy", via, args_json AS args FROM avalon_operations
        WHERE org_id = ${orgId} AND operation = 'money.confirm'
          AND target = ${proposal!.widgetId}`;
      const refusal = {
        reason: "not_allowed",
        message: "Only an owner, or a teammate who keeps the books, confirms money received.",
      };
      assert.include(yield* Effect.flip(tap("zoya")), refusal);
      // Keeping the books opens it to a reader of its chat while every teammate reading it does.
      yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
        VALUES (${orgId}, 'zoya', 'books', ${ownerId}, 0)`;
      assert.include(yield* Effect.flip(tap("zoya")), refusal);
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('arjun', ${orgId}, 'arjun', 'Arjun', ${at})`;
      for (const person of ["zoya", "arjun"])
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, role, joined_at) VALUES (${`lead-chat-${person}`}, ${orgId}, 'lead-chat',
            'person', ${person}, 'member', ${at})`;
      const card = AvalonWidgetId.make(proposal!.widgetId);
      assert.isFalse(yield* booksReceiptCard(orgId, AvalonPersonId.make("zoya"), card));
      assert.include(yield* Effect.flip(tap("zoya")), refusal);
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE member_id = 'lead-chat-arjun'`;
      assert.isTrue(yield* booksReceiptCard(orgId, AvalonPersonId.make("zoya"), card));
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE member_id = 'lead-chat-zoya'`;
      assert.deepStrictEqual(yield* read(), before);
      assert.deepStrictEqual(yield* governed, []);
      const tapped = yield* tap(ownerId);
      if (tapped?._tag !== "corrected") return assert.fail("expected a correction");
      const [ran, ...more] = yield* governed;
      assert.deepStrictEqual(more, []);
      assert.deepInclude(ran, {
        status: "ok",
        tappedBy: ownerId,
        via: `card:${proposal!.widgetId}`,
      });
      assert.deepStrictEqual(JSON.parse(ran!.args), {
        payloadHash: yield* payloadHashOf({
          proposalId: drawn.proposal,
          request: JSON.parse(proposal!.json),
          snapshot: JSON.parse(proposal!.snapshot),
        }),
      });
      assert.deepStrictEqual(tapped.outcome, {
        title: "Corrected",
        text: `Corrected: ₹80,000.00 on Tue, 27 Oct 2026, on ${number}.`,
      });
      const after = yield* read();
      assert.lengthOf(after.payments!, 3);
      assert.isNotNull(after.payments!.find((one) => one.paymentId === first.paymentId)!.voidedAt);
      assert.deepInclude(
        after.payments!.find((one) => one.paymentId === tapped.paymentId),
        {
          corrects: first.paymentId,
          amount: { minor: 8_000_000, currency: "INR" },
          received: { minor: 100_000, currency: "USD" },
          rate: "0.012500",
          paidOn: "2026-10-27",
          note: "Invented wire",
          voidedAt: null,
        },
      );
      assert.deepStrictEqual(
        after.payments!.find((one) => one.paymentId === first.tdsPaymentId),
        before.payments!.find((one) => one.paymentId === first.tdsPaymentId),
      );
      assert.include(yield* Effect.flip(tap(ownerId)), { reason: "widget_changed" });
      assert.deepStrictEqual(yield* read(), after);
      const tds = yield* draw({
        void: first.tdsPaymentId ?? assert.fail("expected tax withheld"),
        withheld: "5k",
      });
      assert.strictEqual(tds.shown[1], "Correct to: ₹5,000.00.");
      // A stale Confirm, then a Cancel, run nothing, so neither is on the record.
      yield* sql`UPDATE avalon_receipt_proposals SET snapshot_json = '{}'
        WHERE proposal_id = ${tds.proposal}`;
      assert.include(yield* Effect.flip(agentPaymentTap(orgId, ownerId, tds.proposal)), {
        reason: "conflict",
      });
      yield* agentPaymentTap(orgId, ownerId, tds.proposal, false);
      // Nor did the replayed Confirm above.
      assert.lengthOf(yield* governed, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([
    {
      paidOn: "2026-10-05",
      patch: { amount: "80k" },
      expected: ["October's money received changes with it."],
    },
    {
      paidOn: "2026-09-05",
      patch: { paidOn: "2026-10-05" },
      expected: ["September's and October's money received change with it."],
    },
    { paidOn: "2026-11-05", patch: { paidOn: "2026-11-06" }, expected: [] },
  ] as const)(
    "names the changed months for a correction from $paidOn",
    ({ paidOn, patch, expected }) =>
      Effect.gen(function* () {
        const { draw } = yield* correctionFixture(paidOn);
        const drawn = yield* draw(patch);
        assert.deepStrictEqual(
          drawn.shown.filter((line) => line.includes("money received change")),
          [...expected],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("move a correction to an issued invoice for the same client", () =>
    Effect.gen(function* () {
      const { first, draw, read } = yield* correctionFixture();
      const from = yield* read();
      const to = yield* read("INV-2");
      const drawn = yield* draw({ key: to.key, note: "Corrected invoice" });
      assert.deepStrictEqual(drawn.shown, [
        `Recorded: ₹90,000.00 on Thu, 5 Nov 2026, on ${from.fields?.number}.`,
        `Correct to: ${to.fields?.number}.`,
        `${from.fields?.number} will show ₹90,000.00 owed again; ${to.fields?.number} will be settled.`,
        "The tax withheld on it stays as it is.",
      ]);
      const tapped = yield* agentPaymentTap(orgId, ownerId, drawn.proposal);
      assert.strictEqual(
        tapped?.outcome.text,
        `Corrected: ₹90,000.00 on Thu, 5 Nov 2026, on ${to.fields?.number}.`,
      );
      const afterFrom = yield* read();
      const afterTo = yield* read("INV-2");
      assert.deepStrictEqual([afterFrom.state, afterTo.state], ["waiting", "done"]);
      assert.deepInclude(afterTo.payments?.[0], {
        corrects: first.paymentId,
        note: "Corrected invoice",
        rate: "0.011111",
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "refuse a correction to another client's invoice, a draft or beyond the target balance",
    () =>
      Effect.gen(function* () {
        const { call, read } = yield* correctionFixture();
        const before = yield* read();
        const other = yield* Effect.flip(call({ key: "INV-3" }));
        assert.strictEqual(
          other.message,
          "Nothing was changed: INV-3 is another client's invoice. A payment moves only between one client's invoices.",
        );
        assert.include(yield* Effect.flip(call({ key: "INV-4" })), { reason: "invalid_state" });
        for (const patch of [{ note: "New note" }, { received: "USD 900" }])
          assert.strictEqual(
            (yield* Effect.flip(call(patch))).message,
            "Nothing was changed: change the amount, payment day or invoice to correct it. To take it back, use void alone.",
          );
        assert.strictEqual(
          (yield* Effect.flip(call({ withheld: "5k" }))).message,
          "Nothing was changed: this is a cash payment. Change amount, not withheld.",
        );
        assert.strictEqual(
          (yield* Effect.flip(call({ key: "INV-2", amount: "90,000.01" }))).message,
          "That is more than the ₹90,000.00 still owed on INV-2.",
        );
        assert.deepStrictEqual(yield* read(), before);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("refuse a correction of a payment from a bank credit, split or whole", () =>
    Effect.gen(function* () {
      const { first, call, records } = yield* correctionFixture();
      const bank = yield* ensureBankList(orgId, NOW);
      const { row } = yield* records.create(orgId, system, {
        list: bank.id,
        originKey: "bank:split",
        title: "Juniper Cold Chain bank split",
        owner: { _tag: "person", personId: ownerId },
        amount: { minor: 9_000_000, currency: "INR" },
        fields: { direction: "credit" },
      });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_record_payments SET origin_key = ${`bank-credit:${row.recordId}:split:0`}
        WHERE org_id = ${orgId} AND payment_id = ${first.paymentId}`;
      const message = `That payment is one of several from ${row.key}; undo them together from ${row.key}.`;
      for (const patch of [{}, { amount: "80k" }, { key: "INV-2" }])
        assert.include(yield* Effect.flip(call(patch)), { reason: "invalid_state", message });
      yield* sql`UPDATE avalon_record_payments SET origin_key = ${`bank-credit:${row.recordId}:w1`}
        WHERE org_id = ${orgId} AND payment_id = ${first.paymentId}`;
      const whole =
        "Nothing was changed: this payment came from a bank credit. Take it back with void alone; the credit is then open to record against the right invoice.";
      for (const patch of [{ amount: "80k" }, { key: "INV-2" }])
        assert.include(yield* Effect.flip(call(patch)), {
          reason: "invalid_state",
          message: whole,
        });
      assert.include(yield* call({}), { status: "proposed" });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("refuse a correction if a target balance moved and let the owner cancel", () =>
    Effect.gen(function* () {
      const { draw, read, records } = yield* correctionFixture();
      const before = yield* read();
      const drawn = yield* draw({ key: "INV-2" });
      yield* records.pay(orgId, system, "INV-2", {
        amount: { minor: 100, currency: "INR" },
        paidOn: "2026-11-05",
        originKey: "invented-other-wire",
      });
      const changed = yield* read("INV-2");
      assert.include(yield* Effect.flip(agentPaymentTap(orgId, ownerId, drawn.proposal)), {
        reason: "conflict",
      });
      assert.deepStrictEqual(
        (yield* agentPaymentTap(orgId, ownerId, drawn.proposal, false))?.outcome,
        { title: "Not corrected", text: "You said no, so the payment stays as it was." },
      );
      assert.deepStrictEqual(yield* read(), before);
      assert.deepStrictEqual(yield* read("INV-2"), changed);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("roll back the take-back when the correction cannot record its replacement", () =>
    Effect.gen(function* () {
      const { draw, read } = yield* correctionFixture();
      const before = yield* read();
      const drawn = yield* draw({ amount: "80k" });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TRIGGER refuse_replacement BEFORE INSERT ON avalon_record_payments
        BEGIN SELECT RAISE(ABORT, 'refused'); END`;
      yield* Effect.flip(agentPaymentTap(orgId, ownerId, drawn.proposal));
      assert.deepStrictEqual(yield* read(), before);
      const [proposal] = yield* sql<{ state: string }>`SELECT state FROM avalon_receipt_proposals
        WHERE org_id = ${orgId} AND proposal_id = ${drawn.proposal}`;
      assert.strictEqual(proposal?.state, "open");
      assert.include(drawn.shown, "Correct to: ₹80,000.00.");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("put the same payment to the owner again only once they say it is another", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const asked = yield* turn(3, "Invoice Invented Acme");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [{ list: "clients", title: "Invented Acme" }],
      });
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          {
            list: "invoices",
            title: "Invented retainer",
            client: "Invented Acme",
            amount: "1 lakh",
            date: "2026-10-01",
          },
        ],
      });
      yield* LeadDocuments.issue(scope, {
        sourceEventId: asked,
        entry: AvalonRecordKey.make("INV-1"),
      });
      const number = String((yield* LeadWork.get(scope, { key: "INV-1" })).fields?.number);
      const sql = yield* SqlClient.SqlClient;
      const counts = () =>
        Effect.all([
          sql`SELECT 1 FROM avalon_record_payments WHERE org_id = ${orgId} AND voided_at IS NULL`,
          sql`SELECT 1 FROM avalon_receipt_proposals WHERE org_id = ${orgId}`,
        ]).pipe(Effect.map((rows) => rows.map((one) => one.length)));
      const payment = { key: "INV-1", amount: "40k", withheld: "4k", paidOn: "2026-11-05" };
      yield* agentPaid(scope, orgId, ownerId, {
        sourceEventId: yield* turn(4, "Paid"),
        ...payment,
      });
      assert.deepStrictEqual(yield* counts(), [2, 1]);
      // Relayed again in a later turn: no card, and the agent asks whether it is another.
      const relayed = yield* turn(5, "Acme paid 40k with 4k TDS on the 5th");
      const repeat = yield* LeadMoney.payment(scope, { sourceEventId: relayed, ...payment });
      assert.deepStrictEqual(repeat, {
        status: "already_recorded",
        key: "INV-1",
        next: `Nothing was recorded and no card was drawn: ₹40,000.00 and ₹4,000.00 of tax withheld on Thu, 5 Nov 2026 is already recorded on ${number}. Ask the owner in one line whether this is another payment; only if they say so, call payment_record again with another.`,
        sensitive: true,
      });
      assert.deepStrictEqual(yield* counts(), [2, 1]);
      // Once they say it is, the card says so plainly, and Confirm adds the second one.
      const second = yield* LeadMoney.payment(scope, {
        sourceEventId: relayed,
        ...payment,
        another: true,
      });
      if (!("status" in second) || second.status !== "proposed")
        return assert.fail("expected a card");
      assert.include(
        second.shown,
        "A payment of the same amount on the same day is already recorded on it; Confirm adds a second one.",
      );
      // Its tax counts toward what is settled, not toward the money received.
      assert.include(second.shown, "Already settled on it: ₹44,000.00 of ₹1,00,000.00");
      yield* agentPaid(scope, orgId, ownerId, {
        sourceEventId: relayed,
        ...payment,
        another: true,
      });
      assert.deepStrictEqual(yield* counts(), [4, 2]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("put a payment in another currency to the owner with both amounts and the rate", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const asked = yield* turn(3, "Invoice Harbourline Logistics");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [{ list: "clients", title: "Harbourline Logistics" }],
      });
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          {
            list: "invoices",
            title: "Invented port audit",
            client: "Harbourline Logistics",
            amount: "USD 2,000",
            date: "2026-10-01",
          },
        ],
      });
      yield* LeadDocuments.issue(scope, {
        sourceEventId: asked,
        entry: AvalonRecordKey.make("INV-1"),
      });
      const sql = yield* SqlClient.SqlClient;
      const stored = sql<{ minor: number; currency: string; rate: string | null }>`SELECT
          received_minor AS minor, received_currency AS currency, rate
        FROM avalon_record_payments WHERE org_id = ${orgId} AND voided_at IS NULL`;
      const payment = {
        key: "INV-1",
        amount: "1,000",
        received: "INR 83,500",
        paidOn: "2026-11-05",
      };
      const drawn = yield* LeadMoney.payment(scope, {
        sourceEventId: yield* turn(4, "Harbourline paid INR 83,500 for it"),
        ...payment,
      });
      if (!("status" in drawn) || drawn.status !== "proposed")
        return assert.fail(`expected a card: ${JSON.stringify(drawn)}`);
      assert.include(drawn.shown, "Received: INR 83,500.00 for USD 1,000.00, a rate of 83.50");
      assert.lengthOf(yield* stored, 0);
      yield* agentPaid(scope, orgId, ownerId, {
        sourceEventId: yield* turn(5, "Harbourline paid INR 83,500 for it"),
        ...payment,
      });
      assert.deepStrictEqual(
        (yield* stored).map((row) => ({ ...row })),
        [{ minor: 8_350_000, currency: "INR", rate: "83.500000" }],
      );
      // Relayed again, as the bank card or this one stored it, it is the same payment.
      const relayed = yield* turn(6, "Harbourline paid us on the 5th");
      for (const again of [payment, { key: "INV-1", amount: "1,000", paidOn: "2026-11-05" }])
        assert.include(yield* LeadMoney.payment(scope, { sourceEventId: relayed, ...again }), {
          status: "already_recorded",
        });
      // Another sum received for it is not the payment on record.
      assert.include(
        yield* LeadMoney.payment(scope, {
          sourceEventId: relayed,
          ...payment,
          received: "INR 84,000",
        }),
        { status: "proposed" },
      );
      // The money as it came in, alone, is refused with what to pass instead.
      assert.include(
        yield* LeadMoney.payment(scope, {
          sourceEventId: relayed,
          key: "INV-1",
          amount: "INR 83,500",
          paidOn: "2026-11-06",
        }).pipe(Effect.flip),
        {
          message:
            "INV-1 is in USD; record the payment in USD. For money that came in another currency, pass it as received and what it settles, in USD, as amount. Nothing was recorded.",
        },
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("name who paid from the invoice's bill-to when it has no client record", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const asked = yield* turn(3, "Invoice Tidewater Freight");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          {
            list: "invoices",
            title: "Invented freight audit",
            amount: "1 lakh",
            date: "2026-10-01",
            fields: { billToName: "Tidewater Freight" },
          },
        ],
      });
      yield* LeadDocuments.issue(scope, {
        sourceEventId: asked,
        entry: AvalonRecordKey.make("INV-1"),
      });
      const proposed = yield* LeadMoney.payment(scope, {
        sourceEventId: yield* turn(4, "Tidewater paid 40k"),
        key: "INV-1",
        amount: "40k",
        paidOn: "2026-11-05",
      });
      if (!("status" in proposed) || proposed.status !== "proposed")
        return assert.fail("expected a card");
      assert.strictEqual(proposed.shown[0], "Client: Tidewater Freight");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "refuse before a card what Confirm would refuse, and take tax alone as the owner's form does",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "invoices" });
        const asked = yield* turn(3, "Invoice Invented Acme");
        const made = yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            { list: "clients", title: "Invented Acme" },
            { list: "invoices", title: "Invented retainer", amount: "1 lakh", date: "2026-10-01" },
            { list: "invoices", title: "Invented spare", amount: "500", date: "2026-10-01" },
          ],
        });
        for (const key of ["INV-1", "INV-2"])
          yield* LeadDocuments.issue(scope, {
            sourceEventId: asked,
            entry: AvalonRecordKey.make(key),
          });
        yield* OwnerMoney.voidEntry(people, { orgId, key: "INV-2" });
        const sql = yield* SqlClient.SqlClient;
        const proposals = sql`SELECT 1 FROM avalon_receipt_proposals WHERE org_id = ${orgId}`;
        const said = yield* turn(4, "Acme paid");
        const refusal = (key: string, more: { amount?: string; withheld?: string }) =>
          LeadMoney.payment(scope, {
            sourceEventId: said,
            key,
            paidOn: "2026-11-05",
            ...more,
          }).pipe(
            Effect.flip,
            Effect.map((error) => error.message),
          );
        assert.deepStrictEqual(
          [
            yield* refusal("INV-2", { amount: "100" }),
            yield* refusal(made.records[0]!.key, { amount: "100" }),
            yield* refusal("INV-1", { amount: "0" }),
          ],
          [
            "INV-2 is void; it takes no payments. Nothing was recorded.",
            `${made.records[0]!.key} is not an invoice or in a list paid over time; payments are recorded on those. Nothing was recorded.`,
            "A payment is more than nothing. Nothing was recorded.",
          ],
        );
        assert.lengthOf(yield* proposals, 0);
        // No cash and only the tax the client withheld is the owner's own form's TDS alone.
        const tax = {
          sourceEventId: said,
          key: "INV-1",
          amount: "0",
          withheld: "4k",
          paidOn: "2026-11-05",
        };
        const card = yield* LeadMoney.payment(scope, tax);
        if (!("status" in card) || card.status !== "proposed")
          return assert.fail("expected a card");
        assert.include(card.shown, "Received: nothing in cash");
        yield* agentPaid(scope, orgId, ownerId, tax);
        assert.deepStrictEqual(
          yield* sql`SELECT amount_minor AS minor, withheld FROM avalon_record_payments
            WHERE org_id = ${orgId} AND voided_at IS NULL`,
          [{ minor: 400_000, withheld: 1 }],
        );
        // Asked what it made, the agent is told tax gets no receipt, not to make one.
        const read = yield* Effect.flip(
          LeadDocuments.receipt(scope, { sourceEventId: said, proposal: card.proposal }),
        );
        assert.strictEqual(
          read.message,
          "The owner confirmed this tax the client withheld on its card, so Avalon Flow recorded it. Tax withheld isn't money received, so it gets no receipt.",
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("describe a payment card asked again as it was drawn, and never a closed one", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const asked = yield* turn(3, "Invoice Invented Acme");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          { list: "invoices", title: "Invented retainer", amount: "1 lakh", date: "2026-10-01" },
        ],
      });
      yield* LeadDocuments.issue(scope, {
        sourceEventId: asked,
        entry: AvalonRecordKey.make("INV-1"),
      });
      const said = {
        sourceEventId: yield* turn(4, "Acme paid 200"),
        key: "INV-1",
        amount: "200",
        paidOn: "2026-11-05",
      };
      const first = yield* LeadMoney.payment(scope, said);
      if (!("status" in first) || first.status !== "proposed")
        return assert.fail("expected a card");
      // Money the owner records meanwhile doesn't change what the one card says.
      yield* OwnerMoney.recordPayment(people, {
        orgId,
        key: "INV-1",
        amount: { minor: 10_000, currency: "INR" },
        paidOn: "2026-11-06",
        clientRequestId: "meanwhile",
      });
      const again = yield* LeadMoney.payment(scope, said);
      assert.deepInclude(again, { status: "proposed", shown: first.shown });
      // Closed unanswered, it is not put to the agent as there to confirm.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_widgets SET closed_at = 1 WHERE widget_id = (SELECT widget_id
        FROM avalon_receipt_proposals WHERE proposal_id = ${first.proposal})`;
      const closed = yield* Effect.flip(LeadMoney.payment(scope, said));
      assert.strictEqual(
        closed.message,
        "The owner's card for this payment closed before they answered it, so nothing was recorded. Ask them to record it themselves in Money.",
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("settle an invoice from its balance when the amount is edited", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const asked = yield* turn(3, "Invoice");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          { list: "invoices", title: "Invented retainer", amount: "1 lakh", date: "2026-11-01" },
        ],
      });
      yield* issueAll("INV-1");
      yield* OwnerMoney.recordPayment(people, {
        orgId,
        key: "INV-1",
        amount: { minor: 4_000_000, currency: "INR" },
        paidOn: "2026-11-05",
        clientRequestId: "p1",
      });
      const records = yield* AvalonRecords.AvalonRecords;
      const amount = (minor: number) =>
        Effect.gen(function* () {
          const row = yield* records.get(orgId, "INV-1");
          return yield* OwnerWork.update(people, {
            orgId,
            key: "INV-1",
            rev: row!.rev,
            amount: { minor, currency: "INR" },
          });
        });
      const below = yield* Effect.flip(amount(3_000_000));
      assert.include(below, { reason: "invalid_state" });
      assert.include(below.message, "₹40,000.00");
      // The owner is told what to do in the app's words, not an agent tool's.
      assert.notInclude(below.message, "payment_record");
      assert.deepStrictEqual(
        [(yield* amount(4_000_000)).state, (yield* amount(9_000_000)).state],
        ["done", "waiting"],
      );
      assert.deepStrictEqual(
        (yield* records.detail((yield* records.get(orgId, "INV-1"))!)).balance,
        {
          minor: 5_000_000,
          currency: "INR",
        },
      );
      // The owner's cash and the TDS the client kept settle it together, as one payment form.
      const settled = yield* OwnerMoney.recordPayment(people, {
        orgId,
        key: "INV-1",
        amount: { minor: 4_000_000, currency: "INR" },
        tds: { minor: 1_000_000, currency: "INR" },
        paidOn: "2026-11-06",
        clientRequestId: "p2",
      });
      assert.strictEqual(settled.state, "done");
      assert.deepStrictEqual(
        settled.payments
          ?.map((payment) => `${payment.amount.minor}${payment.withheld === true ? " TDS" : ""}`)
          .toSorted(),
        ["1000000 TDS", "4000000", "4000000"],
      );
      // Each is the owner's own tap, and Avalon can't see a bank it has no statement of.
      assert.deepStrictEqual(
        settled.payments?.map((payment) => payment.source),
        [1, 2, 3].map(() => ({ _tag: "person" as const, personId: ownerId })),
      );
      assert.deepStrictEqual(settled.bankKnown, { through: null });
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "refuse an agent's Paid with money still owed, and its void or restore of a paid-on invoice",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "invoices" });
        const asked = yield* turn(3, "Invoice");
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            { list: "invoices", title: "Invented retainer", amount: "1 lakh", date: "2026-11-01" },
          ],
        });
        yield* issueAll("INV-1");
        yield* OwnerMoney.recordPayment(people, {
          orgId,
          key: "INV-1",
          amount: { minor: 4_000_000, currency: "INR" },
          paidOn: "2026-11-05",
          clientRequestId: "p1",
        });
        const records = yield* AvalonRecords.AvalonRecords;
        const state = () => records.get(orgId, "INV-1").pipe(Effect.map((row) => row!.state));
        const sql = yield* SqlClient.SqlClient;
        // Said after the owner's own writes, so those don't hold the agent back.
        const afterOwner = (event: string) =>
          Effect.gen(function* () {
            yield* sql`UPDATE avalon_events SET received_at = ${(yield* Clock.currentTimeMillis) + 1}
              WHERE event_id = ${event}`;
            return event;
          });
        const said = yield* afterOwner(
          yield* turn(4, "Mark INV-1 paid, and void it if that's easier"),
        );
        const paid = yield* Effect.flip(
          LeadWork.update(scope, { sourceEventId: said, key: "INV-1", state: "done" }),
        );
        assert.strictEqual(
          paid.message,
          "Nothing was changed: INV-1 still has ₹60,000.00 owed. Put money received to the owner with payment_record; their tap on its card marks it Paid.",
        );
        const voidedBy = [
          Effect.flip(
            LeadWork.update(scope, { sourceEventId: said, key: "INV-1", state: "dropped" }),
          ),
          Effect.flip(
            LeadDocuments.issue(scope, { sourceEventId: said, entry: "INV-1", void: true }),
          ),
        ];
        for (const attempt of voidedBy)
          assert.strictEqual(
            (yield* attempt).message,
            "Nothing was changed: INV-1 has money received on it, so it can't be voided while that payment stands. The owner takes the payment back first, or makes a credit note for what is still owed, on the invoice in Money.",
          );
        assert.strictEqual(yield* state(), "waiting");
        yield* OwnerMoney.recordPayment(people, {
          orgId,
          key: "INV-1",
          amount: { minor: 6_000_000, currency: "INR" },
          paidOn: "2026-11-06",
          clientRequestId: "p2",
        });
        assert.strictEqual(yield* state(), "done");
        const reopen = yield* afterOwner(yield* turn(6, "Put INV-1 back to issued"));
        const refusal =
          "Nothing was changed: INV-1 is Paid and its payments still count. To reopen it, take the payment back with payment_record void; the owner's tap on that card reopens it.";
        const reopened = yield* Effect.flip(
          LeadWork.update(scope, { sourceEventId: reopen, key: "INV-1", state: "waiting" }),
        );
        assert.strictEqual(reopened.message, refusal);
        const drafted = yield* Effect.flip(
          LeadWork.update(scope, {
            sourceEventId: reopen,
            key: "INV-1",
            amount: "110,000",
            state: "open",
          }),
        );
        assert.strictEqual(drafted.message, refusal);
        assert.strictEqual(yield* state(), "done");
        // Nor does the owner's status menu; one an earlier release voided, no agent brings back.
        const row = yield* records.get(orgId, "INV-1");
        const byOwner = yield* Effect.flip(
          OwnerWork.update(people, { orgId, key: "INV-1", rev: row!.rev, state: "dropped" }),
        );
        assert.match(byOwner.message, /take the payment back first/i);
        yield* sql`UPDATE avalon_records SET state = 'dropped' WHERE record_id = ${row!.recordId}`;
        const back = yield* afterOwner(yield* turn(7, "Unvoid INV-1"));
        const restored = yield* Effect.flip(
          LeadDocuments.issue(scope, { sourceEventId: back, entry: "INV-1", unvoid: true }),
        );
        assert.match(restored.message, /^Nothing was changed: INV-1 has payments recorded on it/);
        assert.strictEqual(yield* state(), "dropped");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "refuse an agent's keep of its own suggested expense, naming where the owner keeps it",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "expenses" });
        const sourceEventId = yield* turn(3, "Note the estimated travel expense");
        const made = yield* LeadWork.create(scope, {
          sourceEventId,
          records: [
            { list: "expenses", title: "Invented train fare", amount: "700", suggested: true },
          ],
        });
        const key = made.records[0]!.key;
        const refused = yield* Effect.flip(
          LeadWork.update(scope, { sourceEventId, key, confirmed: true }),
        );
        assert.strictEqual(
          refused.message,
          "Nothing was changed: an agent doesn't keep a suggested expense. The owner or a co-owner keeps it in Money → Bills added → Keep.",
        );
        const records = yield* AvalonRecords.AvalonRecords;
        assert.strictEqual((yield* records.get(orgId, key))?.confirmed, 0);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("sends only list definition features the caller accepts", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "expenses" });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_registers SET definition_json = json_set(definition_json,
        '$.fields', json(${JSON.stringify([
          { key: "count", label: "Count", type: "number", sensitive: false },
          { key: "checked", label: "Checked", type: "yesno", sensitive: false },
          {
            key: "shelf",
            label: "Shelf",
            type: "link",
            link: "list",
            linkList: "shelves",
            sensitive: false,
          },
          { key: "client", label: "Client", type: "link", link: "clients", sensitive: false },
          { key: "reviewOn", label: "Review on", type: "date", sensitive: false },
        ])}), '$.remindOn', 'reviewOn', '$.check', json('{"field":"count","below":2}'))
        WHERE org_id = ${orgId} AND register_id = 'expenses'`;
      yield* scopesNamed(orgId);
      const read = (accept?: ReadonlyArray<string>) =>
        OwnerMoney.lists(people, { orgId, accept }).pipe(
          Effect.map(({ lists }) => lists.find(({ list }) => list === "expenses")),
        );

      const legacy = yield* read();
      assert.deepStrictEqual(
        legacy?.fields.map(({ type }) => type),
        ["text", "text", "link", "date"],
      );
      // A client built before number and yes/no reads the definition, each value as text.
      const previous = Schema.decodeUnknownEffect(
        Schema.Struct({
          ...AvalonListDefinition.fields,
          fields: Schema.Array(
            Schema.Struct({
              ...AvalonListField.fields,
              type: AvalonWritableListFieldType,
              link: Schema.optional(Schema.Literals(["clients", "projects"])),
            }),
          ),
        }),
      );
      yield* previous(legacy);
      assert.strictEqual(legacy?.fields.find(({ key }) => key === "client")?.link, "clients");
      assert.notProperty(legacy, "remindOn");
      assert.notProperty(legacy, "check");

      const partial = yield* read(["number"]);
      assert.deepStrictEqual(
        partial?.fields.map(({ type }) => type),
        ["number", "text", "link", "date"],
      );

      const current = yield* read(["number", "yesno", "list", "remindOn", "check"]);
      assert.include(yield* Effect.flip(previous(current)), { _tag: "SchemaError" });
      assert.deepStrictEqual(
        current?.fields.map(({ type }) => type),
        ["number", "yesno", "link", "link", "date"],
      );
      assert.include(
        current?.fields.find(({ key }) => key === "shelf"),
        { link: "list", linkList: "shelves" },
      );
      assert.strictEqual(current?.remindOn, "reviewOn");
      assert.deepStrictEqual(current?.check, { field: "count", below: 2 });
      const def = (yield* listDef(orgId, "expenses"))!;
      const unexpected = () => Effect.die("A read-only field must not reach a resolver");
      const typed = { who: unexpected, ref: unexpected, files: unexpected };
      // A number and a yes or no are stored as their plain words, so an old client shows text.
      assert.deepStrictEqual(yield* typedFields(def, { count: "1,200.50", checked: "No" }, typed), {
        count: "1200.5",
        checked: "no",
      });
      assert.deepStrictEqual(yield* typedFields(def, { count: "-3", checked: "true" }, typed), {
        count: "-3",
        checked: "yes",
      });
      assert.isUndefined(checkFields(def, { count: "1200.5", checked: "no" }));
      for (const [fields, message] of [
        [{ count: "forty" }, "Count takes a number, such as 12 or 3.5."],
        [{ checked: "maybe" }, "Checked takes yes or no."],
        [{ shelf: "SH-1" }, "Shelf takes a client's key or name."],
      ] as const) {
        assert.include(checkFields(def, fields), { reason: "invalid_state", message });
        assert.include(yield* Effect.flip(typedFields(def, fields, typed)), { message });
      }
      assert.include(checkFields(def, { checked: "No" }), { message: "Checked takes yes or no." });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("give agents a list's numbers and yes or no as typed values, and refuse others", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, {
        name: "Stock",
        fields: [
          { label: "On hand", type: "number" },
          { label: "Reorder point", type: "number" },
          { label: "Active", type: "yesno" },
        ],
      });
      const asked = yield* turn(3, "Blue mugs: 3 on hand, reorder at 10");
      const refused = yield* Effect.flip(
        LeadWork.create(scope, {
          sourceEventId: asked,
          records: [{ list: "stock", title: "Blue mugs", fields: { onHand: "a few" } }],
        }),
      );
      assert.include(refused.message, "On hand takes a number, such as 12 or 3.5.");
      const input = {
        sourceEventId: asked,
        records: [
          {
            list: "stock",
            title: "Blue mugs",
            fields: { onHand: 1.5, reorderPoint: "10", active: "yes" },
          },
        ],
      };
      yield* LeadWork.create(scope, yield* decodeCreateInput(input));
      const [row] = (yield* LeadWork.query(scope, { list: "stock" })).records;
      assert.deepStrictEqual(row?.fields, { onHand: 1.5, reorderPoint: 10, active: true });
      const records = yield* AvalonRecords.AvalonRecords;
      const stored = yield* records.get(orgId, row!.key);
      assert.include(stored!.fieldsJson, '"onHand":"1.5"');
      const ownerEdit = OwnerWork.update(people, {
        orgId,
        key: row!.key,
        rev: stored!.rev,
        fields: { onHand: "three" },
      });
      assert.include(yield* Effect.flip(ownerEdit), {
        message: "On hand takes a number, such as 12 or 3.5.",
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("pay any list over time once its definition says so, and only then", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "expenses" });
      yield* defined(3, { template: "invoices" });
      const asked = yield* turn(5, "Rent is due");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          { list: "expenses", title: "Invented rent", amount: "1 lakh", state: "open" },
          { list: "expenses", title: "Invented taxi", amount: "500", date: "2026-11-10" },
        ],
      });
      const pay = (minor: number, id: string) =>
        OwnerMoney.recordPayment(people, {
          orgId,
          key: "EXP-1",
          amount: { minor, currency: "INR" },
          paidOn: "2026-11-05",
          clientRequestId: id,
        });
      const totals = OwnerWork.list(people, { orgId, list: "expenses", totalsBy: "none" }).pipe(
        Effect.map((page) => page.totals),
      );
      // Without the flag a list is as it was: no payments, no balance, no "still owed".
      assert.include(yield* Effect.flip(pay(4_000_000, "a")), { reason: "invalid_state" });
      assert.strictEqual((yield* totals)?.owed, undefined);
      const lists = () =>
        OwnerMoney.lists(people, { orgId }).pipe(
          Effect.map((all) => all.lists.find((one) => one.list === "expenses")!),
        );
      assert.strictEqual((yield* lists()).payments, undefined);
      const flagged = yield* OwnerMoney.updateList(people, {
        orgId,
        list: "expenses",
        rev: (yield* lists()).rev,
        payments: true,
      });
      assert.strictEqual(flagged.payments, true);

      yield* OwnerWork.confirm(people, { orgId, key: "EXP-1", rev: 1 });
      const part = yield* pay(4_000_000, "a");
      assert.deepStrictEqual(
        [part.state, part.balance, part.payments?.length],
        ["open", { minor: 6_000_000, currency: "INR" }, 1],
      );
      assert.deepStrictEqual(
        [(yield* totals)?.total, (yield* totals)?.owed],
        [inr(10_050_000), inr(6_000_000)],
      );
      const full = yield* pay(6_000_000, "b");
      assert.deepStrictEqual([full.state, full.balance?.minor], ["done", 0]);
      // Taken back, it is owed again in the state this list has for that.
      const back = yield* OwnerMoney.voidPayment(people, {
        orgId,
        key: "EXP-1",
        paymentId: part.payments![0]!.paymentId,
      });
      assert.deepStrictEqual([back.state, back.balance?.minor], ["open", 4_000_000]);
      // Its request again can't stand for the payment taken back.
      assert.include(yield* Effect.flip(pay(4_000_000, "a")), { reason: "conflict" });
      // Nor can a lead's create again stand for the entry the owner dropped.
      const taxi = { list: "expenses", title: "Invented taxi", amount: "500", date: "2026-11-10" };
      const records = yield* AvalonRecords.AvalonRecords;
      yield* records.update(orgId, system, "EXP-2", { state: "dropped" });
      const recreated = yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          { list: "expenses", title: "Invented rent", amount: "1 lakh", state: "open" },
          taxi,
        ],
      }).pipe(Effect.flip);
      assert.include(recreated, { reason: "conflict" });
      // Money paid out never counts as money received.
      assert.deepStrictEqual((yield* OwnerMoney.money(people, { orgId })).received.thisMonth, []);
      // The way out is refused while a payment still counts, and Invoices never lose theirs.
      const off = (list: string, rev: number) =>
        OwnerMoney.updateList(people, { orgId, list, rev, payments: false });
      assert.include(yield* Effect.flip(off("expenses", flagged.rev)), { reason: "invalid_state" });
      const invoices = (yield* OwnerMoney.lists(people, { orgId })).lists.find(
        (one) => one.list === "invoices",
      )!;
      assert.strictEqual(invoices.payments, true);
      assert.include(yield* Effect.flip(off("invoices", invoices.rev)), {
        reason: "invalid_state",
      });
      yield* OwnerMoney.voidPayment(people, {
        orgId,
        key: "EXP-1",
        paymentId: full.payments!.find((one) => one.voidedAt === null)!.paymentId,
      });
      assert.strictEqual((yield* off("expenses", flagged.rev)).payments, undefined);
      assert.strictEqual((yield* totals)?.owed, undefined);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("count every unpaid entry not yet closed as owed, whatever it is called", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, {
        name: "Jobs",
        prefix: "JOB",
        amount: true,
        states: ["open", "doing", "done", "dropped"],
        fields: [{ label: "Site\tcode", type: "text" }],
      });
      const lists = yield* OwnerMoney.lists(people, { orgId });
      const jobs = lists.lists.find((one) => one.list === "jobs")!;
      // A label is one line, however a lead wrote it.
      assert.strictEqual(jobs.fields.find((one) => one.key === "siteCode")?.label, "Site code");
      assert.strictEqual(jobs.noun, "job");
      const work = lists.lists.find((one) => one.list === "work")!;
      assert.strictEqual(work.noun, "task");
      assert.deepStrictEqual(
        work.fields.map((one) => [one.key, one.label]),
        [
          ["milestone", "Milestone"],
          ["size", "Size"],
          ["attendees", "Attendees"],
          ["where", "Where"],
          ["from", "Where it was promised"],
          ["alsoOn", "With"],
          ["promisedTo", "Promised to"],
        ],
      );
      const projects = lists.lists.find((one) => one.list === "projects")!;
      assert.strictEqual(projects.noun, "project");
      assert.strictEqual(
        projects.fields.find((one) => one.key === "billableHours")?.label,
        "Billable hours",
      );
      const clients = lists.lists.find((one) => one.list === "clients")!;
      assert.strictEqual(clients.noun, "client");
      assert.strictEqual(clients.fields.find((one) => one.key === "gstin")?.label, "Tax number");
      const contacts = lists.lists.find((one) => one.list === "contacts")!;
      assert.strictEqual(contacts.noun, "contact");
      assert.deepStrictEqual(
        contacts.fields.map((one) => one.key),
        ["role", "email", "phone", "tags", "billing"],
      );
      yield* OwnerMoney.updateList(people, { orgId, list: "jobs", rev: jobs.rev, payments: true });
      const asked = yield* turn(3, "A job under way");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [{ list: "jobs", title: "Invented fit-out", amount: "100", state: "doing" }],
      });
      const page = yield* OwnerWork.list(people, { orgId, list: "jobs", totalsBy: "none" });
      assert.deepStrictEqual(page.totals?.owed, inr(10_000));
      yield* defined(9, { template: "expenses" });
      const records = yield* AvalonRecords.AvalonRecords;
      const bill = (
        title: string,
        state: "open" | "done",
        currency: string,
        minor: number,
        due: string,
        kept: boolean,
        fields = {},
      ) =>
        records.create(
          orgId,
          { actor: { _tag: "system" }, via: "import" },
          {
            list: "expenses",
            title,
            state,
            owner: { _tag: "person", personId: ownerId },
            amount: { minor, currency },
            dateAt: Date.parse(`${due}T12:00:00Z`),
            originKey: title,
            confirmed: kept,
            fields,
          },
        );
      assert.notProperty(yield* moneySummary(orgId, NOW, AVALON_OWNER_LEVEL), "toPay");
      const sql = yield* SqlClient.SqlClient;
      const teammate = AvalonPersonId.make("zoya");
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
        sees_money) VALUES (${teammate}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member', 1),
        ('meera', ${orgId}, 'meera', 'Meera', ${at}, 'owner', 1)`;
      yield* scopesNamed(orgId);
      const { row: shared } = yield* bill(
        "Acme Hosting",
        "open",
        "USD",
        450_00,
        "2026-11-14",
        true,
      );
      yield* records.update(orgId, { actor: people[0]!, via: "owner" }, shared.key, { team: true });
      yield* bill("Invented partner-funded bill", "open", "INR", 600_00, "2026-11-14", true, {
        fundedBy: "person:meera",
      });
      const { row: late } = yield* bill(
        "Invented late bill",
        "open",
        "INR",
        1_000_00,
        "2026-11-11",
        true,
      );
      yield* OwnerMoney.updateList(people, {
        orgId,
        list: "expenses",
        rev: (yield* listDef(orgId, "expenses"))!.rev,
        payments: true,
      });
      yield* OwnerMoney.recordPayment(people, {
        orgId,
        key: late.key,
        amount: { minor: 750_00, currency: "INR" },
        paidOn: "2026-11-11",
        clientRequestId: "part of the late bill",
      });
      yield* bill("Invented future bill", "open", "USD", 200_00, "2026-11-19", true);
      yield* bill("Invented suggested bill", "open", "INR", 750_00, "2026-11-14", false);
      yield* bill("Invented paid bill", "done", "INR", 200_00, "2026-11-11", true);
      const summary = yield* moneySummary(orgId, NOW, AVALON_OWNER_LEVEL);
      assert.deepStrictEqual(summary.toPay, {
        total: [...inr(250_00), { currency: "USD", minor: 650_00 }],
        dueSoon: [...inr(250_00), { currency: "USD", minor: 450_00 }],
        bills: 3,
        dueSoonBills: 2,
        lateBills: 1,
      });
      // The outlook counts the same bills, and Meera's once: as owed to her, never as a bill too.
      const ahead = yield* outlook(orgId, NOW);
      assert.deepStrictEqual(
        [...ahead.overdueOut, ...ahead.dueOut].map((one) => [one.title, one.money.minor]),
        [
          ["Invented late bill", 250_00],
          ["Acme Hosting", 450_00],
          ["Invented future bill", 200_00],
        ],
      );
      assert.deepStrictEqual(
        ahead.partners.map((one) => [one.name, one.owed]),
        [["Meera", inr(600_00)]],
      );
      assert.deepStrictEqual(ahead.windows[0]!.expectedOut, [
        ...inr(850_00),
        { currency: "USD", minor: 650_00 },
      ]);
      const scoped = yield* moneySummary(orgId, NOW, viewerOfPeople([teammate]));
      assert.deepStrictEqual(scoped.toPay, {
        total: [{ currency: "USD", minor: 450_00 }],
        dueSoon: [{ currency: "USD", minor: 450_00 }],
        bills: 1,
        dueSoonBills: 1,
        lateBills: 0,
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "count no suggestion in a figure, and keep each as work, a date and a row to keep",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('mate', ${orgId}, 'mate', 'Mate', ${at}, 'member')`;
        yield* scopesNamed(orgId);
        yield* defined(1, { template: "invoices" });
        yield* defined(3, { template: "expenses" });
        yield* defined(5, { template: "dates" });
        const asked = yield* turn(7, "The books");
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [{ list: "clients", title: "Invented Acme" }],
        });
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            { list: "expenses", title: "Invented flight", amount: "9,000", category: "travel" },
            {
              list: "expenses",
              title: "Invented guessed hotel",
              amount: "40,000",
              category: "travel",
              suggested: true,
            },
            {
              list: "invoices",
              title: "Invented guessed invoice",
              client: "Invented Acme",
              amount: "50,000",
              date: "2026-11-12",
              due: "2026-11-20",
              suggested: true,
            },
            { title: "Invented guessed follow-up", due: "2026-11-10", suggested: true },
            { title: "Invented kept review", due: "2026-11-25" },
            {
              list: "dates",
              title: "Invented guessed filing",
              due: "2026-11-20",
              amount: "1,200",
              suggested: true,
            },
            {
              list: "projects",
              title: "Invented guessed project",
              client: "Invented Acme",
              value: "6 lakh",
              suggested: true,
            },
          ],
        });
        yield* OwnerMoneyAnswers.setBudget(people, {
          orgId,
          category: "travel",
          project: null,
          currency: "INR",
          limitMinor: 2_000_000,
          clientRequestId: "travel",
        });
        const summary = yield* OwnerMoney.money(people, { orgId });
        const section = moneySection(summary, "Asia/Kolkata");
        const view = outlookAnswer(yield* outlook(orgId, NOW));
        assert.deepStrictEqual(
          {
            spent: summary.spent.thisMonth.total,
            topSpend: section?.topSpendThisMonth,
            budget: (yield* OwnerMoneyAnswers.budgets(people, { orgId })).budgets[0]?.spent,
            comingIn: view.comingIn,
            stillToInvoice: yield* ownerLevelStillToInvoice(orgId),
            owed: summary.owed.invoices,
          },
          {
            spent: inr(900_000),
            topSpend: [{ category: "travel", spent: "₹9,000.00" }],
            budget: { minor: 900_000, currency: "INR" },
            comingIn: [],
            stillToInvoice: [],
            owed: 0,
          },
        );
        // A teammate's summary has no suggestions to keep; the owner's names each one.
        const mate = viewerOfPeople([AvalonPersonId.make("mate")]);
        assert.notProperty(yield* moneySummary(orgId, NOW, mate), "suggested");
        assert.deepStrictEqual(
          [
            (summary.suggested ?? []).map((one) => one.record.key).toSorted(),
            summary.suggestedLists,
          ],
          [
            ["DT-1", "EXP-2", "INV-1"],
            [
              { list: "dates", listName: "Dates", count: 1 },
              { list: "expenses", listName: "Expenses", count: 1 },
              { list: "invoices", listName: "Invoices", count: 1 },
            ],
          ],
        );
        // As work and a date it is still there, late as any deadline is.
        const window = { from: Date.parse("2026-11-01"), to: Date.parse("2026-11-30") };
        const agenda = yield* datesView(orgId, { ...window, viewer: AVALON_OWNER_LEVEL }, NOW);
        const tasks = yield* OwnerWork.list(people, { orgId });
        assert.deepStrictEqual(
          [
            [...new Set(agenda.rows.map((one) => one.record.key))].toSorted(),
            tasks.records.filter((one) => one.late && one.confirmed).map((one) => one.key),
          ],
          [["DT-1", "INV-1", "W-1", "W-2"], ["W-1"]],
        );
        // Its day there is no issue day; Money's coming-up count is of kept entries' dates only.
        assert.deepStrictEqual(
          agenda.rows.filter((one) => one.record.key === "INV-1").map((one) => one.label),
          ["Date", "Due"],
        );
        // People's Money reads money's dates alone: no task, and no invoice still a draft.
        const peoples = yield* OwnerMoney.dates(people, {
          orgId,
          from: "2026-11-01T00:00:00.000Z",
          to: "2026-11-30T00:00:00.000Z",
        });
        assert.deepStrictEqual(
          [peoples.total, peoples.rows.map((one) => one.record.key)],
          [1, ["DT-1"]],
        );
        const told = yield* LeadMoney.datesQuery(scope, {
          from: "2026-11-01",
          to: "2026-11-29",
        });
        assert.deepStrictEqual(
          told.dates
            .filter((one) => one.key === "INV-1")
            .map((one) => [one.date, one.due, one.issued, one.state]),
          [
            [
              "2026-11-12",
              "2026-11-20",
              undefined,
              "Suggested invoice, not kept: nobody has kept it yet, so it can't be issued, sent, paid or receipted. The owner or a co-owner keeps it with Keep on its page; call it a suggestion until then.",
            ],
          ],
        );
        // An agent's summary still reads every date ahead; people's Money, money's alone.
        const told30 = yield* moneySummary(orgId, NOW, AVALON_OWNER_LEVEL);
        assert.deepStrictEqual(
          [
            [told30.upcomingTotal, told30.upcoming.map((one) => one.record.key)],
            [summary.upcomingTotal, summary.upcoming.map((one) => one.record.key)],
          ],
          [
            [1, ["W-2"]],
            [0, []],
          ],
        );
        // Past Money's newest 20, the rest open as a list; a paid one keeps its Keep.
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: Array.from({ length: 21 }, (_, at) => ({
            list: "expenses",
            title: `Invented guessed taxi ${at + 1}`,
            amount: `${at + 1}00`,
            suggested: true as const,
          })),
        });
        const more = yield* OwnerMoney.money(people, { orgId });
        const rest = yield* OwnerWork.list(people, {
          orgId,
          list: "expenses",
          kept: false,
          limit: 50,
        });
        const oldest = rest.records.find((one) => one.key === "EXP-2")!;
        assert.deepStrictEqual(
          [
            more.suggested?.length,
            more.suggestedLists?.find((one) => one.list === "expenses")?.count,
            rest.total,
            [oldest.state, oldest.can?.confirm],
          ],
          [20, 22, 22, ["done", true]],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("open, from each Money figure, a list whose header is that figure", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      yield* defined(3, { template: "expenses" });
      const asked = yield* turn(5, "The books");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          { list: "clients", title: "Invented Acme" },
          { list: "clients", title: "Invented Birch" },
        ],
      });
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          {
            list: "invoices",
            title: "Invented October retainer",
            client: "Invented Acme",
            amount: "1 lakh",
            date: "2026-10-01",
            due: "2026-11-01",
          },
          {
            list: "invoices",
            title: "Invented one-off",
            amount: "50,000",
            date: "2026-11-01",
            due: "2026-12-01",
          },
          {
            list: "invoices",
            title: "Invented old audit",
            client: "Invented Birch",
            amount: "10,000",
            date: "2026-08-01",
            due: "2026-09-01",
          },
          // A draft past its date is not owed yet, whatever its due date says.
          {
            list: "invoices",
            title: "Invented draft",
            amount: "20,000",
            due: "2026-10-01",
            state: "open",
          },
          // Paid, with no date of its own: spent on the day it was added.
          { list: "expenses", title: "Invented taxi", amount: "500" },
          { list: "expenses", title: "Invented flight", amount: "9,000", category: "travel" },
        ],
      });
      yield* issueAll("INV-1", "INV-2", "INV-3");
      yield* OwnerMoney.recordPayment(people, {
        orgId,
        key: "INV-1",
        amount: { minor: 4_000_000, currency: "INR" },
        paidOn: "2026-11-05",
        clientRequestId: "p1",
      });
      // Suggestions nobody kept: an overdue invoice that took a payment under an older build, and
      // an expense filed paid. No figure counts them, and no list opened from one shows them.
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          {
            list: "invoices",
            title: "Invented guessed renewal",
            client: "Invented Birch",
            amount: "30,000",
            date: "2026-10-01",
            due: "2026-10-15",
          },
          { list: "expenses", title: "Invented guessed lunch", amount: "700", suggested: true },
        ],
      });
      yield* issueAll("INV-5");
      yield* OwnerMoney.recordPayment(people, {
        orgId,
        key: "INV-5",
        amount: { minor: 1_000_000, currency: "INR" },
        paidOn: "2026-11-06",
        clientRequestId: "p2",
      });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_records SET confirmed = 0 WHERE org_id = ${orgId} AND key = 'INV-5'`;
      const summary = yield* OwnerMoney.money(people, { orgId });
      assert.strictEqual(summary.owed.only, undefined);
      const open = (filter: Omit<Parameters<typeof OwnerWork.list>[1], "orgId" | "totalsBy">) =>
        OwnerWork.list(people, { orgId, totalsBy: "none", ...filter });
      const counted = (filter: Omit<Parameters<typeof OwnerWork.list>[1], "orgId" | "totalsBy">) =>
        open({ ...filter, kept: true }).pipe(Effect.map((page) => page.total));
      const month = { paidFrom: "2026-11-01", paidTo: "2026-11-30" };
      const dated = { dateFrom: "2026-11-01", dateTo: "2026-11-30" };
      // Each list opened from a figure counts what the figure counted, before it pages.
      assert.deepStrictEqual(
        [
          [summary.owed.invoices, yield* counted({ list: "invoices", states: ["waiting"] })],
          [
            summary.owed.overdueInvoices,
            yield* counted({ list: "invoices", states: ["waiting"], late: true }),
          ],
          [1, yield* counted({ list: "invoices", ...month })],
          [2, yield* counted({ list: "expenses", states: ["done"], ...dated })],
          [summary.receivedThisFinancialYear, summary.spentThisFinancialYear],
          [summary.series.at(-1)?.received, summary.series.at(-1)?.spent],
        ],
        [
          [3, 3],
          [2, 2],
          [1, 1],
          [2, 2],
          [inr(4_000_000), inr(950_000)],
          [inr(4_000_000), inr(950_000)],
        ],
      );
      // The whole list still holds them, for Keep.
      assert.deepStrictEqual(
        [
          (yield* open({ list: "invoices", states: ["waiting"] })).total,
          (yield* open({ list: "invoices", kept: false })).records.map((one) => one.key),
          (yield* open({ list: "expenses", kept: false })).records.map((one) => one.key),
        ],
        [4, ["INV-5"], ["EXP-3"]],
      );
      const issued = yield* open({ list: "invoices", states: ["waiting"] });
      assert.deepStrictEqual(
        [summary.owed.total, issued.totals?.owed, issued.totals?.total],
        [inr(12_000_000), inr(12_000_000), inr(16_000_000)],
      );
      // The whole list agrees too: a draft is neither billed nor owed yet.
      const every = yield* open({ list: "invoices" });
      assert.deepStrictEqual(
        [every.totals?.owed, every.totals?.total],
        [inr(12_000_000), inr(16_000_000)],
      );
      const overdue = yield* open({ list: "invoices", states: ["waiting"], late: true });
      assert.deepStrictEqual(
        [summary.owed.overdue, overdue.totals?.owed],
        [inr(7_000_000), inr(7_000_000)],
      );
      const received = yield* open({ list: "invoices", ...month });
      assert.deepStrictEqual(
        [summary.received.thisMonth, received.totals?.received],
        [inr(4_000_000), inr(4_000_000)],
      );
      const spent = yield* open({ list: "expenses", states: ["done"], ...dated });
      assert.deepStrictEqual(
        [summary.spent.thisMonth.total, spent.totals?.total],
        [inr(950_000), inr(950_000)],
      );
      // Longest overdue first, whatever the amounts.
      assert.deepStrictEqual(
        summary.owed.byClient.map((row) => [row.party?.title ?? null, row.oldestOverdueDays]),
        [
          ["Invented Birch", 72],
          ["Invented Acme", 11],
          [null, null],
        ],
      );
      // "No client" and "No category" are filters of their own.
      const noClient = yield* open({ list: "invoices", states: ["waiting"], party: null });
      assert.deepStrictEqual(
        [noClient.records.map((one) => one.title), noClient.totals?.owed],
        [["Invented one-off"], inr(5_000_000)],
      );
      const noCategory = yield* open({ list: "expenses", listCategory: null });
      assert.deepStrictEqual(
        [noCategory.records.map((one) => one.title), noCategory.totals?.total],
        [["Invented taxi", "Invented guessed lunch"], inr(50_000)],
      );
      // A stored category keeps a label only where the definition gives one.
      const expenses = (yield* OwnerMoney.lists(people, { orgId })).lists.find(
        (one) => one.list === "expenses",
      )!;
      const labelled = yield* OwnerMoney.updateList(people, {
        orgId,
        list: "expenses",
        rev: expenses.rev,
        categoryLabels: { travel: "Travel & stay" as never },
      });
      assert.deepStrictEqual(labelled.categoryLabels, { travel: "Travel & stay" });
      assert.include(
        yield* Effect.flip(
          OwnerMoney.updateList(people, {
            orgId,
            list: "expenses",
            rev: labelled.rev,
            categoryLabels: { nope: "Nope" as never },
          }),
        ),
        { reason: "invalid_state" },
      );
      const plain = yield* OwnerMoney.updateList(people, {
        orgId,
        list: "expenses",
        rev: labelled.rev,
        categoryLabels: { travel: null },
      });
      assert.strictEqual(plain.categoryLabels, undefined);
      // A preset's label cleared stays cleared.
      yield* defined(7, { template: "dates" });
      // F53: a renewal created with its fee keeps it.
      const renewal = yield* turn(70, "Domain renewal on 3 Jan, ₹1,299");
      yield* LeadWork.create(scope, {
        sourceEventId: renewal,
        records: [{ list: "dates", title: "Domain renewal", date: "2027-01-03", amount: "₹1,299" }],
      });
      const renewed = yield* (yield* AvalonRecords.AvalonRecords).get(orgId, "DT-1");
      assert.deepStrictEqual([renewed?.amountMinor, renewed?.currency], [129_900, "INR"]);
      const dates = () =>
        OwnerMoney.lists(people, { orgId }).pipe(
          Effect.map((all) => all.lists.find((one) => one.list === "dates")!),
        );
      const unlabelled = yield* OwnerMoney.updateList(people, {
        orgId,
        list: "dates",
        rev: (yield* dates()).rev,
        categoryLabels: { gst: null },
      });
      assert.notProperty(unlabelled.categoryLabels ?? {}, "gst");
      assert.notProperty((yield* dates()).categoryLabels ?? {}, "gst");
      assert.strictEqual((yield* dates()).categoryLabels?.tds, "TDS");
      // A label stored with a control character before they were refused still loads, without it.
      yield* sql`UPDATE avalon_registers SET name = ${"Key\tdates"},
          definition_json = replace(definition_json, '"TDS"', '"T\\u0007DS"')
        WHERE org_id = ${orgId} AND register_id = 'dates'`;
      const loaded = yield* dates();
      assert.deepStrictEqual([loaded.name, loaded.categoryLabels?.tds], ["Key dates", "T DS"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("send a screen the first 20 owing clients and a count of the rest", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const asked = yield* turn(5, "The books");
      const names = Array.from({ length: 22 }, (_, i) => `Invented Client ${i + 1}`);
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: names.map((title) => ({ list: "clients", title })),
      });
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: names.map((client, i) => ({
          list: "invoices",
          title: `Invented invoice ${i + 1}`,
          client,
          amount: "10,000",
          date: "2026-10-01",
          due: `2026-10-${String(i + 1).padStart(2, "0")}`,
        })),
      });
      yield* issueAll(...names.map((_, i) => `INV-${i + 1}`));
      const screen = yield* OwnerMoney.money(people, { orgId });
      const every = yield* OwnerMoney.money(people, { orgId, allClients: true });
      assert.deepStrictEqual<unknown>(screen.owed, {
        ...every.owed,
        byClient: every.owed.byClient.slice(0, 20),
        byClientMore: 2,
      });
      assert.strictEqual(every.owed.byClient.length, 22);
      assert.notProperty(every.owed, "byClientMore");
      // A client's own page is sent its line, wherever it falls in the order.
      const last = every.owed.byClient.at(-1)!.party!;
      assert.deepStrictEqual(
        (yield* OwnerMoney.money(people, { orgId, party: last.key })).owed.byClient,
        [every.owed.byClient.at(-1)],
      );
    }).pipe(Effect.provide(layer)),
  );
});

describe("who keeps a suggestion", () => {
  // The owner's binding rule: a quote or invoice is real on an owner-level person's word only.
  it.effect("is decided in the write from who acted, and nothing an agent passes", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('co-owner', ${orgId}, 'co', 'Co', ${at}, 'co_owner'),
          ('mate', ${orgId}, 'mate', 'Mate', ${at}, 'member')`;
      yield* scopesNamed(orgId);
      yield* defined(1, { template: "invoices" });
      yield* defined(3, { template: "expenses" });
      yield* defined(5, { template: "quotes" });
      const records = yield* AvalonRecords.AvalonRecords;
      const person = (id: string): AvalonRecords.Writer => ({
        actor: { _tag: "person", personId: AvalonPersonId.make(id) },
        via: "owner",
      });
      // A turn of the lead woken by these, in order: people's messages, or a routine or reaction.
      let n = 100;
      // The party an approved draft names, if any.
      let approvedParty: {
        key: string;
        title: string;
        recordId: string;
        list: "clients";
        partyId: string;
      } | null = null;
      const woken = (...by: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          n += 1;
          const wake = `wake-${n}`;
          yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
          yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
              started_at, status, event_ids, audience)
            VALUES (${wake}, ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running', '[]',
              'owner_only')`;
          let first = `event-${n}-0`;
          for (const [i, who] of by.entries()) {
            const eventId = `event-${n}-${i}`;
            const message = `msg-${n}-${i}`;
            // The owner's Approve on a sent-up draft (`approveDraft`), or the same unapproved.
            if (who === "approved" || who === "unapproved") {
              const questionId = `q-${n}-${i}`;
              const approval = approvalEventId(orgId, questionId);
              if (i === 0) first = approval;
              const draft = JSON.stringify({
                kind: "invoice",
                for: approvedParty,
                text: "Invoice: ____",
                line: "Invoice",
                names: { owner: "Owner", asker: "Mate", agent: "Lead lead" },
              });
              yield* sql`INSERT INTO avalon_questions (question_id, org_id, agent_id, person_id,
                  chat_id, kind, question, safe, asked_at, due_at, act_at, state, answer,
                  for_chat_id, for_person_id, draft_json, approved_at)
                VALUES (${questionId}, ${orgId}, ${lead}, ${ownerId}, 'lead-chat', 'card',
                  'Approve the invoice?', 0, 0, 0, 0, 'answered', 'Approve', 'mate-chat', 'mate',
                  ${draft}, ${who === "approved" ? 1 : null})`;
              yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
                  received_at, queued_at, state, wakeup_id, dedupe_key)
                VALUES (${approval}, ${orgId}, ${lead}, 'deferral.due', 'P0', ${JSON.stringify({
                  _tag: "deferral.due",
                  provenance: { _tag: "system" },
                  subject: { type: "question", questionId, answered: true, approved: true },
                })}, 0, 0, 'claimed', ${wake}, ${approvalDedupeKey(questionId)})`;
              continue;
            }
            const said = who !== "routine" && who !== "reaction";
            if (said)
              yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
                  author_person_id, author_member_id, author_role, kind, body, mentions_json,
                  status, created_at, attachments_json)
                VALUES (${message}, ${orgId}, 'lead-chat', ${n * 10 + i}, 'human', ${who},
                  'lead-chat-owner', 'owner', 'text', 'Invoice it', '[]', 'posted', ${at}, '[]')`;
            const tag = said
              ? "chat.message"
              : who === "routine"
                ? "schedule.fired"
                : "chat.reaction";
            yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
                received_at, queued_at, state, wakeup_id)
              VALUES (${eventId}, ${orgId}, ${lead}, ${tag}, 'P0', ${JSON.stringify({
                _tag: tag,
                chatId: "lead-chat",
                messageId: message,
                provenance: { _tag: "human", personId: ownerId },
              })}, 0, 0, 'claimed', ${wake})`;
          }
          return first;
        });
      const kept = (key: string) =>
        records.get(orgId, key).pipe(Effect.map((row) => row?.confirmed));
      const AGENTS = [
        ["owner asked", [ownerId]],
        ["co-owner asked", ["co-owner"]],
        ["owner and co-owner asked", [ownerId, "co-owner"]],
        ["owner and teammate asked", [ownerId, "mate"]],
        ["teammate asked", ["mate"]],
        ["nobody asked", ["routine"]],
        ["owner reacted", ["reaction"]],
        ["owner approved a draft", ["approved"]],
        ["a draft not approved", ["unapproved"]],
      ] as const;
      const asAgent = (by: ReadonlyArray<string>, records: ReadonlyArray<object>) =>
        Effect.gen(function* () {
          const asked = yield* woken(...by);
          const made = yield* LeadWork.create(scope, {
            sourceEventId: asked,
            records: records as never,
          });
          return made.records.map((one) => one.key);
        });
      const lists = (title: string) => [
        { list: "quotes", title: `${title} quote`, amount: "10,000" },
        { list: "invoices", title: `${title} invoice`, amount: "10,000", state: "open" },
        { list: "expenses", title: `${title} expense`, amount: "100" },
        { title: `${title} task` },
      ];
      // Each actor against creating each kind: [quote, invoice, expense, task].
      // A turn a teammate is part of writes in the team view, which this lead chat refuses.
      const created: Record<string, ReadonlyArray<number | string | undefined>> = {};
      for (const [name, by] of AGENTS)
        created[name] = yield* Effect.forEach(lists(name), (one) =>
          asAgent(by, [one]).pipe(
            Effect.flatMap(([key]) => kept(key!)),
            Effect.catchTags({ AvalonChatError: () => Effect.succeed("refused") }),
          ),
        );
      for (const who of [ownerId, "co-owner", "mate"]) {
        const keys = [];
        for (const [i, one] of lists(who).entries()) {
          const { row } = yield* records.create(orgId, person(who), {
            ...(one.list === undefined ? {} : { list: one.list }),
            originKey: `by-${who}-${i}`,
            title: one.title,
            owner: { _tag: "person", personId: AvalonPersonId.make(who) },
          });
          keys.push(row.key);
        }
        created[who] = yield* Effect.forEach(keys, kept);
      }
      assert.deepStrictEqual(created, {
        "owner asked": [1, 1, 1, 1],
        "co-owner asked": [1, 1, 1, 1],
        "owner and co-owner asked": [1, 1, 1, 1],
        "owner and teammate asked": ["refused", "refused", "refused", "refused"],
        "teammate asked": ["refused", "refused", "refused", "refused"],
        // A task is kept whoever asked; money waits for a person's ask or Approve.
        "nobody asked": [0, 0, 0, 1],
        "owner reacted": [0, 0, 0, 1],
        "owner approved a draft": [0, 1, 0, 1],
        "a draft not approved": [0, 0, 0, 1],
        [ownerId]: [1, 1, 1, 1],
        "co-owner": [1, 1, 1, 1],
        mate: [0, 0, 1, 1],
      });

      // Issued, sent or paid as asked, a quote or invoice nobody kept, or an agent's invoice,
      // starts as a draft on its day.
      const issueDay = "2026-12-01";
      const startedAs = (key: string) =>
        records
          .get(orgId, key)
          .pipe(Effect.map((row) => [row?.confirmed, row?.state, row?.dateAt]));
      const asked = (list: string, state: string, extra: { suggested?: true } = {}) => ({
        list,
        title: `Invented ${list} ${state}${extra.suggested === true ? " suggested" : ""}`,
        amount: "9,750",
        state,
        date: issueDay,
        ...extra,
      });
      // The agent reads what it made: a draft and a suggestion, not what it asked for.
      const made = yield* LeadWork.create(scope, {
        sourceEventId: yield* woken("routine"),
        records: [asked("invoices", "waiting", { suggested: true })].map((one) => ({
          ...one,
          title: "Invented told invoice",
        })) as never,
      });
      assert.deepInclude(made.records[0], {
        state: "open",
        stateLabel:
          "Suggested invoice, not kept: nobody has kept it yet, so it can't be issued, sent, paid or receipted. The owner or a co-owner keeps it with Keep on its page; call it a suggestion until then.",
        suggested: true,
      });
      const started = yield* Effect.forEach(
        [
          [["routine"], asked("invoices", "waiting")],
          [["routine"], asked("invoices", "done")],
          [["routine"], asked("quotes", "waiting")],
          [[ownerId], asked("invoices", "waiting", { suggested: true })],
          [[ownerId], { ...asked("invoices", "waiting"), title: "Invented owner's invoice" }],
        ] as const,
        ([by, row]) => asAgent(by, [row]).pipe(Effect.flatMap((keys) => startedAs(keys[0]!))),
      );
      for (const [i, state] of (["waiting", "done"] as const).entries()) {
        const { row } = yield* records.create(orgId, person("mate"), {
          list: "invoices",
          originKey: `mate-issued-${i}`,
          title: `Invented mate invoice ${state}`,
          owner: { _tag: "person", personId: AvalonPersonId.make("mate") },
          amount: { minor: 975_000, currency: "INR" },
          state,
          dateAt: Date.parse(`${issueDay}T00:00:00.000Z`),
        });
        started.push(yield* startedAs(row.key));
      }
      // One the owner enters with the number another system gave it was issued there: it is owed.
      const { row: elsewhere } = yield* records.create(orgId, person(ownerId), {
        list: "invoices",
        originKey: "owner-numbered",
        title: "Invented invoice from the old books",
        owner: { _tag: "person", personId: ownerId },
        amount: { minor: 975_000, currency: "INR" },
        fields: { number: "OLD/2026/041" },
        dateAt: Date.parse(`${issueDay}T00:00:00.000Z`),
      });
      started.push(yield* startedAs(elsewhere.key));
      const day = Date.parse(`${issueDay}T00:00:00.000Z`);
      assert.deepStrictEqual(
        started.map(([kept, state, dateAt]) => [kept, state, dateAt === null ? null : day]),
        [
          [0, "open", day],
          [0, "open", day],
          [0, "open", day],
          [0, "open", day],
          // Kept on the owner's word, it is still a draft: only Issue makes it owed.
          [1, "open", day],
          [0, "open", day],
          [0, "open", day],
          [1, "waiting", day],
        ],
      );

      // Keeping one: confirmed true keeps it only on a turn an owner-level person asked in person.
      const guessed = (title: string) =>
        asAgent(["routine"], [{ list: "invoices", title, amount: "47,200", state: "open" }]).pipe(
          Effect.map(([key]) => key!),
        );
      const keeps: Record<string, number | undefined> = {};
      for (const [name, by] of AGENTS) {
        const key = yield* guessed(`Kept by ${name}`);
        yield* LeadWork.update(scope, {
          sourceEventId: yield* woken(...by),
          key,
          confirmed: true,
        }).pipe(Effect.catchTags({ AvalonChatError: () => Effect.void }));
        keeps[name] = yield* kept(key);
      }
      for (const who of [ownerId, "co-owner", "mate"]) {
        const key = yield* guessed(`Kept by ${who}`);
        yield* records.update(orgId, person(who), key, { confirmed: true });
        keeps[who] = yield* kept(key);
      }
      assert.deepStrictEqual(keeps, {
        "owner asked": 1,
        "co-owner asked": 1,
        "owner and co-owner asked": 1,
        "owner and teammate asked": 0,
        "teammate asked": 0,
        "nobody asked": 0,
        "owner reacted": 0,
        // His Approve made the draft; it keeps nothing that was there before it.
        "owner approved a draft": 0,
        "a draft not approved": 0,
        [ownerId]: 1,
        "co-owner": 1,
        mate: 0,
      });

      // One approval makes one kept entry: its list, for its party, as a Draft whatever state it
      // was given; a different party or a second row is refused (`approval.ts`); a retry is the
      // same one.
      const [harbour] = yield* asAgent([ownerId], [{ list: "clients", title: "Invented Harbour" }]);
      yield* asAgent([ownerId], [{ list: "clients", title: "Invented Tide" }]);
      const harbourId = (yield* records.get(orgId, harbour!))!.recordId;
      approvedParty = {
        key: harbour!,
        title: "Invented Harbour",
        recordId: harbourId,
        list: "clients",
        partyId: harbourId,
      };
      const approval = yield* woken("approved");
      const wrongParty = { list: "invoices", title: "Invented wrong", client: "Invented Tide" };
      const refusedMake = yield* LeadWork.create(scope, {
        sourceEventId: approval,
        records: [{ ...wrongParty, amount: "1" }] as never,
      }).pipe(Effect.flip);
      assert.match(refusedMake.message, /the approved draft is for Invented Harbour/);
      const rows = [
        {
          list: "invoices",
          title: "Invented approved one",
          client: "Invented Harbour",
          amount: "9,750",
          state: "waiting",
        },
      ];
      const underApproval = (yield* LeadWork.create(scope, {
        sourceEventId: approval,
        records: rows as never,
      })).records.map((one) => one.key);
      assert.deepStrictEqual(yield* Effect.forEach(underApproval, startedAs), [[1, "open", null]]);
      const retried = (yield* LeadWork.create(scope, {
        sourceEventId: approval,
        records: rows as never,
      })).records.map((one) => one.key);
      assert.deepStrictEqual(retried, underApproval);
      approvedParty = null;

      // Nothing else an agent does keeps one, or takes a person's keep back.
      const key = yield* guessed("Invented renewal");
      const routine = () => woken("routine");
      yield* LeadWork.update(scope, { sourceEventId: yield* routine(), key, amount: null });
      yield* LeadWork.update(scope, {
        sourceEventId: yield* routine(),
        key,
        amount: "47,200",
        confirmed: true,
      });
      yield* LeadWork.update(scope, { sourceEventId: yield* routine(), key, due: "2026-12-01" });
      yield* records.update(orgId, person(ownerId), key, { fields: { number: "INV/26-27/090" } });
      // The owner asking for the same again later makes a new entry; the guess stays a guess.
      const again = yield* asAgent(
        [ownerId],
        [{ list: "invoices", title: "Invented renewal", amount: "47,200", state: "open" }],
      );
      const keptOne = (yield* asAgent(
        [ownerId],
        [{ list: "invoices", title: "Invented kept", amount: "1,000", state: "open" }],
      ))[0]!;
      yield* LeadWork.update(scope, {
        sourceEventId: yield* woken(ownerId),
        key: keptOne,
        confirmed: false,
      });
      assert.deepStrictEqual(
        [yield* kept(key), again[0] !== key, yield* kept(keptOne)],
        [0, true, 1],
      );

      // Until it is kept, nobody issues, sends, pays or moves it to issued.
      const refusal = `${key} is still a suggestion: the owner or a co-owner hasn't kept it. They keep it with Keep on its page, or by asking you to keep it themselves. Nothing changed.`;
      const quote = (yield* asAgent(
        ["routine"],
        [{ list: "quotes", title: "Invented guessed quote", amount: "5,000" }],
      ))[0]!;
      const refused = yield* Effect.all([
        OwnerMoney.issue(people, { orgId, key: AvalonRecordKey.make(key) }).pipe(Effect.flip),
        OwnerMoney.issue(people, { orgId, key: AvalonRecordKey.make(quote) }).pipe(Effect.flip),
        records
          .pay(orgId, person(ownerId), key, {
            amount: { minor: 100, currency: "INR" },
            paidOn: "2026-11-12",
            originKey: "paid-a-suggestion",
          })
          .pipe(Effect.flip),
        records.update(orgId, person(ownerId), key, { state: "waiting" }).pipe(Effect.flip),
        records.update(orgId, person(ownerId), quote, { state: "done" }).pipe(Effect.flip),
      ]);
      assert.deepStrictEqual(
        refused.map((one) => one.message),
        [refusal, refusal.replace(key, quote), refusal, refusal, refusal.replace(key, quote)],
      );
      // Not needed, and its undo, still work.
      yield* records.update(orgId, person(ownerId), key, { state: "dropped" });
      yield* records.update(orgId, person(ownerId), key, { state: "open" });

      // Made from another: a suggestion's invoice is one; a kept quote's follows who makes it.
      const keptQuotes = yield* asAgent(
        [ownerId],
        [
          { list: "quotes", title: "Invented kept quote", amount: "5,000" },
          { list: "quotes", title: "Invented second kept quote", amount: "6,000" },
        ],
      );
      const fromQuote = (writer: AvalonRecords.Writer, quoteKey: string) =>
        Quotes.invoiceFromQuote(orgId, writer, quoteKey).pipe(
          Effect.flatMap(({ entry }) => kept(entry.key)),
        );
      yield* woken("routine");
      const unasked: AvalonRecords.Writer = {
        actor: { _tag: "agent", agentId: lead },
        via: "lead",
        wakeupId: `wake-${n}`,
      };
      assert.deepStrictEqual(
        [
          yield* fromQuote(person(ownerId), quote),
          yield* fromQuote(person(ownerId), keptQuotes[0]!),
          yield* fromQuote(unasked, keptQuotes[1]!),
        ],
        [0, 1, 0],
      );
      // A repeating task's next one is kept, as every new task is.
      const repeating = (title: string, by: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const [one] = yield* asAgent(by, [{ title }]);
          yield* records.update(orgId, system, one!, {
            dueAt: Date.parse("2026-11-20T12:00:00.000Z"),
            repeat: { every: "month" },
          });
          return one!;
        });
      const next = (closed: string, writer: AvalonRecords.Writer) =>
        Effect.gen(function* () {
          const row = (yield* records.get(orgId, closed))!;
          yield* records.update(orgId, writer, closed, { state: "done" });
          const [copy] = yield* sql<{ confirmed: number }>`SELECT confirmed FROM avalon_records
            WHERE org_id = ${orgId} AND origin_key = ${`repeat:${row.recordId}`}`;
          return copy?.confirmed;
        });
      assert.deepStrictEqual(
        [
          yield* next(yield* repeating("Invented guessed check-in", ["routine"]), person(ownerId)),
          yield* next(yield* repeating("Invented kept check-in", [ownerId]), person(ownerId)),
        ],
        [1, 1],
      );
    }).pipe(Effect.provide(layer)),
  );
});

it.effect.each([
  "profile",
  "payment",
  "void payment",
  "void entry",
  "unvoid entry",
  "expense",
  "budget",
] as const)("refuses a co-owner demoted before saving %s", (save) =>
  Effect.gen(function* () {
    yield* seed;
    yield* defined(1, { template: "invoices" });
    const sql = yield* SqlClient.SqlClient;
    const personId = AvalonPersonId.make("co");
    const co = [{ _tag: "person" as const, orgId, personId }];
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${personId}, ${orgId}, 'co', 'Co', ${at}, 'co_owner')`;
    yield* scopesNamed(orgId);
    const records = yield* AvalonRecords.AvalonRecords;
    const { row } = yield* records.create(orgId, system, {
      originKey: "demotion-invoice",
      list: "invoices",
      title: "Invented Invoice",
      owner: { _tag: "person", personId: ownerId },
      amount: { minor: 10_000, currency: "INR" },
    });
    yield* OwnerMoney.issue(people, { orgId, key: row.key });
    const pay = {
      orgId,
      key: row.key,
      amount: { minor: 1_000, currency: "INR" },
      paidOn: "2026-11-05",
      clientRequestId: "payment",
    };
    yield* OwnerMoney.recordPayment(people, pay);
    const [payment] = yield* sql<{ id: string }>`SELECT payment_id AS id FROM avalon_record_payments
      WHERE org_id = ${orgId} AND record_id = ${row.recordId}`;
    const profile = yield* readProfile(orgId);
    if (save === "unvoid entry") {
      yield* takeBackAll(row.key);
      yield* OwnerMoney.voidEntry(people, { orgId, key: row.key });
    }
    if (save === "budget") yield* defined(3, { template: "expenses" });
    const write = {
      profile: OwnerMoney.setCompanyProfile(co, {
        orgId,
        rev: profile.rev,
        legalName: "Invented Ltd",
      }),
      payment: OwnerMoney.recordPayment(co, { ...pay, clientRequestId: "demotion-payment" }),
      "void entry": OwnerMoney.voidEntry(co, { orgId, key: row.key }),
      "unvoid entry": OwnerMoney.unvoidEntry(co, { orgId, key: row.key }),
      "void payment": OwnerMoney.voidPayment(co, { orgId, key: row.key, paymentId: payment!.id }),
      budget: OwnerMoneyAnswers.setBudget(co, {
        orgId,
        category: "travel",
        project: null,
        currency: "INR",
        limitMinor: 12_000,
        clientRequestId: "demotion-budget",
      }),
      expense: OwnerMoneyAnswers.newExpense(co, {
        orgId,
        title: "Invented expense",
        amount: { minor: 2_000, currency: "INR" },
        paidOn: pay.paidOn,
        clientRequestId: "demotion-expense",
      }),
    }[save];
    using _beforeSave = demoteBeforeSave(sql, orgId, personId);
    const outcome = yield* Effect.result<
      unknown,
      Effect.Error<typeof write>,
      Effect.Services<typeof write>
    >(write);
    assert.strictEqual(outcome._tag, "Failure");
    if (outcome._tag === "Failure") assert.strictEqual(outcome.failure, OwnerWork.ownerOnly);
  }).pipe(Effect.provide(layer)),
);

it.effect("a teammate records and voids a payment only while keeping the books", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* defined(1, { template: "invoices" });
    const sql = yield* SqlClient.SqlClient;
    const mate = [{ _tag: "person" as const, orgId, personId: AvalonPersonId.make("mate") }];
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
        sees_money) VALUES ('mate', ${orgId}, 'mate', 'Mate', ${at}, 'member', 1)`;
    yield* scopesNamed(orgId);
    const records = yield* AvalonRecords.AvalonRecords;
    const { row } = yield* records.create(orgId, system, {
      originKey: "books-invoice",
      list: "invoices",
      title: "Invented Invoice",
      owner: { _tag: "person", personId: ownerId },
      amount: { minor: 10_000, currency: "INR" },
    });
    yield* OwnerMoney.issue(people, { orgId, key: row.key });
    const pay = {
      orgId,
      key: row.key,
      amount: { minor: 1_000, currency: "INR" },
      paidOn: "2026-11-05",
      clientRequestId: "books-payment",
    };
    const refused = <A, E, R>(write: Effect.Effect<A, E, R>) =>
      Effect.flip(write).pipe(Effect.map((error) => error === OwnerWork.ownerOnly));
    // Seeing Money alone records nothing.
    assert.isTrue(yield* refused(OwnerMoney.recordPayment(mate, pay)));
    yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
      VALUES (${orgId}, 'mate', 'books', ${ownerId}, 0)`;
    yield* OwnerMoney.recordPayment(mate, pay);
    const [payment] = yield* sql<{ id: string }>`SELECT payment_id AS id FROM avalon_record_payments
      WHERE org_id = ${orgId} AND record_id = ${row.recordId}`;
    // Voiding the invoice itself stays with owners.
    assert.isTrue(yield* refused(OwnerMoney.voidEntry(mate, { orgId, key: row.key })));
    yield* OwnerMoney.voidPayment(mate, { orgId, key: row.key, paymentId: payment!.id });
    yield* sql`DELETE FROM avalon_handovers WHERE person_id = 'mate'`;
    assert.isTrue(
      yield* refused(OwnerMoney.recordPayment(mate, { ...pay, clientRequestId: "books-after" })),
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a teammate keeping the books reads every invoice, but no bank row or private one", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* defined(1, { template: "invoices" });
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
        sees_money) VALUES ('mate', ${orgId}, 'mate', 'Mate', ${at}, 'member', 1),
        ('dev', ${orgId}, 'dev', 'Dev', ${at}, 'member', 1)`;
    const records = yield* AvalonRecords.AvalonRecords;
    const owner = { _tag: "person" as const, personId: ownerId };
    const entry = (list: string, key: string) =>
      records
        .create(orgId, system, {
          originKey: `books-read-${key}`,
          list,
          title: `Invented ${key}`,
          owner,
          ...(list === "projects" ? {} : { amount: { minor: 10_000, currency: "INR" } }),
        })
        .pipe(Effect.map(({ row }) => row));
    yield* ensureBankList(orgId, 0);
    const unfiled = yield* entry("invoices", "unfiled");
    const elsewhere = yield* entry("invoices", "elsewhere");
    const onlyMe = yield* entry("invoices", "only me");
    const bank = yield* entry("bank_transactions", "bank");
    const project = yield* entry("projects", "site");
    yield* sql`UPDATE avalon_records SET project_id = ${project.recordId}
      WHERE org_id = ${orgId} AND record_id = ${elsewhere.recordId}`;
    yield* sql`UPDATE avalon_records SET sensitive = 1, marked_by_person_id = ${ownerId}
      WHERE org_id = ${orgId} AND record_id = ${onlyMe.recordId}`;
    yield* scopesNamed(orgId);
    const read = (personId: string) =>
      Effect.gen(function* () {
        const who = [{ _tag: "person" as const, orgId, personId: AvalonPersonId.make(personId) }];
        const invoices = yield* OwnerWork.list(who, { orgId, list: "invoices" });
        const rows = yield* sql<{ key: string }>`SELECT r.key FROM avalon_records r
          WHERE r.org_id = ${orgId} AND r.record_id IN ${sql.in([bank.recordId, onlyMe.recordId])}
            AND ${seenBy(sql, viewerOfPeople([AvalonPersonId.make(personId)]))}`;
        return [
          ...invoices.records.map((one) => one.key),
          ...rows.map((one) => one.key),
        ].toSorted();
      });
    const before = yield* read("mate");
    yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, given_by, given_at)
      VALUES (${orgId}, 'mate', 'books', ${ownerId}, 0)`;
    assert.deepStrictEqual(
      [before, yield* read("mate"), yield* read("dev")],
      [[], [unfiled.key, elsewhere.key].toSorted(), []],
    );
    // A turn behind the keeper and a teammate without the books reads what both see.
    const both = viewerOfPeople([AvalonPersonId.make("mate"), AvalonPersonId.make("dev")]);
    const shared = yield* sql<{ key: string }>`SELECT r.key FROM avalon_records r
      WHERE r.org_id = ${orgId} AND r.record_id = ${unfiled.recordId} AND ${seenBy(sql, both)}`;
    assert.deepStrictEqual(shared, []);
    // Reading one isn't changing it, even an invoice they hold: its state stays an owner's.
    yield* sql`UPDATE avalon_records SET owner_kind = 'person', owner_id = 'mate'
      WHERE org_id = ${orgId} AND record_id = ${unfiled.recordId}`;
    const mate = [{ _tag: "person" as const, orgId, personId: AvalonPersonId.make("mate") }];
    const change = yield* OwnerWork.update(mate, {
      orgId,
      key: unfiled.key,
      state: "dropped",
    }).pipe(Effect.flip);
    assert.strictEqual(change.reason, "not_allowed");
    yield* sql`DELETE FROM avalon_handovers WHERE person_id = 'mate'`;
    assert.deepStrictEqual(yield* read("mate"), []);
  }).pipe(Effect.provide(layer)),
);

describe("an expense typed by hand", () => {
  it.effect(
    "is the owner level's, makes the Expenses list the first time, and keeps its receipt",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const records = yield* AvalonRecords.AvalonRecords;
        yield* turn(1, "The courier's receipt", ["courier.jpg"]);
        const asked = {
          orgId,
          title: "Courier for samples",
          amount: { minor: 235_000, currency: "INR" },
          paidOn: "2026-11-12",
          vendor: "Invented Couriers",
          category: "Office",
          paidWith: "UPI",
          fundedBy: ownerId,
          receipt: ["att-1-0"],
          clientRequestId: "form-1",
        };
        // No Expenses list yet: the first expense makes it, Funded by and all.
        assert.isUndefined(yield* listDef(orgId, "expenses"));
        const made = yield* OwnerMoneyAnswers.newExpense(people, asked);
        const row = (yield* records.get(orgId, made.expense))!;
        assert.deepStrictEqual(
          [row.registerId, row.state, row.amountMinor, row.category, JSON.parse(row.fieldsJson)],
          [
            "expenses",
            "done",
            235_000,
            "office",
            {
              vendor: "Invented Couriers",
              paidWith: "upi",
              fundedBy: `person:${ownerId}`,
              reimbursement: "owed",
              receipt: ["att-1-0"],
            },
          ],
        );
        assert.strictEqual(row.dateAt, endOfDay("2026-11-12", "Asia/Kolkata"));
        // The same request is the same expense; its id with other details makes nothing.
        assert.strictEqual(
          (yield* OwnerMoneyAnswers.newExpense(people, asked)).expense,
          made.expense,
        );
        assert.include(
          yield* OwnerMoneyAnswers.newExpense(people, { ...asked, title: "Other" }).pipe(
            Effect.flip,
          ),
          { reason: "not_allowed" },
        );
        // Paid on a day still ahead, it is to pay; a file from nobody's chat isn't kept.
        const { receipt: _receipt, ...plain } = asked;
        const later = yield* OwnerMoneyAnswers.newExpense(people, {
          ...plain,
          paidOn: "2026-11-30",
          clientRequestId: "form-2",
        });
        assert.strictEqual((yield* records.get(orgId, later.expense))!.state, "open");
        assert.include(
          yield* OwnerMoneyAnswers.newExpense(people, {
            ...asked,
            receipt: ["att-nowhere"],
            clientRequestId: "form-3",
          }).pipe(Effect.flip),
          { reason: "not_found" },
        );
        assert.include(
          yield* OwnerMoneyAnswers.newExpense(people, {
            ...plain,
            category: "Invented snacks",
            clientRequestId: "form-4",
          }).pipe(Effect.flip),
          { reason: "invalid_state" },
        );
        // A teammate's app makes none.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', ${at})`;
        yield* scopesNamed(orgId);
        const teammate = [
          { _tag: "person" as const, orgId, personId: AvalonPersonId.make("teammate") },
        ];
        assert.include(
          yield* OwnerMoneyAnswers.newExpense(teammate, {
            ...plain,
            clientRequestId: "form-5",
          }).pipe(Effect.flip),
          { reason: "not_allowed" },
        );
        // The agent's read totals both, as it totals its own.
        const all = yield* LeadWork.query(scope, { list: "expenses" });
        assert.deepStrictEqual(all.totals, ["₹4,700.00"]);
        // A form that asks: over a thousand times the largest is refused once, saving nothing,
        // and saved when confirmed; under it, or from a form that can't ask, it saves.
        const far = { minor: 235_000_001, currency: "INR" };
        const slip = yield* OwnerMoneyAnswers.newExpense(people, {
          ...plain,
          amount: far,
          amountConfirmed: false,
          clientRequestId: "form-6",
        }).pipe(Effect.flip);
        assert.deepStrictEqual(slip.farAbove, {
          list: "Expenses",
          largest: { minor: 235_000, currency: "INR" },
        });
        const kept = yield* OwnerMoneyAnswers.newExpense(people, {
          ...plain,
          amount: far,
          amountConfirmed: true,
          clientRequestId: "form-6",
        });
        for (const [n, amount, amountConfirmed] of [
          [7, { minor: 235_000_000, currency: "INR" }, false],
          [8, far, undefined],
        ] as const)
          yield* OwnerMoneyAnswers.newExpense(people, {
            ...plain,
            amount,
            ...(amountConfirmed === undefined ? {} : { amountConfirmed }),
            clientRequestId: `form-${n}`,
          });
        // An edit asks the same of a new amount, and never of the one it already has.
        const edit = (amount: { minor: number; currency: string }, amountConfirmed: boolean) =>
          Effect.gen(function* () {
            const row = (yield* records.get(orgId, later.expense))!;
            return yield* OwnerWork.update(people, {
              orgId,
              key: row.key,
              rev: row.rev,
              amount,
              amountConfirmed,
            });
          });
        const huge = { minor: 999_999_999_999, currency: "INR" };
        assert.deepStrictEqual(
          (yield* edit(huge, false).pipe(Effect.flip)).farAbove?.list,
          "Expenses",
        );
        assert.strictEqual((yield* records.get(orgId, later.expense))!.amountMinor, 235_000);
        yield* edit(huge, true);
        yield* edit(huge, false);
        assert.strictEqual((yield* records.get(orgId, later.expense))!.amountMinor, huge.minor);
        yield* edit({ ...huge, minor: -huge.minor * 2_000 }, false);
        assert.strictEqual(
          (yield* records.get(orgId, later.expense))!.amountMinor,
          -huge.minor * 2_000,
        );
        assert.isDefined(yield* records.get(orgId, kept.expense));
      }).pipe(Effect.provide(layer)),
  );
});

describe("another org", () => {
  it.effect("sees none of this org's entries, payments, proposals or money", () =>
    Effect.gen(function* () {
      yield* seed;
      const records = yield* AvalonRecords.AvalonRecords;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('theirs', ${otherOrg}, 'theirs', 'Theirs', ${at})`;
      yield* scopesNamed(orgId);
      const made = yield* defined(1, { template: "invoices" });
      assert.strictEqual(made.list, "invoices");
      // The other org has its own invoices list, and an invoice with a key this org lacks.
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
          created_at, definition_json, rev)
        SELECT ${otherOrg}, register_id, name, key_prefix, built_in, created_at, definition_json, rev
        FROM avalon_registers WHERE org_id = ${orgId} AND register_id = 'invoices'`;
      yield* scopesNamed(orgId);
      const { row } = yield* records.create(otherOrg, system, {
        list: "invoices",
        title: "Their invoice",
        owner: { _tag: "person", personId: AvalonPersonId.make("theirs") },
        amount: { minor: 500_00, currency: "INR" },
        originKey: "theirs",
      });
      const { paymentId } = yield* records.pay(otherOrg, system, row.key, {
        amount: { minor: 100_00, currency: "INR" },
        paidOn: "2026-11-01",
        originKey: "their-payment",
      });
      const asked = yield* turn(3, "Did they pay?");
      const pay = yield* LeadMoney.payment(scope, {
        sourceEventId: asked,
        key: row.key,
        amount: "100",
        paidOn: "2026-11-01",
      }).pipe(Effect.flip);
      assert.include(pay, { reason: "not_found" });
      const voided = yield* records
        .voidPayment(orgId, system, row.key, paymentId)
        .pipe(Effect.flip);
      assert.include(voided, { reason: "not_found" });
      const summary = yield* OwnerMoney.money(people, { orgId });
      assert.deepStrictEqual(summary.received.thisMonth, []);
      assert.deepStrictEqual(summary.owed.total, []);
      // This org's owner is nobody in the other org.
      for (const refused of [
        yield* Effect.flip(OwnerMoney.money(people, { orgId: otherOrg })),
        yield* Effect.flip(OwnerMoney.companyProfile(people, { orgId: otherOrg })),
        yield* Effect.flip(OwnerMoney.lists(people, { orgId: otherOrg })),
      ])
        assert.include(refused, { reason: "not_allowed" });
      // A proposal id from another agent's turn is unknown to this lead.
      yield* sql`INSERT INTO avalon_list_proposals (org_id, proposal_id, agent_id, chat_id, wakeup_id,
          register_id, extends_existing, definition_json, chat_seq, proposed_at)
        VALUES (${otherOrg}, 'lp_theirs', 'theirs', 'their-chat', 'their-wake', 'leave', 0, '{}', 0, 0)`;
      const theirs = yield* LeadMoney.define(scope, {
        sourceEventId: asked,
        proposal: "lp_theirs",
      }).pipe(Effect.flip);
      assert.include(theirs, { reason: "not_found" });
    }).pipe(Effect.provide(layer)),
  );
});

const seedCountryCards = Effect.fn("MoneyTest.seedCountryCards")(function* () {
  const identity = yield* AvalonIdentity;
  const chats = yield* AvalonChatService;
  const sql = yield* SqlClient.SqlClient;
  const session = {
    sessionId: AuthSessionId.make("owner"),
    subject: "browser",
    method: "browser-session-cookie" as const,
    scopes: AuthStandardClientScopes,
  };
  yield* pairSession(session.sessionId);
  const [rhea] = yield* identity.resolve(session);
  assert.isDefined(rhea);
  const { orgId } = rhea!;
  const meera: PersonIdentity = { _tag: "person", orgId, personId: AvalonPersonId.make("meera") };
  const agentId = AvalonAgentId.make("chief");
  const threadId = ThreadId.make("chief-thread");
  yield* sql`UPDATE avalon_people SET display_name = 'Rhea', time_zone = 'UTC'
    WHERE org_id = ${orgId} AND person_id = ${rhea!.personId}`;
  yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, created_at, access, time_zone)
    VALUES (${orgId}, ${meera.personId}, 'meera', 'Meera', ${at}, 'co_owner', 'UTC'),
      (${orgId}, 'zoya', 'zoya', 'Zoya', ${at}, 'member', 'UTC')`;
  yield* scopesNamed(orgId);
  yield* sql`INSERT INTO avalon_agents (org_id, agent_id, display_name, role, owner_person_id, created_at)
    VALUES (${orgId}, ${agentId}, 'Chief of staff', 'lead', ${rhea!.personId}, ${at})`;
  const chat = yield* chats.createDirect(rhea!, { orgId, agentId });
  yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level_since, thread_id, models_json,
      worker_projects_json, owner_chat_id, domain)
    VALUES (${orgId}, ${agentId}, 'Chief of staff', 0, ${threadId}, '{}', '[]', ${chat.chatId}, 'chief-of-staff')`;
  yield* identity.registerAgentThread({ orgId, agentId, threadId });
  const cards = sql<{
    widgetId: AvalonWidgetId;
    who: string;
    state: string;
    closedAt: string | null;
  }>`
    SELECT w.widget_id AS "widgetId", m.person_id AS who, w.state_json AS state, w.closed_at AS "closedAt"
    FROM avalon_widgets w JOIN avalon_chat_members m ON m.org_id = w.org_id AND m.chat_id = w.chat_id
      AND m.principal_kind = 'person'
    WHERE w.org_id = ${orgId} AND w.type = 'country' ORDER BY w.updated_at, m.person_id`;
  const tick = Clock.currentTimeMillis.pipe(Effect.flatMap((now) => AvalonPulse.tick(orgId, now)));
  const waiting = sql<{ who: string }>`SELECT person_id AS who FROM avalon_waiting
    WHERE org_id = ${orgId} AND resolved_at IS NULL
      AND widget_id IN (SELECT widget_id FROM avalon_widgets WHERE org_id = ${orgId} AND type = 'country')
    ORDER BY person_id`;
  return { orgId, rhea: rhea!, meera, cards, tick, sql, waiting };
});
const runCountryCards = <A, E>(
  run: (
    ctx: Effect.Success<ReturnType<typeof seedCountryCards>>,
  ) => Effect.Effect<A, E, Services | FileSystem.FileSystem | ServerConfig>,
) =>
  Effect.andThen(
    TestClock.setTime(Date.UTC(2026, 10, 25, 10)),
    Effect.gen(function* () {
      const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
      const now = yield* Clock.currentTimeMillis;
      // These tests tick Pulse directly; advancing their clock must not replay server timers.
      return yield* TestClock.setTime(now).pipe(
        Effect.andThen(seedCountryCards()),
        Effect.flatMap(run),
        Effect.provide(TestClock.layer()),
        Effect.provideContext(services),
      );
    }).pipe(
      Effect.provide(
        Avalon.layer.pipe(
          Layer.provide(avalonSecretsTest),
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
          Layer.provideMerge(environment),
          Layer.provideMerge(authorityLayer),
          // A profile save may keep a logo upload's file.
          Layer.provideMerge(
            ServerConfig.layerTest(process.cwd(), { prefix: "avalon-country-cards-" }).pipe(
              Layer.provideMerge(NodeServices.layer),
            ),
          ),
        ),
      ),
    ),
  );

it.effect(
  "keeps an expense receipt directly, only for this company's owner level, without a chat",
  () =>
    runCountryCards(({ orgId, rhea, meera, sql }) =>
      Effect.gen(function* () {
        const chats = yield* AvalonChatService;
        const fs = yield* FileSystem.FileSystem;
        const { attachmentsDir } = yield* ServerConfig;
        yield* fs.makeDirectory(attachmentsDir, { recursive: true });
        const png = pngOf(40, 40);
        const upload: AvalonAttachment = {
          type: "image",
          id: createPendingAttachmentId(),
          name: "courier.png",
          mimeType: "image/png",
          sizeBytes: png.byteLength,
        };
        const pending = `${attachmentsDir}/${attachmentRelativePath(upload)}`;
        yield* fs.writeFile(pending, png);
        recordTestUploadOwner(attachmentsDir, upload.id, TEST_UPLOAD_OWNER);
        const input = {
          orgId,
          title: "Courier for samples",
          paidOn: "2026-11-12",
          amount: { minor: 235_000, currency: "INR" },
          receipt: [upload.id],
          receiptUpload: upload,
          clientRequestId: "direct-receipt",
        };
        const member = { ...rhea, personId: AvalonPersonId.make("zoya") };
        const messages = sql`SELECT message_id FROM avalon_messages WHERE org_id = ${orgId}`;
        const before = yield* messages;
        yield* Effect.flip(OwnerMoneyAnswers.newExpense([member], input, TEST_UPLOAD_OWNER));
        yield* Effect.flip(OwnerMoneyAnswers.newExpense([rhea], input, testUploadOwner("another")));
        yield* Effect.flip(
          OwnerMoneyAnswers.newExpense(
            [rhea],
            { ...input, category: "not-a-category" },
            TEST_UPLOAD_OWNER,
          ),
        );
        assert.isTrue(yield* fs.exists(pending));
        assert.isEmpty(yield* sql`SELECT 1 FROM avalon_kept_files`);
        const made = yield* OwnerMoneyAnswers.newExpense([rhea], input, TEST_UPLOAD_OWNER);
        assert.isFalse(yield* fs.exists(pending));
        assert.deepStrictEqual(
          yield* OwnerMoneyAnswers.newExpense([rhea], input, TEST_UPLOAD_OWNER),
          made,
        );
        yield* Effect.flip(
          OwnerMoneyAnswers.newExpense([rhea], { ...input, title: "Other" }, TEST_UPLOAD_OWNER),
        );
        assert.deepStrictEqual(yield* messages, before);
        const item = yield* OwnerWork.get([rhea], { orgId, key: made.expense });
        assert.lengthOf(item.files ?? [], 1);
        const file = item.files![0]!;
        assert.strictEqual(file.name, upload.name);
        assert.deepStrictEqual(
          yield* fs.readFile(`${attachmentsDir}/${file.attachmentId}.png`),
          png,
        );
        assert.isTrue(yield* chats.attachmentReadable(rhea, file.attachmentId));
        assert.isTrue(yield* chats.attachmentReadable(meera, file.attachmentId));
        const { receiptUpload: _dropped, ...plain } = input;
        yield* Effect.flip(
          OwnerMoneyAnswers.newExpense([meera], {
            ...plain,
            receipt: [file.attachmentId],
            clientRequestId: "reuse",
          }),
        );
        yield* Effect.flip(
          OwnerMoneyAnswers.newExpense(
            [meera],
            {
              ...input,
              receipt: [file.attachmentId],
              receiptUpload: { ...upload, id: file.attachmentId },
              clientRequestId: "reuse",
            },
            TEST_UPLOAD_OWNER,
          ),
        );
        assert.lengthOf(
          yield* sql`SELECT 1 FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'expenses'`,
          1,
        );
        assert.isFalse(yield* chats.attachmentReadable(member, file.attachmentId));
        assert.isFalse(
          yield* chats.attachmentReadable({ ...rhea, orgId: otherOrg }, file.attachmentId),
        );
        yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${orgId} AND person_id = ${meera.personId}`;
        assert.isFalse(yield* chats.attachmentReadable(meera, file.attachmentId));
        yield* sql`UPDATE avalon_people SET access = 'co_owner', removed_at = ${at} WHERE org_id = ${orgId} AND person_id = ${meera.personId}`;
        assert.isFalse(yield* chats.attachmentReadable(meera, file.attachmentId));
      }).pipe(
        Effect.provide(
          AttachmentStore.layer.pipe(
            Layer.provide(
              Layer.succeed(
                DocumentText.DocumentText,
                DocumentText.DocumentText.of({ ensure: () => Effect.undefined }),
              ),
            ),
          ),
        ),
      ),
    ),
);

describe("the company profile", () => {
  it.effect("asks in the chat the turn came from, so a co-owner's change reaches her", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      // A co-owner's own chat with the lead, and a turn her message woke there.
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('co-chat', ${orgId}, 'direct', 'co:lead', 1, ${at})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('co-owner', ${orgId}, 'co', 'Co', ${at}, 'co_owner')`;
      yield* scopesNamed(orgId);
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('co-chat-co', ${orgId}, 'co-chat', 'person', 'co-owner', 'owner', ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('co-chat-lead', ${orgId}, 'co-chat', 'agent', ${lead}, 'member', ${at})`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, status,
          created_at)
        VALUES ('msg-co', ${orgId}, 'co-chat', 1, 'human', 'co-owner', 'co-chat-co', 'owner',
          'text', 'Our trade name is Invented', '[]', 'posted', ${at})`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids, audience)
        VALUES ('wake-co', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running',
          '["event-co"]', 'owner_only')`;
      const event = {
        _tag: "chat.message",
        orgId,
        agentId: lead,
        eventId: "event-co",
        receivedAt: at,
        dedupeKey: null,
        provenance: { _tag: "human", personId: "co-owner", memberId: "co-chat-co" },
        chatId: "co-chat",
        messageId: "msg-co",
      };
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('event-co', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify(event)},
          0, 0, 'claimed', 'wake-co')`;
      yield* LeadMoney.profile(scope, {
        sourceEventId: "event-co",
        set: { tradeName: "Invented" },
      });
      const cards = yield* sql<{ chatId: string }>`SELECT w.chat_id AS "chatId"
        FROM avalon_profile_changes c JOIN avalon_widgets w ON w.widget_id = c.widget_id`;
      assert.deepStrictEqual(cards, [{ chatId: "co-chat" }]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps the owner's home currency and rates, which no agent card proposes", () =>
    Effect.gen(function* () {
      yield* seed;
      const set = yield* OwnerMoney.setCompanyProfile(people, {
        orgId,
        rev: 0,
        legalName: "Invented Private Limited",
      });
      // A profile stored before home currencies reads as rupees with no rates.
      assert.deepStrictEqual([set.homeCurrency, set.rates], ["INR", []]);
      const rated = yield* OwnerMoney.setCompanyProfile(people, {
        orgId,
        rev: set.rev,
        rates: [{ currency: "USD", rate: "84.25", asOf: "2026-11-10" }],
      });
      assert.deepStrictEqual(rated.rates, [{ currency: "USD", rate: "84.25", asOf: "2026-11-10" }]);
      const unrated = yield* OwnerMoney.setCompanyProfile(people, {
        orgId,
        rev: rated.rev,
        rates: [],
      });
      assert.deepStrictEqual([unrated.rates, unrated.legalName], [[], "Invented Private Limited"]);
      // Rates never reach what an agent is shown it could change.
      assert.deepStrictEqual(
        changeLines(unrated, { homeCurrency: "USD", rates: [], pan: "ABCDE1234F" }),
        ["PAN: none → ABCDE1234F"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("writes its people's times on its country's clock, en-GB's where it has none", () =>
    Effect.gen(function* () {
      yield* seed;
      const at = Date.UTC(2026, 10, 17, 9, 5);
      const line = waitLine(orgId, at);
      // A company that never set one keeps rupees, and so India's 12-hour clock.
      assert.match(yield* line, /after \d{1,2}:35 [ap]m;/);
      let rev = 0;
      for (const [home, clock] of [
        ["GBP", /after \d{2}:35;/],
        ["USD", /after \d{1,2}:35 [AP]M;/],
        ["EUR", /after \d{2}:35;/],
        ["INR", /after \d{1,2}:35 [ap]m;/],
      ] as const) {
        rev = (yield* OwnerMoney.setCompanyProfile(people, { orgId, rev, homeCurrency: home })).rev;
        assert.match(yield* line, clock, home);
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("gives a new expenses list the ways its company's country pays", () =>
    Effect.gen(function* () {
      yield* seed;
      const paidWith = Effect.gen(function* () {
        const proposal = yield* proposalFor(orgId, { template: "expenses" });
        assert(proposal._tag === "new");
        return proposal.definition.fields.find((field) => field.key === "paidWith")?.choices;
      });
      // A company that never set one keeps the default home currency, rupees, and so India's.
      assert.deepStrictEqual(yield* paidWith, ["card", "upi", "bank", "cash"]);
      let rev = 0;
      for (const [home, ways] of [
        ["USD", ["card", "ach", "wire", "check", "cash"]],
        ["GBP", ["card", "bank", "direct debit", "cash"]],
        ["EUR", ["card", "bank", "cash"]],
        ["INR", ["card", "upi", "bank", "cash"]],
      ] as const) {
        rev = (yield* OwnerMoney.setCompanyProfile(people, { orgId, rev, homeCurrency: home })).rev;
        assert.deepStrictEqual(yield* paidWith, ways, home);
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "reading invoices in a company with none answers empty with the note and creates nothing",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* turn(1, "Show invoices");
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
          updated_by_kind, updated_by_id)
        VALUES (${orgId}, ${yield* newCompanyProfileJson}, 1, 0, 'person', ${ownerId})`;
        for (const list of ["invoices", "quotes"]) {
          const result = yield* RecordReads.query(scope, { list });
          assert.include(result, {
            total: 0,
            note: `No ${list} yet: the list is made with the first one.`,
          });
          assert.deepStrictEqual(result.records, []);
          assert.isUndefined(yield* listDef(orgId, list));
        }
      }).pipe(Effect.provide(layer)),
  );

  it.effect("records no money for a company created now until its country is chosen", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      // The row `bootstrapIdentity` writes for a company it creates (`chat/AvalonIdentity.test.ts`).
      yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
          updated_by_kind, updated_by_id)
        VALUES (${orgId}, ${yield* newCompanyProfileJson}, 1, 0, 'person', ${ownerId})`;
      const refusal = countryFirstMessage("Owner");
      const invoice = (sourceEventId: string) =>
        LeadWork.create(scope, {
          sourceEventId,
          records: [
            { list: "clients", title: "Invented Kestrel" },
            {
              list: "invoices",
              title: "Invented brand kit",
              client: "Invented Kestrel",
              amount: "1,200",
            },
          ],
        });
      const expense = (sourceEventId: string) =>
        LeadWork.create(scope, {
          sourceEventId,
          records: [
            { list: "expenses", title: "Invented fonts", amount: "40", category: "software" },
          ],
        });
      const budget = (sourceEventId: string) =>
        LeadMoney.budget(scope, { sourceEventId, category: "travel", limit: "500" });
      const ownersBudget = OwnerMoneyAnswers.setBudget(people, {
        orgId,
        category: "travel",
        project: null,
        currency: "GBP",
        limitMinor: 50_000,
        clientRequestId: "new-company-budget",
      });
      const goal = (clientRequestId: string) =>
        Goals.save(people, {
          orgId,
          title: "Invented revenue",
          measure: "revenue_received",
          target: "5,000",
          startsOn: "2026-11-01",
          dueOn: "2026-12-31",
          clientRequestId,
        });
      // Each call keeps its own type: a list of them makes the checker pick one for all.
      const said = <A, R>(call: Effect.Effect<A, { readonly message: string }, R>) =>
        Effect.map(Effect.flip(call), (error) => error.message);
      const refusedIn = (sourceEventId: string) =>
        Effect.all([
          said(invoice(sourceEventId)),
          said(expense(sourceEventId)),
          said(budget(sourceEventId)),
          said(ownersBudget),
          said(goal("new-company-goal")),
        ]);
      // A batch, such as a client with its invoice, saved nothing; one entry wasn't created.
      const saved = countryFirstMessage("Owner", { saved: true });
      // The agent answering the owner's own message is told he chooses it, not to ask him.
      const answered = countryFirstMessage("Owner", { answeringChooser: true });
      const answeredSaved = countryFirstMessage("Owner", { saved: true, answeringChooser: true });
      assert.include(
        answered,
        "The person you're answering chooses it themselves, in Settings, Company details: tell them so in your reply, naming no currency for the amount. Avalon Flow wakes you here once it is chosen, so they needn't tell you.",
      );
      assert.notInclude(answered, "Ask Owner");
      // A budget's limit is a change to a setting: nothing was saved.
      const refused = [answeredSaved, answered, answeredSaved, refusal, refusal];
      const asked = yield* turn(1, "Invoice Invented Kestrel 1,200 for the brand kit");
      assert.deepStrictEqual(yield* refusedIn(asked), refused);
      // A task works as before; an amount on it is money, and waits too.
      const task = yield* OwnerWork.create(people, {
        orgId,
        title: "Invented: send the brand kit",
        clientRequestId: "new-company-task",
      });
      const priced = OwnerWork.update(people, {
        orgId,
        key: task.key,
        rev: task.rev,
        amount: { minor: 120_000, currency: "GBP" },
      });
      assert.strictEqual((yield* Effect.flip(priced)).message, saved);
      // Dates and a deadline with no fee work; a fee waits. A list asked for now takes no currency.
      yield* defined(2, { template: "dates" });
      const renewals = yield* turn(4, "Track the domain renewal");
      const deadline = (title: string, amount?: string) =>
        LeadWork.create(scope, {
          sourceEventId: renewals,
          records: [
            {
              list: "dates",
              title,
              due: "2026-12-31",
              category: "renewal",
              ...(amount === undefined ? {} : { amount }),
            },
          ],
        });
      yield* deadline("Invented domain renewal");
      assert.strictEqual(yield* said(deadline("Invented licence renewal", "90")), answered);
      // A turn no person started (a routine) still names who chooses it.
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids, audience)
        VALUES ('wake-routine', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running',
          '["event-routine"]', 'owner_only')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('event-routine', ${orgId}, ${lead}, 'schedule.fired', 'P0', ${JSON.stringify({
          _tag: "schedule.fired",
          provenance: { _tag: "system" },
        })}, 0, 0, 'claimed', 'wake-routine')`;
      assert.strictEqual(
        yield* said(
          LeadWork.create(scope, {
            sourceEventId: "event-routine",
            records: [{ list: "dates", title: "Invented fee", due: "2026-12-31", amount: "90" }],
          }),
        ),
        refusal,
      );
      const tracking = yield* turn(5, "Start tracking expenses");
      const expenses = yield* LeadMoney.define(scope, {
        sourceEventId: tracking,
        template: "expenses",
      });
      assert.strictEqual(expenses.status, "proposed");
      assert.deepStrictEqual(
        yield* sql`SELECT register_id AS list FROM avalon_records ORDER BY register_id`,
        [{ list: "dates" }, { list: "work" }],
      );
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_money_budgets`, 0);

      // A logo, the owner's Confirm on a details card, a save with no country: still waiting.
      const owner = { _tag: "person" as const, personId: ownerId };
      yield* setProfile(
        orgId,
        owner,
        {
          logo: {
            attachmentId: `${STORED_ID.attachmentDash}invented-png`,
            name: "logo.png",
            mimeType: "image/png",
            width: 400,
            height: 120,
            bytes: 1_000,
            sha256: "a".repeat(64),
          },
        },
        undefined,
      );
      yield* LeadMoney.profile(scope, {
        sourceEventId: tracking,
        set: { legalName: "Invented Kestrel Limited" },
      });
      const [card] = yield* sql<{ widgetId: string }>`SELECT widget_id AS "widgetId"
        FROM avalon_profile_changes`;
      yield* answerChange({
        orgId,
        widgetId: card!.widgetId,
        personId: ownerId,
        confirmed: true,
        via: "tap",
        now: NOW,
      });
      const rev = () => readProfile(orgId).pipe(Effect.map((one) => one.rev));
      yield* OwnerMoney.setCompanyProfile(people, {
        orgId,
        rev: yield* rev(),
        address: "1 Invented Road",
      });
      yield* OwnerMoney.setCompanyProfile(people, { orgId, rev: yield* rev(), country: null });
      assert.deepInclude(yield* readProfile(orgId), {
        legalName: "Invented Kestrel Limited",
        address: "1 Invented Road",
        country: null,
      });
      assert.isTrue(yield* countryNeeded(orgId));
      assert.deepStrictEqual(yield* refusedIn(yield* turn(6, "Invoice Invented Kestrel")), refused);

      yield* OwnerMoney.setCompanyProfile(people, { orgId, rev: yield* rev(), country: "GB" });
      assert.isFalse(yield* countryNeeded(orgId));
      // The list asked for before is made in pounds; so is Dates, made while waiting.
      const yes = yield* turn(7, "Yes, go ahead");
      yield* LeadMoney.define(scope, { sourceEventId: yes, proposal: expenses.proposal! });
      yield* defined(8, { template: "invoices" });
      const again = yield* turn(10, "Invoice Invented Kestrel 1,200 for the brand kit");
      yield* LeadWork.create(scope, {
        sourceEventId: again,
        records: [
          { list: "clients", title: "Invented Kestrel" },
          {
            list: "invoices",
            title: "Invented brand kit",
            client: "Invented Kestrel",
            amount: "1,200",
          },
          { list: "expenses", title: "Invented fonts", amount: "40", category: "software" },
          { list: "dates", title: "Invented licence renewal", due: "2026-12-31", amount: "90" },
        ],
      });
      yield* LeadMoney.budget(scope, { sourceEventId: again, category: "travel", limit: "500" });
      yield* goal("country-chosen-goal");
      assert.deepStrictEqual(
        yield* sql`SELECT register_id AS list, currency FROM avalon_records
          WHERE amount_minor IS NOT NULL ORDER BY register_id`,
        [
          { list: "dates", currency: "GBP" },
          { list: "expenses", currency: "GBP" },
          { list: "invoices", currency: "GBP" },
        ],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT json_extract(fields_json, '$.target.currency') AS currency
          FROM avalon_records WHERE register_id = 'goals'`,
        [{ currency: "GBP" }],
      );
      assert.deepStrictEqual(yield* sql`SELECT currency FROM avalon_money_budgets`, [
        { currency: "GBP" },
      ]);
      assert.deepStrictEqual(
        yield* sql`SELECT register_id AS list, json_extract(definition_json, '$.currency')
            AS currency, json_extract(definition_json, '$.currencyPending') AS waiting
          FROM avalon_registers WHERE built_in = 0 ORDER BY register_id`,
        [
          { list: "dates", currency: "GBP", waiting: null },
          { list: "expenses", currency: "GBP", waiting: null },
          { list: "invoices", currency: "GBP", waiting: null },
        ],
      );
      // Asked for while waiting, Expenses has no country's ways to pay: no UPI in the UK.
      assert.deepStrictEqual(yield* paidWith("expenses"), ["card", "bank", "cash"]);
      // Once chosen, it never waits again, even saved with no country.
      yield* OwnerMoney.setCompanyProfile(people, { orgId, rev: yield* rev(), country: null });
      assert.isFalse(yield* countryNeeded(orgId));
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "an owner's invoice create with no country posts the country card once; a teammate's does not",
    () =>
      runCountryCards(({ orgId, rhea, cards, sql }) =>
        Effect.gen(function* () {
          const agentId = AvalonAgentId.make("chief");
          const threadId = ThreadId.make("chief-thread");
          const thread = { ...scope.thread!, threadId };
          const toolkit = yield* AvalonWorkToolkit;
          const chats = yield* AvalonChatService;
          const identity = yield* AvalonIdentity;
          yield* sql`INSERT INTO avalon_company_profile
            (org_id, profile_json, rev, updated_at, updated_by_kind, updated_by_id)
          VALUES (${orgId}, ${yield* newCompanyProfileJson}, 1, 0, 'person', ${rhea.personId})
          ON CONFLICT(org_id) DO UPDATE SET profile_json = excluded.profile_json`;
          assert.isTrue(yield* countryNeeded(orgId));
          const zoya = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") };
          for (const [index, person] of [zoya, rhea].entries()) {
            const { chatId } = yield* chats.createDirect(person, { orgId, agentId });
            const [member] = yield* sql<{
              id: string;
            }>`SELECT member_id AS id FROM avalon_chat_members
            WHERE org_id = ${orgId} AND chat_id = ${chatId} AND person_id = ${person.personId}`;
            const wakeupId = `invoice-wake-${index}`;
            const eventId = `invoice-event-${index}`;
            const messageId = `invoice-ask-${index}`;
            yield* sql`UPDATE avalon_wakeups SET status = 'completed'
            WHERE org_id = ${orgId} AND status = 'running'`;
            yield* sql`UPDATE avalon_chats SET last_seq = last_seq + 1
            WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
            yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
              author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
            SELECT ${messageId}, ${orgId}, ${chatId}, last_seq, 'human', ${person.personId},
              ${member!.id}, 'member', 'text', 'Invoice Juniper Cold Chain 75.', '[]', 'posted', ${at}
            FROM avalon_chats WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
            yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
              started_at, status, event_ids, audience)
            VALUES (${wakeupId}, ${orgId}, ${agentId}, ${threadId}, 'test', 0, 'running',
              ${JSON.stringify([eventId])}, ${index === 0 ? "shared" : "owner_only"})`;
            const event = {
              _tag: "chat.message",
              orgId,
              agentId,
              eventId,
              receivedAt: at,
              dedupeKey: null,
              provenance: { _tag: "human", personId: person.personId, memberId: member!.id },
              chatId,
              messageId,
            };
            yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
              received_at, queued_at, state, wakeup_id)
            VALUES (${eventId}, ${orgId}, ${agentId}, 'chat.message', 'P0',
              ${JSON.stringify(event)}, 0, 0, 'claimed', ${wakeupId})`;
            const call = toolkit
              .handle("record_create", {
                sourceEventId: eventId,
                records: [{ list: "invoices", title: "Invented training", amount: "75" }],
              })
              .pipe(Stream.unwrap, Stream.run(Sink.last()), Effect.flatMap(Effect.fromOption));
            for (const _ of [1, 2]) {
              const made = yield* call.pipe(
                Effect.provideService(McpInvocationContext, { ...scope, thread }),
                Effect.provideService(AvalonIdentity, {
                  ...identity,
                  resolveAgent: () =>
                    Effect.succeed({
                      _tag: "agent",
                      orgId,
                      agentId,
                      threadId,
                      ownerPersonId: rhea.personId,
                    }),
                }),
                Effect.provide(
                  Layer.mock(ThreadManagementService)({
                    getThreadShell: () =>
                      Effect.succeed({
                        deletedAt: null,
                        archivedAt: null,
                        activeRunId: "fixture",
                        providerInstanceId: thread.providerInstanceId,
                        runtimeMode: "full-access",
                        interactionMode: "default",
                      } as never),
                  }),
                ),
              );
              if (index === 1) {
                assert.deepStrictEqual(made.encodedResult, {
                  _tag: "AvalonChatError",
                  reason: "invalid_state",
                  message: countryFirstMessage("Rhea", { answeringChooser: true }),
                });
                assert.isTrue(made.isFailure);
              }
            }
            assert.deepStrictEqual(
              (yield* cards).map((card) => card.who),
              index === 0 ? [] : [rhea.personId],
            );
          }
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              HandlersLayer.layer(workHandlers),
              ServerConfig.layerTest(process.cwd(), { prefix: "avalon-country-mcp-" }),
            ).pipe(Layer.provideMerge(NodeServices.layer)),
          ),
        ),
      ),
  );

  it.effect("asks only the owners of an older company without a country, once", () =>
    runCountryCards(({ orgId, rhea, meera, cards, tick, sql, waiting }) =>
      Effect.gen(function* () {
        const usdCountries = Object.keys(COUNTRY_CURRENCIES).filter(
          (code) => COUNTRY_CURRENCIES[code] === "USD",
        );
        const writer = { _tag: "person" as const, personId: rhea.personId };
        yield* sql`DELETE FROM avalon_company_profile WHERE org_id = ${orgId}`;
        yield* tick;
        assert.isEmpty(yield* cards);
        yield* setProfile(
          orgId,
          writer,
          { tradeName: "Ambermill", homeCurrency: "INR" },
          undefined,
        );
        yield* tick;
        assert.isEmpty(yield* cards);
        yield* sql`UPDATE avalon_company_profile SET profile_json = ${yield* newCompanyProfileJson}
          WHERE org_id = ${orgId}`;
        yield* tick;
        assert.isEmpty(yield* cards);
        yield* sql`DELETE FROM avalon_company_profile WHERE org_id = ${orgId}`;
        yield* setProfile(
          orgId,
          writer,
          { tradeName: "Ambermill", homeCurrency: "USD" },
          undefined,
        );
        // Quiet hours silence Meera's alert only; both owners get the card right away, once.
        yield* sql`UPDATE avalon_people SET quiet_hours_json = '{"from":"09:00","to":"11:00"}'
          WHERE org_id = ${orgId} AND person_id = ${meera.personId}`;
        yield* tick;
        assert.deepStrictEqual(
          (yield* cards).map((card) => card.who).sort(),
          [rhea.personId, meera.personId].sort(),
        );
        yield* sql`UPDATE avalon_people SET quiet_hours_json = NULL
          WHERE org_id = ${orgId} AND person_id = ${meera.personId}`;
        yield* tick;
        const open = yield* cards;
        assert.deepStrictEqual(
          open.map((card) => card.who).sort(),
          [rhea.personId, meera.personId].sort(),
        );
        assert.notInclude(
          open.map((card) => card.who),
          "zoya",
        );
        for (const card of open) {
          assert.isNull(card.closedAt);
          assert.deepStrictEqual(JSON.parse(card.state), {
            company: "Ambermill",
            round: 1,
            question: "Which country is Ambermill in? It sets tax words and date formats.",
            fits: usdCountries,
          });
        }
        assert.deepStrictEqual(
          yield* waiting,
          [rhea.personId, meera.personId].sort().map((who) => ({ who })),
        );
        const meeraCard = open.find((card) => card.who === meera.personId)!;
        const rheaCard = open.find((card) => card.who === rhea.personId)!;
        const choose = (country: string) => ({
          orgId,
          widgetId: meeraCard.widgetId,
          answer: { _tag: "country" as const, country },
        });
        const invalid = yield* answerCountryCard([meera], choose("XX")).pipe(Effect.flip);
        assert.strictEqual(
          invalid.message,
          "Country: XX isn't a country Avalon Flow knows. Write its two-letter code, like GB, US or IN.",
        );
        assert.deepStrictEqual(yield* cards, open);
        yield* OwnerMoney.setCompanyProfile([rhea], {
          orgId,
          rev: (yield* readProfile(orgId)).rev,
          homeCurrency: "CAD",
        });
        const saved = yield* answerCountryCard([meera], choose("US"));
        assert.strictEqual(saved.homeCurrency, "CAD");
        assert.strictEqual(saved.country, "US");
        assert.strictEqual((yield* readProfile(orgId)).country, "US");
        const closed = yield* cards;
        for (const card of closed) {
          assert.isNotNull(card.closedAt);
          assert.deepStrictEqual(JSON.parse(card.state), {
            company: "Ambermill",
            round: 1,
            question: "Which country is Ambermill in? It sets tax words and date formats.",
            fits: usdCountries,
            answered: { _tag: "chose", by: "Meera", country: "US" },
          });
        }
        assert.isEmpty(yield* waiting);
        const refusal = yield* answerCountryCard([rhea], {
          ...choose("GB"),
          widgetId: rheaCard.widgetId,
        }).pipe(Effect.flip);
        assert.strictEqual(refusal.reason, "invalid_state");
        assert.strictEqual(
          refusal.message,
          "Meera already chose United States. Change it in Settings, Company details.",
        );
        assert.deepStrictEqual(yield* answerCountryCard([meera], choose("US")), saved);
        assert.deepStrictEqual(yield* cards, closed);
      }),
    ),
  );

  it.effect("a card put off with Not now says so once Settings sets the country", () =>
    runCountryCards(({ orgId, rhea, meera, cards, tick }) =>
      Effect.gen(function* () {
        const saved = yield* setProfile(
          orgId,
          rhea,
          { homeCurrency: "CAD", gstin: "27AAPFT1234C1Z2" },
          undefined,
        );
        yield* tick;
        const first = yield* cards;
        // A tax number says its country, whatever the currency.
        for (const card of first) assert.deepStrictEqual(JSON.parse(card.state).fits, ["IN"]);
        yield* answerCountryCard([rhea], {
          orgId,
          widgetId: first.find((card) => card.who === rhea.personId)!.widgetId,
          answer: { _tag: "not_now" },
        });
        const closedAt = (yield* cards).map((card) => card.closedAt);
        yield* OwnerMoney.setCompanyProfile([meera], { orgId, rev: saved.rev, country: "CA" });
        yield* TestClock.adjust(60_000);
        yield* tick;
        const after = yield* cards;
        assert.lengthOf(after, 2);
        for (const card of after)
          assert.deepInclude(JSON.parse(card.state), { answered: { _tag: "set", country: "CA" } });
        assert.deepStrictEqual(
          after.map((card) => card.closedAt),
          closedAt,
        );
        yield* tick;
        assert.deepStrictEqual(yield* cards, after);
      }),
    ),
  );

  it.effect("asks again after thirty days, then stops after a second Not now", () =>
    runCountryCards(({ orgId, rhea, meera, cards, tick, sql }) =>
      Effect.gen(function* () {
        const roundDelay = 30 * 24 * 60 * 60 * 1000;
        const state = sql<{
          ask: string;
          rev: number;
        }>`SELECT json_extract(profile_json, '$.countryAsk')
            AS ask, rev FROM avalon_company_profile WHERE org_id = ${orgId}`;
        const saved = yield* setProfile(orgId, rhea, { homeCurrency: "CAD" }, undefined);
        yield* tick;
        const first = yield* cards;
        assert.lengthOf(first, 2);
        for (const card of first) assert.deepStrictEqual(JSON.parse(card.state).fits, ["CA"]);
        assert.deepStrictEqual(yield* state, [
          { ask: JSON.stringify({ round: 1, nextAt: null }), rev: saved.rev },
        ]);
        const postpone = (widgetId: AvalonWidgetId) =>
          answerCountryCard([rhea], { orgId, widgetId, answer: { _tag: "not_now" } });
        const firstId = first.find((card) => card.who === rhea.personId)!.widgetId;
        const nextAt = (yield* Clock.currentTimeMillis) + roundDelay;
        yield* postpone(firstId);
        const deferred = yield* cards;
        for (const card of deferred) {
          assert.isNotNull(card.closedAt);
          assert.deepInclude(JSON.parse(card.state), {
            answered: { _tag: "not_now", by: "Rhea", round: 1 },
          });
        }
        assert.deepStrictEqual(yield* state, [
          { ask: JSON.stringify({ round: 1, nextAt }), rev: saved.rev },
        ]);
        const edited = yield* OwnerMoney.setCompanyProfile([meera], {
          orgId,
          rev: saved.rev,
          address: "1 Mill Road",
        });
        assert.deepStrictEqual(yield* state, [
          { ask: JSON.stringify({ round: 1, nextAt }), rev: edited.rev },
        ]);

        yield* TestClock.adjust(roundDelay - 1);
        yield* tick;
        assert.deepStrictEqual(yield* cards, deferred);
        yield* TestClock.adjust(1);
        yield* tick;
        const second = (yield* cards).filter((card) => card.closedAt === null);
        assert.lengthOf(second, 2);
        for (const card of second) assert.strictEqual(JSON.parse(card.state).round, 2);
        const secondId = second.find((card) => card.who === rhea.personId)!.widgetId;
        assert.deepStrictEqual(yield* postpone(secondId), edited);
        assert.deepStrictEqual(yield* state, [
          { ask: JSON.stringify({ round: 2, nextAt: null, done: true }), rev: edited.rev },
        ]);
        const finished = yield* cards;
        assert.lengthOf(finished, 4);
        for (const card of finished.filter((one) =>
          second.some((original) => one.widgetId === original.widgetId),
        )) {
          assert.isNotNull(card.closedAt);
          assert.deepInclude(JSON.parse(card.state), {
            answered: { _tag: "not_now", by: "Rhea", round: 2 },
          });
        }
        yield* TestClock.adjust(roundDelay);
        assert.deepStrictEqual(yield* postpone(secondId), edited);
        yield* tick;
        assert.deepStrictEqual(yield* cards, finished);
      }),
    ),
  );

  it.effect("wakes each agent refused for want of the country once, where it was refused", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      for (const org of [orgId, otherOrg])
        yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
            updated_by_kind, updated_by_id)
          VALUES (${org}, ${yield* newCompanyProfileJson}, 1, 0, 'person', ${ownerId})`;
      // A co-owner's own chat with the lead.
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('co-chat', ${orgId}, 'direct', 'co:lead', 1, ${at})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('co-owner', ${orgId}, 'co', 'Co', ${at}, 'co_owner')`;
      yield* scopesNamed(orgId);
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('co-chat-co', ${orgId}, 'co-chat', 'person', 'co-owner', 'owner', ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
        VALUES ('co-chat-lead', ${orgId}, 'co-chat', 'agent', ${lead}, 'member', ${at})`;
      const expense = (sourceEventId: string) =>
        LeadWork.create(scope, {
          sourceEventId,
          records: [{ title: "Invented fonts", amount: "40" }],
        }).pipe(Effect.flip);

      const asked = yield* turn(1, "Record the fonts, 40");
      // The agent reads no currency, country, year or tax Avalon would only have assumed.
      const read = yield* LeadMoney.profile(scope, {});
      for (const key of ["homeCurrency", "country", "financialYearStartMonth", "tax", "rates"])
        assert.notProperty(read.profile, key);
      assert.strictEqual(
        JSON.stringify(read),
        JSON.stringify({
          profile: {
            brand: { primaryColor: null, secondaryColor: null, font: null, footer: null },
          },
          rev: 0,
          countryNeeded: COUNTRY_NEEDED,
          sensitive: true,
        }),
      );

      // Refused twice in the owner's chat and once in the co-owner's: each chat is noted once,
      // although every call failed.
      assert.include(yield* expense(asked), { reason: "invalid_state" });
      assert.include(yield* expense(asked), { reason: "invalid_state" });
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, status,
          created_at)
        VALUES ('msg-co', ${orgId}, 'co-chat', 1, 'human', 'co-owner', 'co-chat-co', 'owner',
          'text', 'Record the printing, 90', '[]', 'posted', ${at})`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids, audience)
        VALUES ('wake-co', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running',
          '["event-co"]', 'owner_only')`;
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('event-co', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify({
          _tag: "chat.message",
          orgId,
          agentId: lead,
          eventId: "event-co",
          receivedAt: at,
          dedupeKey: null,
          provenance: { _tag: "human", personId: "co-owner", memberId: "co-chat-co" },
          chatId: "co-chat",
          messageId: "msg-co",
        })}, 0, 0, 'claimed', 'wake-co')`;
      assert.include(yield* expense("event-co"), { reason: "invalid_state" });
      const waiting = sql<{ waiting: string | null }>`SELECT json_extract(profile_json,
          '$.countryWaiting') AS waiting FROM avalon_company_profile WHERE org_id = ${orgId}`;
      const noted = [
        { agentId: lead, chatId: "lead-chat", personId: ownerId, wakeupId: "wake-1" },
        { agentId: lead, chatId: "co-chat", personId: "co-owner", wakeupId: "wake-co" },
      ];
      assert.deepStrictEqual(JSON.parse((yield* waiting)[0]!.waiting!), noted);
      const wakes = sql<{ json: string }>`SELECT json FROM avalon_events
        WHERE tag = 'deferral.due' ORDER BY event_id`;

      // A save that sets no country wakes nobody and keeps the list.
      const rev = () => readProfile(orgId).pipe(Effect.map((one) => one.rev));
      yield* OwnerMoney.setCompanyProfile(people, { orgId, rev: yield* rev(), address: "1 Road" });
      assert.lengthOf(yield* wakes, 0);
      assert.deepStrictEqual(JSON.parse((yield* waiting)[0]!.waiting!), noted);

      // Another company waits too.
      yield* rememberRefused({
        orgId: otherOrg,
        agentId: "their-lead",
        chatId: "their-chat",
        personId: null,
        wakeupId: "their-wake",
      });
      const theirs = yield* sql`SELECT profile_json AS json
        FROM avalon_company_profile WHERE org_id = ${otherOrg}`;

      // Past the 50 that used to be kept: every one waiting is remembered, and woken below.
      for (let at = 0; at < 60; at += 1)
        yield* rememberRefused({
          orgId,
          agentId: lead,
          chatId: `extra-chat-${at}`,
          personId: ownerId,
          wakeupId: `extra-wake-${at}`,
        });
      // Choosing it wakes each once, in the chat it was refused in, and clears the list.
      const chosen = { orgId, rev: yield* rev(), country: "GB" } as const;
      yield* OwnerMoney.setCompanyProfile(people, chosen);
      const woken = () =>
        Effect.map(wakes, (rows) =>
          rows.map((row) => {
            const { eventId: _id, receivedAt: _at, ...event } = JSON.parse(row.json);
            return event;
          }),
        );
      const subject = { type: "country", country: "GB", currency: "GBP" };
      const expected = [
        {
          _tag: "deferral.due",
          orgId,
          agentId: lead,
          provenance: { _tag: "system" },
          dedupeKey: "country-chosen:lead:co-chat",
          subject,
          lateByMs: 0,
          askedIn: ["wake-co"],
          chatId: "co-chat",
          origin: { agentId: lead, chatId: "co-chat", personId: "co-owner" },
        },
        {
          _tag: "deferral.due",
          orgId,
          agentId: lead,
          provenance: { _tag: "system" },
          dedupeKey: "country-chosen:lead:lead-chat",
          subject,
          lateByMs: 0,
          askedIn: ["wake-1"],
        },
      ];
      const all = yield* woken();
      const extra = (event: { readonly dedupeKey: string }) =>
        event.dedupeKey.startsWith("country-chosen:lead:extra-chat-");
      assert.strictEqual(all.filter(extra).length, 60);
      assert.sameDeepMembers(
        all.filter((event) => !extra(event)),
        expected,
      );
      assert.deepStrictEqual(yield* waiting, [{ waiting: null }]);
      assert.strictEqual(
        countryChosenLine("GB", "GBP"),
        "This company's country is chosen now: GB, so Avalon Flow keeps its books in GBP. What Avalon Flow refused you before for want of it can be recorded now.",
      );

      // The same save again, and a later one, wake nobody more; nor is the other company touched.
      yield* OwnerMoney.setCompanyProfile(people, chosen);
      yield* OwnerMoney.setCompanyProfile(people, {
        orgId,
        rev: yield* rev(),
        tradeName: "Ambermill",
      });
      assert.sameDeepMembers(yield* woken(), all);
      assert.deepStrictEqual(
        yield* sql`SELECT profile_json AS json FROM avalon_company_profile WHERE org_id = ${otherOrg}`,
        theirs,
      );

      // Its turn, woken in the owner's chat, records what was refused, in pounds.
      const [own] = yield* sql<{ eventId: string }>`SELECT event_id AS "eventId" FROM avalon_events
        WHERE dedupe_key = 'country-chosen:lead:lead-chat'`;
      yield* sql`UPDATE avalon_wakeups SET status = 'completed' WHERE status = 'running'`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids, audience)
        VALUES ('wake-country', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running',
          ${JSON.stringify([own!.eventId])}, 'owner_only')`;
      yield* sql`UPDATE avalon_events SET state = 'claimed', wakeup_id = 'wake-country'
        WHERE event_id = ${own!.eventId}`;
      yield* LeadWork.create(scope, {
        sourceEventId: own!.eventId,
        records: [{ title: "Invented fonts", amount: "40" }],
      });
      assert.deepStrictEqual(
        yield* sql`SELECT amount_minor AS minor, currency FROM avalon_records
          WHERE amount_minor IS NOT NULL`,
        [{ minor: 4000, currency: "GBP" }],
      );
      // Once chosen, the agent reads the company's currency and country as any company's.
      const after = yield* LeadMoney.profile(scope, {});
      assert.notProperty(after, "countryNeeded");
      assert.propertyVal(after.profile, "homeCurrency", "GBP");
      assert.propertyVal(after.profile, "country", "GB");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("gives a new company the currency of whichever country it chooses first", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
          updated_by_kind, updated_by_id)
        VALUES (${orgId}, ${yield* newCompanyProfileJson}, 1, 0, 'person', ${ownerId})`;
      yield* defined(2, { template: "dates" });
      yield* defined(6, { template: "expenses" });
      // A code that names no country is refused, and the company still waits.
      const unknown = OwnerMoney.setCompanyProfile(people, { orgId, rev: 0, country: "XX" });
      assert.strictEqual(
        (yield* Effect.flip(unknown)).message,
        "Country: XX isn't a country Avalon Flow knows. Write its two-letter code, like GB, US or IN.",
      );
      assert.isTrue(yield* countryNeeded(orgId));
      // Japan has no row of its own in Avalon's regions: its yen, a calendar year and no tax.
      yield* OwnerMoney.setCompanyProfile(people, { orgId, rev: 0, country: "JP" });
      assert.deepInclude(yield* readProfile(orgId), {
        country: "JP",
        homeCurrency: "JPY",
        financialYearStartMonth: 1,
        tax: null,
      });
      const renewals = yield* turn(8, "Track the domain renewal");
      yield* LeadWork.create(scope, {
        sourceEventId: renewals,
        records: [
          { list: "dates", title: "Invented licence renewal", due: "2026-12-31", amount: "9000" },
        ],
      });
      assert.deepStrictEqual(
        yield* sql`SELECT amount_minor AS minor, currency FROM avalon_records
          WHERE amount_minor IS NOT NULL`,
        [{ minor: 9_000, currency: "JPY" }],
      );
      assert.deepStrictEqual(
        yield* sql`SELECT register_id AS list, json_extract(definition_json, '$.currency') AS currency
          FROM avalon_registers WHERE built_in = 0 ORDER BY register_id`,
        [
          { list: "dates", currency: "JPY" },
          { list: "expenses", currency: "JPY" },
        ],
      );
      // Made while waiting, it keeps the ways any company pays, not the placeholder's UPI.
      assert.deepStrictEqual(yield* paidWith("expenses"), ["card", "bank", "cash"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "reads a profile stored before countries by its currency, and a new country as its own",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const nobank = {
          accountName: null,
          accountNumber: null,
          bankName: null,
          branch: null,
          upi: null,
        };
        // Shaped as an Indian company's profile is stored today: no country, year or tax.
        const before = {
          legalName: "Ambermill Private Limited",
          tradeName: null,
          address: null,
          gstin: "29ABCDE1234F1Z5",
          pan: null,
          placeOfSupply: "Karnataka",
          sac: "998314",
          bank: { ...nobank, ifsc: "ABCD0123456" },
          homeCurrency: "INR",
          rates: [],
        };
        yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
          updated_by_kind, updated_by_id)
        VALUES (${orgId}, ${JSON.stringify(before)}, 1, ${NOW}, 'person', 'cos-owner')`;
        const read = () => OwnerMoney.companyProfile(people, { orgId });
        const filings = Effect.gen(function* () {
          const proposal = yield* proposalFor(orgId, { template: "dates" });
          assert(proposal._tag === "new");
          return {
            categories: proposal.definition.categories.slice(0, 2),
            labels: proposal.definition.categoryLabels ?? {},
          };
        });
        const year = Effect.map(OwnerMoney.money(people, { orgId }), (summary) => [
          summary.financialYear,
          summary.financialYearStartMonth,
        ]);
        assert.deepInclude(yield* read(), {
          country: "IN",
          financialYearStartMonth: 4,
          tax: null,
          homeCurrency: "INR",
        });
        assert.deepStrictEqual(yield* filings, { categories: ["gst", "tds"], labels: {} });
        assert.deepStrictEqual(yield* year, ["FY2026-27", 4]);
        // A save from a client that knows no countries stores none, so it still reads as India.
        let rev = (yield* OwnerMoney.setCompanyProfile(people, {
          orgId,
          rev: 1,
          tradeName: "Ambermill",
        })).rev;
        const [stored] = yield* sql<{ country: string | null }>`SELECT json_type(profile_json,
        '$.country') AS country FROM avalon_company_profile WHERE org_id = ${orgId}`;
        assert.deepStrictEqual(stored, { country: null });
        assert.include(yield* read(), { country: "IN" });

        // A new country brings its currency and year; the tax given with it stands.
        const vat = { name: "VAT", rate: "20", pricesInclude: null };
        rev = (yield* OwnerMoney.setCompanyProfile(people, { orgId, rev, country: "GB", tax: vat }))
          .rev;
        assert.deepInclude(yield* read(), {
          country: "GB",
          homeCurrency: "GBP",
          financialYearStartMonth: 4,
          tax: vat,
        });
        assert.deepStrictEqual(yield* filings, {
          categories: ["vat", "paye"],
          labels: { vat: "VAT", paye: "PAYE" },
        });
        // An older client's save keeps what it doesn't know.
        rev = (yield* OwnerMoney.setCompanyProfile(people, {
          orgId,
          rev,
          legalName: "Ambermill Ltd",
        })).rev;
        assert.deepInclude(yield* read(), { country: "GB", tax: vat, financialYearStartMonth: 4 });
        assert.deepStrictEqual(yield* year, ["FY2026-27", 4]);

        rev = (yield* OwnerMoney.setCompanyProfile(people, { orgId, rev, country: "US" })).rev;
        assert.deepInclude(yield* read(), {
          homeCurrency: "USD",
          financialYearStartMonth: 1,
          tax: { name: "Sales tax", rate: null, pricesInclude: null },
        });
        assert.deepStrictEqual(yield* year, ["FY2026", 1]);
        yield* defined(1, { template: "invoices" });
        const asked = yield* turn(3, "Draft an invoice for Invented Acme");
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            { list: "clients", title: "Invented Acme" },
            {
              list: "invoices",
              title: "Invented retainer",
              client: "Invented Acme",
              amount: "1,000",
            },
          ],
        });
        assert.strictEqual(
          (yield* OwnerMoney.issue(people, { orgId, key: "INV-1" })).number,
          "INV/2026/001",
        );

        // No country: no tax, a calendar year, and none of India's filings.
        yield* OwnerMoney.setCompanyProfile(people, { orgId, rev, country: null });
        assert.deepInclude(yield* read(), {
          country: null,
          homeCurrency: "USD",
          financialYearStartMonth: 1,
          tax: null,
        });
        const unset = yield* filings;
        assert.deepStrictEqual(unset.labels, {});
        assert.notInclude(unset.categories, "gst");
        assert.notInclude(unset.categories, "tds");
        // Saved with no country, it was never a company made new: its money is made as before.
        const later = yield* turn(5, "Another invoice for Invented Acme");
        yield* LeadWork.create(scope, {
          sourceEventId: later,
          records: [
            { list: "invoices", title: "Invented extra", client: "Invented Acme", amount: "500" },
          ],
        });
        assert.deepInclude(yield* OwnerMoney.issue(people, { orgId, key: "INV-2" }), {
          number: "INV/2026/002",
        });
      }).pipe(Effect.provide(layer)),
  );

  it.effect("is set by the owner, and by a lead in a turn nobody typed only through a card", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const set = yield* OwnerMoney.setCompanyProfile(people, {
        orgId,
        rev: 0,
        legalName: "Invented Private Limited",
        gstin: "29ABCDE1234F1Z5",
        bank: { ifsc: "ABCD0123456" },
      });
      assert.strictEqual(set.rev, 1);
      const stale = yield* OwnerMoney.setCompanyProfile(people, {
        orgId,
        rev: 0,
        tradeName: "Invented",
      }).pipe(Effect.flip);
      assert.include(stale, { reason: "conflict" });
      const asked = yield* pulseTurn(1, "invented-fact");
      const read = yield* LeadMoney.profile(scope, {});
      // A company made before countries reads as it always did, key for key.
      assert.strictEqual(
        JSON.stringify(read),
        JSON.stringify({
          profile: {
            legalName: "Invented Private Limited",
            gstin: "29ABCDE1234F1Z5",
            brand: { primaryColor: null, secondaryColor: null, font: null, footer: null },
            homeCurrency: "INR",
            rates: [],
            country: "IN",
            financialYearStartMonth: 4,
            bank: { ifsc: "ABCD0123456" },
          },
          rev: 1,
          sensitive: true,
        }),
      );
      // A lead's set writes nothing: it shows the owner the exact change, old beside new.
      const change = {
        pan: "ABCDE1234F",
        lutNumber: "AD2904260012345",
        lutDate: "2026-04-01",
        bank: { accountNumber: "1234567890", ifsc: "ABCD0123456" },
      };
      const proposed = yield* LeadMoney.profile(scope, { sourceEventId: asked, set: change });
      // Bank details and tax ids, which go on invoices, come first.
      assert.deepStrictEqual(proposed.proposed, [
        "Bank account number: none → 1234567890",
        "PAN: none → ABCDE1234F",
        "LUT number: none → AD2904260012345",
        "LUT date: none → 2026-04-01",
      ]);
      const unchanged = yield* OwnerMoney.companyProfile(people, { orgId });
      assert.deepStrictEqual([unchanged.pan, unchanged.rev], [null, 1]);
      // The same call again is the same card.
      yield* LeadMoney.profile(scope, { sourceEventId: asked, set: change });
      const cards = yield* sql<{ widgetId: string; detail: string }>`SELECT c.widget_id AS
          "widgetId", json_extract(w.state_json, '$.detail') AS detail
        FROM avalon_profile_changes c JOIN avalon_widgets w ON w.widget_id = c.widget_id`;
      assert.deepStrictEqual(
        cards.map((one) => one.detail),
        [proposed.proposed!.join("\n")],
      );
      const widgetId = cards[0]!.widgetId;
      const answer = (personId: string, confirmed: boolean) =>
        answerChange({ orgId, widgetId, personId, confirmed, via: "tap", now: NOW });

      // Nobody but the owner confirms it; Confirm applies exactly the stored change, once.
      assert.include(yield* Effect.flip(answer("mate", true)), { reason: "not_allowed" });
      const said = yield* answer(ownerId, true);
      assert.strictEqual(said?.title, "Company details changed");
      assert.strictEqual(said?.text, "Saved. Documents made from now on use these details.");
      const after = yield* OwnerMoney.companyProfile(people, { orgId });
      assert.deepStrictEqual(
        [after.legalName, after.pan, after.bank.accountNumber, after.bank.ifsc, after.rev],
        ["Invented Private Limited", "ABCDE1234F", "1234567890", "ABCD0123456", 2],
      );
      assert.deepStrictEqual([after.lutNumber, after.lutDate], ["AD2904260012345", "2026-04-01"]);
      assert.include(yield* Effect.flip(answer(ownerId, true)), { reason: "widget_changed" });

      // A newer card replaces the older one: closed as replaced, and never confirmable.
      const next = yield* pulseTurn(2, "invented-fact");
      yield* LeadMoney.profile(scope, { sourceEventId: next, set: { tradeName: "Invented" } });
      yield* LeadMoney.profile(scope, { sourceEventId: next, set: { address: "1 Invented Road" } });
      const [replaced, outdated] = (yield* sql<{ widgetId: string }>`SELECT widget_id AS
          "widgetId" FROM avalon_profile_changes WHERE applied_at IS NULL ORDER BY proposed_at,
          json_extract(patch_json, '$.address') IS NOT NULL`).map((one) => one.widgetId);
      const shown = yield* sql<{ widgetId: string; closed: number; replaced: number | null }>`
        SELECT widget_id AS "widgetId", closed_at IS NOT NULL AS closed,
          json_extract(state_json, '$.replaced') AS replaced
        FROM avalon_widgets WHERE widget_id IN ${sql.in([replaced!, outdated!])} ORDER BY closed DESC`;
      assert.deepStrictEqual(shown, [
        { widgetId: replaced!, closed: 1, replaced: 1 },
        { widgetId: outdated!, closed: 0, replaced: null },
      ]);
      const late = yield* Effect.flip(
        answerChange({
          orgId,
          widgetId: replaced!,
          personId: ownerId,
          confirmed: true,
          via: "tap",
          now: NOW,
        }),
      );
      assert.include(late.message, "replaced by a newer one");
      // A card made before another change is refused, not merged; Cancel changes nothing.
      yield* OwnerMoney.setCompanyProfile(people, { orgId, rev: 2, sac: "998314" });
      const refused = yield* Effect.flip(
        answerChange({
          orgId,
          widgetId: outdated!,
          personId: ownerId,
          confirmed: true,
          via: "tap",
          now: NOW,
        }),
      );
      assert.include(refused, { reason: "conflict" });
      assert.include(refused.message, "Ask for the change again");
      yield* answerChange({
        orgId,
        widgetId: outdated!,
        personId: ownerId,
        confirmed: false,
        via: "tap",
        now: NOW,
      });
      const last = yield* OwnerMoney.companyProfile(people, { orgId });
      assert.deepStrictEqual(
        [last.tradeName, last.address, last.sac, last.rev],
        [null, null, "998314", 3],
      );
      // Any other card is none of the profile's business.
      yield* answerChange({
        orgId,
        widgetId: "choice:other",
        personId: ownerId,
        confirmed: true,
        via: "tap",
        now: NOW,
      });

      // A change of any length is put to the owner whole; nothing is stored before their tap.
      yield* OwnerMoney.setCompanyProfile(people, {
        orgId,
        rev: 3,
        legalName: "L".repeat(500),
        tradeName: "T".repeat(500),
        address: "A".repeat(500),
      });
      const long = yield* pulseTurn(3, "invented-fact");
      const changes = sql<{
        change_id: string;
      }>`SELECT change_id FROM avalon_profile_changes ORDER BY change_id`;
      const before = yield* changes;
      const whole = yield* LeadMoney.profile(scope, {
        sourceEventId: long,
        set: {
          legalName: "N".repeat(500),
          tradeName: "U".repeat(500),
          address: "B".repeat(500),
          bank: { accountNumber: "9999999999" },
        },
      });
      const added = (yield* changes).filter(
        (one) => !before.some((was) => was.change_id === one.change_id),
      );
      assert.strictEqual(added.length, 1);
      const [card] = yield* sql<{ detail: string }>`SELECT json_extract(w.state_json, '$.detail')
          AS detail FROM avalon_profile_changes c JOIN avalon_widgets w ON w.widget_id = c.widget_id
        WHERE c.change_id = ${added[0]!.change_id}`;
      assert.isAbove(card!.detail.length, 2000);
      assert.strictEqual(card!.detail, whole.proposed!.join("\n"));
      assert.strictEqual(
        (yield* OwnerMoney.companyProfile(people, { orgId })).bank.accountNumber,
        "1234567890",
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "an owner's own typed ask applies at once as Confirm would, except bank details and tax ids; after outside text it is a card",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const rows = sql<{ widgetId: string | null; applied: number; declined: number }>`
          SELECT widget_id AS "widgetId", applied_at IS NOT NULL AS applied,
            declined_at IS NOT NULL AS declined FROM avalon_profile_changes ORDER BY rowid`;
        yield* saidHello;
        // A card a turn nobody typed made, still unanswered.
        const pulse = yield* pulseTurn(1, "invented-fact");
        yield* LeadMoney.profile(scope, {
          sourceEventId: pulse,
          set: { address: "1 Invented Rd" },
        });
        const [older] = yield* rows;

        const typed = yield* turn(2, "We moved: 2 Invented Road");
        const moved = { address: "2 Invented Road" };
        const done = yield* LeadMoney.profile(scope, { sourceEventId: typed, set: moved });
        assert.deepStrictEqual(
          [done.changed, done.proposed, done.rev],
          [["Address: none → 2 Invented Road"], undefined, 1],
        );
        // The profile it answers with is the one as it now stands.
        assert.propertyVal(done.profile, "address", "2 Invented Road");
        assert.include(done.next, "Say in one line what changed");
        // Stored and applied as Confirm applies it, as theirs; the older card can't undo it.
        assert.deepStrictEqual(yield* rows, [
          { widgetId: older!.widgetId, applied: 0, declined: 1 },
          { widgetId: null, applied: 1, declined: 0 },
        ]);
        assert.deepStrictEqual(
          yield* sql`SELECT updated_by_kind AS kind, updated_by_id AS id
            FROM avalon_company_profile WHERE org_id = ${orgId}`,
          [{ kind: "person", id: ownerId }],
        );
        const tap = (widgetId: string) =>
          answerChange({
            orgId,
            widgetId,
            personId: ownerId,
            confirmed: true,
            via: "tap",
            now: NOW,
          });
        assert.include(
          (yield* Effect.flip(tap(older!.widgetId!))).message,
          "replaced by a newer one",
        );
        // Asked again, nothing is different: nothing changes and nothing is asked.
        const again = yield* LeadMoney.profile(scope, { sourceEventId: typed, set: moved });
        assert.deepStrictEqual(
          [again.changed, again.proposed, again.rev],
          [undefined, undefined, 1],
        );

        // Bank details and tax ids the owner typed still wait on the card: they go on invoices.
        const bank = yield* turn(3, "Our PAN is ABCDE1234F, account 1234567890");
        const paid = yield* LeadMoney.profile(scope, {
          sourceEventId: bank,
          set: { pan: "ABCDE1234F", bank: { accountNumber: "1234567890" } },
        });
        assert.deepStrictEqual(
          [paid.proposed, paid.changed],
          [["Bank account number: none → 1234567890", "PAN: none → ABCDE1234F"], undefined],
        );
        const unchanged = yield* OwnerMoney.companyProfile(people, { orgId });
        assert.deepStrictEqual(
          [unchanged.pan, unchanged.bank.accountNumber, unchanged.rev],
          [null, null, 1],
        );
        // Both kinds in one ask: nothing applies at once, one card shows all of it.
        const both = yield* turn(4, "We're Invented Studio now, IFSC ABCD0123456");
        const mixed = yield* LeadMoney.profile(scope, {
          sourceEventId: both,
          set: { tradeName: "Invented Studio", bank: { ifsc: "ABCD0123456" } },
        });
        assert.deepStrictEqual(
          [mixed.proposed, mixed.changed],
          [["Bank IFSC: none → ABCD0123456", "Trade name: none → Invented Studio"], undefined],
        );
        const [, , replaced, card] = yield* rows;
        assert.deepStrictEqual(
          [replaced!.declined, card!.applied, card!.declined],
          [1, 0, 0],
          "the newer card replaces the bank card",
        );
        assert.isNull((yield* OwnerMoney.companyProfile(people, { orgId })).tradeName);
        yield* tap(card!.widgetId!);
        const confirmed = yield* OwnerMoney.companyProfile(people, { orgId });
        assert.deepStrictEqual(
          [confirmed.tradeName, confirmed.bank.ifsc, confirmed.rev],
          ["Invented Studio", "ABCD0123456", 2],
        );

        // The documents' footer prints on every invoice: a card too.
        const footer = yield* turn(5, "Footer: Invented Studio, registered in Pune");
        const printed = yield* LeadMoney.profile(scope, {
          sourceEventId: footer,
          set: { brand: { footer: "Invented Studio, registered in Pune" } },
        });
        assert.deepStrictEqual(
          [printed.proposed, printed.changed],
          [["Document footer: none → Invented Studio, registered in Pune"], undefined],
        );

        // Their own words in a turn that read a mail go on a card, and change nothing yet.
        const mailed = yield* turn(6, "Our trade name is Invented");
        yield* markOutside({ orgId, wakeupId: "wake-6" }, "mail:invented");
        const asked = yield* LeadMoney.profile(scope, {
          sourceEventId: mailed,
          set: { tradeName: "Invented" },
        });
        assert.deepStrictEqual(
          [asked.proposed, asked.changed],
          [["Trade name: Invented Studio → Invented"], undefined],
        );
        assert.strictEqual((yield* OwnerMoney.companyProfile(people, { orgId })).rev, 2);
        assert.lengthOf(yield* rows, 6);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("the owner's set-up turn, and a turn that read an attached file, keep the card", () =>
    Effect.gen(function* () {
      yield* seed;
      const asked = (n: number) =>
        LeadMoney.profile(scope, {
          sourceEventId: `event-${n}`,
          set: { address: `${n} Invented Road` },
        });
      // The owner's first word to the company's first agent: its changes are suggestions.
      yield* turn(1, "Hi");
      assert.deepStrictEqual((yield* asked(1)).proposed, ["Address: none → 1 Invented Road"]);
      yield* turn(2, "Our address is in the attached file", ["address.pdf"]);
      yield* markFileRead({ orgId, wakeupId: "wake-2" }, "file");
      assert.deepStrictEqual((yield* asked(2)).proposed, ["Address: none → 2 Invented Road"]);
      assert.strictEqual((yield* OwnerMoney.companyProfile(people, { orgId })).rev, 0);
      // A photo and a file read in one turn, either way round: the file keeps the card.
      for (const [n, first, second] of [
        [4, "photo", "file"],
        [5, "file", "photo"],
      ] as const) {
        yield* turn(n, "Our address is in the attached file", ["shopfront.jpg", "address.pdf"]);
        yield* markFileRead({ orgId, wakeupId: `wake-${n}` }, first);
        yield* markFileRead({ orgId, wakeupId: `wake-${n}` }, second);
        const both = yield* asked(n);
        assert.deepStrictEqual(
          [both.proposed, both.changed],
          [[`Address: none → ${n} Invented Road`], undefined],
          `${first} then ${second}`,
        );
      }
      assert.strictEqual((yield* OwnerMoney.companyProfile(people, { orgId })).rev, 0);
      // A photo sent with the ask keeps the card too; their next ask, without one, applies at once.
      yield* turn(6, "Here is our shopfront; we moved to 6 Invented Road", ["shopfront.jpg"]);
      yield* markChatAttachments({ orgId, wakeupId: "wake-6" }, [photo]);
      assert.deepStrictEqual((yield* asked(6)).proposed, ["Address: none → 6 Invented Road"]);
      yield* turn(7, "We moved to 7 Invented Road");
      assert.deepStrictEqual((yield* asked(7)).changed, ["Address: none → 7 Invented Road"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "takes a logo the owner sent with their ask only through the card, as Avalon's own copy",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const fs = yield* FileSystem.FileSystem;
        const { attachmentsDir } = yield* ServerConfig;
        yield* fs.makeDirectory(attachmentsDir, { recursive: true });
        const png = pngOf(400, 120);
        const sent = yield* turn(1, "This is our logo", [
          "logo.png",
          "logo.svg",
          "huge.png",
          "cut.png",
          "cut.jpg",
          "cut.svg",
        ]);
        yield* markChatAttachments({ orgId, wakeupId: "wake-1" }, [photo]);
        yield* fs.writeFile(`${attachmentsDir}/att-1-0.png`, png);
        // Files cut short in sending: their headers read, their images don't.
        yield* fs.writeFile(`${attachmentsDir}/att-1-3.png`, png.subarray(0, 60));
        yield* fs.writeFile(`${attachmentsDir}/att-1-4.jpg`, cutJpeg);
        yield* fs.writeFileString(
          `${attachmentsDir}/att-1-5.svg`,
          '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="4',
        );
        yield* fs.writeFileString(
          `${attachmentsDir}/att-1-1.svg`,
          '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        );
        yield* fs.writeFile(`${attachmentsDir}/att-1-2.png`, pngOf(20_000, 10));
        // The same image, sent in a chat this turn doesn't answer in.
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
        VALUES ('elsewhere-chat', ${orgId}, 'direct', 'a:b', 1, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, role, joined_at)
        VALUES ('else-owner', ${orgId}, 'elsewhere-chat', 'person', ${ownerId}, 'owner', ${at})`;
        yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
          author_person_id, author_member_id, author_role, kind, body, mentions_json, status,
          created_at, attachments_json)
        VALUES ('msg-else', ${orgId}, 'elsewhere-chat', 1, 'human', ${ownerId}, 'else-owner',
          'owner', 'text', 'x', '[]', 'posted', ${at}, '[]')`;
        yield* sql`INSERT INTO avalon_message_attachments (attachment_id, org_id, chat_id, message_id)
        VALUES ('att-else', ${orgId}, 'elsewhere-chat', 'msg-else')`;
        yield* fs.writeFile(`${attachmentsDir}/att-else.png`, png);
        const refused = (logo: string) =>
          LeadMoney.profile(scope, { sourceEventId: sent, set: { logo } }).pipe(
            Effect.flip,
            Effect.map((error) => error.message),
          );
        assert.match(yield* refused("att-1-1"), /an SVG with <script>\. Nothing changed/);
        assert.match(yield* refused("att-1-2"), /20000 × 10 pixels; a logo is at most 12000/);
        assert.match(yield* refused("att-else"), /not a file in this chat/);
        for (const cut of ["att-1-3", "att-1-4"])
          assert.match(yield* refused(cut), /can't be used: it is cut short or damaged/, cut);
        assert.match(yield* refused("att-1-5"), /That logo can't be used: it is an SVG with/);
        assert.lengthOf(yield* sql`SELECT 1 FROM avalon_profile_changes`, 0);

        const proposed = yield* LeadMoney.profile(scope, {
          sourceEventId: sent,
          // Named as its message shows it, not by id.
          set: { logo: "logo.png", brand: { primaryColor: "#0A5C8F" } },
        });
        assert.deepStrictEqual(proposed.proposed, [
          "Logo: none → logo.png (PNG, 400 × 120 px, 1 KB)",
          "Brand colour: none → #0A5C8F",
        ]);
        assert.isNull((yield* OwnerMoney.companyProfile(people, { orgId })).logo);
        // The card shows the image itself, the owner's own file in the chat.
        const [card] = yield* sql<{ widgetId: string; image: string }>`SELECT c.widget_id AS
          "widgetId", json_extract(w.state_json, '$.image') AS image
        FROM avalon_profile_changes c JOIN avalon_widgets w ON w.widget_id = c.widget_id`;
        assert.deepStrictEqual(JSON.parse(card!.image), {
          attachmentId: "att-1-0",
          mimeType: "image/png",
        });
        yield* answerChange({
          orgId,
          widgetId: card!.widgetId,
          personId: ownerId,
          confirmed: true,
          via: "tap",
          now: NOW,
        });
        const profile = yield* OwnerMoney.companyProfile(people, { orgId });
        const logo = profile.logo!;
        assert.match(
          logo.attachmentId,
          new RegExp(String.raw`^${STORED_ID.attachmentDash}[0-9a-f-]+-png$`),
        );
        assert.deepStrictEqual(
          [logo.mimeType, logo.width, logo.height, profile.brand.primaryColor],
          ["image/png", 400, 120, "#0A5C8F"],
        );
        // Clearing the chat keeps it: the profile holds Avalon's own copy, the bytes as sent.
        yield* fs.remove(`${attachmentsDir}/att-1-0.png`);
        assert.deepStrictEqual(
          yield* fs.readFile(`${attachmentsDir}/${logo.attachmentId}.png`),
          png,
        );
        // The owner clears it from the profile; a client never sets a file.
        const cleared = yield* OwnerMoney.setCompanyProfile(people, {
          orgId,
          rev: profile.rev,
          logo: null,
        });
        assert.isNull(cleared.logo);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("takes a logo the owner picked on screen from their own upload, checked the same", () =>
    Effect.gen(function* () {
      yield* seed;
      const fs = yield* FileSystem.FileSystem;
      const { attachmentsDir } = yield* ServerConfig;
      yield* fs.makeDirectory(attachmentsDir, { recursive: true });
      const upload = (name: string, bytes: Uint8Array, owner = TEST_UPLOAD_OWNER) => {
        const svg = name.endsWith(".svg");
        const attachment: AvalonAttachment = {
          type: svg ? "file" : "image",
          id: createPendingAttachmentId(svg ? "svg" : undefined),
          name,
          mimeType: svg ? "image/svg+xml" : "image/png",
          sizeBytes: bytes.byteLength,
        };
        return fs
          .writeFile(`${attachmentsDir}/${attachmentRelativePath(attachment)}`, bytes)
          .pipe(
            Effect.andThen(
              Effect.sync(() => recordTestUploadOwner(attachmentsDir, attachment.id, owner)),
            ),
            Effect.as(attachment),
          );
      };
      const set = (logo: AvalonAttachment | null) =>
        Effect.gen(function* () {
          const { rev } = yield* OwnerMoney.companyProfile(people, { orgId });
          return yield* OwnerMoney.setCompanyProfile(
            people,
            { orgId, rev, logo },
            TEST_UPLOAD_OWNER,
          );
        });
      const refused = (logo: AvalonAttachment) =>
        set(logo).pipe(
          Effect.flip,
          Effect.map((error) => error.message),
        );

      // The server's own words, and the upload is put back for another try.
      const script = yield* upload(
        "logo.svg",
        new TextEncoder().encode(
          '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        ),
      );
      assert.match(yield* refused(script), /That logo can't be used: .*<script>\. Nothing changed/);
      assert.isTrue(yield* fs.exists(`${attachmentsDir}/${attachmentRelativePath(script)}`));
      assert.match(
        yield* refused(yield* upload("wide.png", pngOf(20_000, 10))),
        /20000 × 10 pixels; a logo is at most 12000/,
      );
      // Someone else's upload is never theirs to claim.
      const theirs = yield* upload("theirs.png", pngOf(40, 40), testUploadOwner("someone-else"));
      assert.isString(yield* refused(theirs));
      assert.isNull((yield* OwnerMoney.companyProfile(people, { orgId })).logo);

      const png = pngOf(400, 120);
      const picked = yield* upload("brand.png", png);
      const saved = yield* set(picked);
      const logo = saved.logo!;
      assert.match(
        logo.attachmentId,
        new RegExp(String.raw`^${STORED_ID.attachmentDash}[0-9a-f-]+-png$`),
      );
      assert.deepStrictEqual(
        [logo.name, logo.mimeType, logo.width, logo.height],
        ["brand.png", "image/png", 400, 120],
      );
      assert.deepStrictEqual(yield* fs.readFile(`${attachmentsDir}/${logo.attachmentId}.png`), png);
      // Only the org's copy stays: the claimed upload is gone, and can't be sent again.
      assert.isFalse(yield* fs.exists(`${attachmentsDir}/${attachmentRelativePath(picked)}`));
      assert.isString(yield* refused(picked));

      const replaced = yield* set(yield* upload("new.png", pngOf(200, 200)));
      assert.deepStrictEqual([replaced.logo?.name, replaced.logo?.width], ["new.png", 200]);

      // A member is refused before their upload is touched; a co-owner may set it.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('co-owner', ${orgId}, 'co', 'Co', ${at}, 'co_owner'),
          ('mate', ${orgId}, 'mate', 'Mate', ${at}, 'member')`;
      yield* scopesNamed(orgId);
      const as = (personId: string, logo: AvalonAttachment) =>
        Effect.gen(function* () {
          const { rev } = yield* OwnerMoney.companyProfile(people, { orgId });
          return yield* OwnerMoney.setCompanyProfile(
            [{ _tag: "person" as const, orgId, personId: AvalonPersonId.make(personId) }],
            { orgId, rev, logo },
            TEST_UPLOAD_OWNER,
          );
        });
      const members = yield* upload("mate.png", pngOf(60, 60));
      yield* Effect.flip(as("mate", members));
      assert.isTrue(yield* fs.exists(`${attachmentsDir}/${attachmentRelativePath(members)}`));
      assert.strictEqual(
        (yield* OwnerMoney.companyProfile(people, { orgId })).logo?.name,
        "new.png",
      );
      const cos = yield* as("co-owner", yield* upload("co.png", pngOf(80, 80)));
      assert.strictEqual(cos.logo?.name, "co.png");

      assert.isNull((yield* set(null)).logo);
    }).pipe(
      Effect.provide(
        AttachmentStore.layer.pipe(
          Layer.provide(
            Layer.succeed(
              DocumentText.DocumentText,
              DocumentText.DocumentText.of({ ensure: () => Effect.undefined }),
            ),
          ),
          Layer.provideMerge(layer),
        ),
      ),
    ),
  );

  it.effect("logo save still succeeds when post-save cleanup fails", () =>
    Effect.gen(function* () {
      yield* seed;
      const fs = yield* FileSystem.FileSystem;
      const { attachmentsDir } = yield* ServerConfig;
      yield* fs.makeDirectory(attachmentsDir, { recursive: true });
      const realStore = yield* AttachmentStore.AvalonAttachmentStore;
      const upload = (name: string, bytes: Uint8Array) => {
        const attachment: AvalonAttachment = {
          type: "image",
          id: createPendingAttachmentId(),
          name,
          mimeType: "image/png",
          sizeBytes: bytes.byteLength,
        };
        return fs
          .writeFile(`${attachmentsDir}/${attachmentRelativePath(attachment)}`, bytes)
          .pipe(
            Effect.andThen(
              Effect.sync(() =>
                recordTestUploadOwner(attachmentsDir, attachment.id, TEST_UPLOAD_OWNER),
              ),
            ),
            Effect.as(attachment),
          );
      };

      const failRemove = AttachmentStore.AvalonAttachmentStore.of({
        ...realStore,
        remove: () => Effect.fail(new Error("remove failed") as never),
      });
      const first = yield* upload("first.png", pngOf(100, 100));
      const { rev: rev1 } = yield* OwnerMoney.companyProfile(people, { orgId });
      const saved1 = yield* OwnerMoney.setCompanyProfile(
        people,
        { orgId, rev: rev1, logo: first },
        TEST_UPLOAD_OWNER,
      ).pipe(Effect.provideService(AttachmentStore.AvalonAttachmentStore, failRemove));
      assert.strictEqual(saved1.logo?.name, "first.png");

      const failDiscard = AttachmentStore.AvalonAttachmentStore.of({
        ...realStore,
        discardPending: () => Effect.fail(new Error("discard failed") as never),
      });
      const second = yield* upload("second.png", pngOf(120, 120));
      const saved2 = yield* OwnerMoney.setCompanyProfile(
        people,
        { orgId, rev: saved1.rev, logo: second },
        TEST_UPLOAD_OWNER,
      ).pipe(Effect.provideService(AttachmentStore.AvalonAttachmentStore, failDiscard));
      assert.strictEqual(saved2.logo?.name, "second.png");
    }).pipe(
      Effect.provide(
        AttachmentStore.layer.pipe(
          Layer.provide(
            Layer.succeed(
              DocumentText.DocumentText,
              DocumentText.DocumentText.of({ ensure: () => Effect.undefined }),
            ),
          ),
          Layer.provideMerge(layer),
        ),
      ),
    ),
  );
});

describe("money answers", () => {
  const inr = (rupees: number) => ({ minor: rupees * 100, currency: "INR" });
  const usd = (dollars: number) => ({ minor: dollars * 100, currency: "USD" });
  const owner = { _tag: "person" as const, personId: ownerId };
  /** Midday UTC: the same calendar day in India. */
  const on = (day: string) => Date.parse(`${day}T12:00:00.000Z`);
  const dueOn = (day: string) => endOfDay(day, "Asia/Kolkata");
  /** A read statement; confirmed unless said otherwise, adding up unless `check` says not. */
  const statement = (
    id: string,
    input: {
      readonly account: string | null;
      readonly currency: string;
      readonly to: string;
      readonly closing: number | null;
      readonly from?: string;
      readonly opening?: number;
      readonly bank?: string;
      readonly status?: string;
      readonly standing?: "confirmed" | "unconfirmed" | "undone";
      readonly check?: "adds_up" | "off";
      readonly kind?: "account" | "card";
      /** Rows as Avalon read them, kept whole: what a confirmed match points at. */
      readonly readRows?: ReadonlyArray<unknown>;
      /** As a CSV export gives them: no period or balances printed, a running balance per row. */
      readonly rows?: ReadonlyArray<readonly [string, "credit" | "debit", number, number]>;
    },
  ) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const csv = input.rows !== undefined;
      const review = {
        statement: {
          kind: input.kind ?? "account",
          bank: input.bank ?? null,
          account: input.account,
          currency: input.currency,
          from: input.from ?? null,
          to: csv ? null : input.to,
          openingMinor: input.opening ?? null,
          closingMinor: input.closing,
          rows:
            input.readRows ??
            (input.rows ?? []).map(([date, direction, amountMinor, balanceMinor], index) => ({
              index,
              date,
              description: "Invented row",
              reference: null,
              amountMinor,
              direction,
              balanceMinor,
              foreign: null,
            })),
          check: { status: input.check ?? "adds_up", line: "" },
        },
        format: "csv",
        source: "file",
        known: [],
        matches: [],
      };
      const standing = input.standing ?? "confirmed";
      const readAt = Date.parse(`${input.to}T00:00:00Z`);
      yield* sql`INSERT INTO avalon_bank_statements (org_id, statement_id, attachment_id, file_name,
          chat_id, agent_id, wakeup_id, status, review_json, created_at, read_at, applied_at,
          undone_at)
        VALUES (${orgId}, ${id}, ${`att-${id}`}, 'invented.csv', 'lead-chat', ${lead}, 'wake-0',
          ${input.status ?? "read"}, ${JSON.stringify(review)}, 0, ${readAt},
          ${standing === "confirmed" ? readAt : null}, ${standing === "undone" ? readAt : null})`;
    });

  it.effect(
    "estimate several currencies at the owner's rates only, and say what a budget leaves out",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* OwnerMoney.setCompanyProfile(people, {
          orgId,
          rev: 0,
          homeCurrency: "USD",
          rates: [{ currency: "EUR", rate: "1.08", asOf: "2026-11-10" }],
        });
        yield* defined(1, { template: "invoices" });
        const asked = yield* turn(3, "Invoice Invented Brightwell in three currencies");
        yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            ["Invented dollar retainer", "USD 1,000"],
            ["Invented euro retainer", "EUR 500"],
            ["Invented dirham retainer", "AED 2,000"],
          ].map(([title, amount]) => ({
            list: "invoices",
            title: title!,
            amount: amount!,
            date: "2026-11-01",
            due: "2026-12-01",
          })),
        });
        yield* issueAll("INV-1", "INV-2", "INV-3");
        const summary = yield* OwnerMoney.money(people, { orgId });
        assert.deepStrictEqual(summary.owed.total, [
          { minor: 100_000, currency: "USD" },
          { minor: 200_000, currency: "AED" },
          { minor: 50_000, currency: "EUR" },
        ]);
        // $1,000 and €500 at 1.08; no AED rate is set, so none is used.
        assert.deepStrictEqual(summary.about?.owed, {
          home: "USD",
          total: { minor: 154_000, currency: "USD" },
          missing: ["AED"],
        });
        assert.deepStrictEqual(moneySection(summary, summary.timeZone)?.about?.owedToUs, {
          home: "USD",
          total: "$1,540",
          missing: ["AED"],
        });
        // Nothing overdue and nothing received: no figure to estimate.
        assert.deepStrictEqual(
          Object.entries(summary.about ?? {}).flatMap(([key, one]) =>
            one === undefined ? [] : [key],
          ),
          ["owed"],
        );

        yield* defined(4, { template: "expenses" });
        const records = yield* AvalonRecords.AvalonRecords;
        const made = new Map<string, { recordId: string; key: string }>();
        for (const [key, money] of [
          ["flight", { minor: 30_000, currency: "USD" }],
          ["hotel", { minor: 76_800, currency: "EUR" }],
        ] as const) {
          const { row } = yield* records.create(orgId, system, {
            list: "expenses",
            title: `Invented ${key}`,
            owner,
            state: "done",
            category: "travel",
            amount: money,
            dateAt: on("2026-11-05"),
            originKey: key,
          });
          made.set(key, row);
        }
        yield* OwnerMoneyAnswers.setBudget(people, {
          orgId,
          category: "travel",
          project: null,
          currency: "USD",
          limitMinor: 50_000,
          clientRequestId: "travel-usd",
        });
        const now = yield* Clock.currentTimeMillis;
        assert.deepInclude(budgetsAnswer(yield* budgetsView(orgId, now)).budgets[0], {
          spent: "$300.00",
          notCounted: [{ currency: "EUR", spent: "€768.00" }],
        });
        const [budget] = (yield* OwnerMoneyAnswers.budgets(people, { orgId })).budgets;
        assert.notProperty(budget, "about");
        assert.deepInclude(budget, {
          spent: { minor: 30_000, currency: "USD" },
          notCounted: [{ currency: "EUR", spent: { minor: 76_800, currency: "EUR" } }],
        });
        assert.deepStrictEqual((yield* OwnerMoney.money(people, { orgId })).about?.spentThisMonth, {
          home: "USD",
          total: { minor: 112_900, currency: "USD" },
          missing: [],
        });
        // Once a confirmed card statement matches it to its line, the hotel counts at the $835.10
        // that line charged, not at the owner's one rate.
        yield* ensureBankList(orgId, now);
        const { row: bank } = yield* records.create(orgId, system, {
          list: "bank_transactions",
          title: "Invented card hotel charge",
          owner,
          amount: { minor: 83_510, currency: "USD" },
          dateAt: on("2026-11-06"),
          originKey: "hotel-bank",
        });
        const hotel = made.get("hotel")!;
        yield* statement("st_card", {
          kind: "card",
          account: "4321",
          currency: "USD",
          to: "2026-11-30",
          closing: 83_510,
          readRows: [
            {
              index: 0,
              date: "2026-11-06",
              amountMinor: 83_510,
              direction: "debit",
              description: "INVENTED HOTEL EUR 768.00",
              reference: null,
              balanceMinor: null,
              foreign: { currency: "EUR", amountMinor: 76_800 },
            },
          ],
        });
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_bank_statement_entries (org_id, statement_id, seq, row_index,
            bank_record_id, action, target_record_id)
          VALUES (${orgId}, 'st_card', 1, 0, ${bank.recordId}, 'expense_linked', ${hotel.recordId})`;
        const evidence = records.link(orgId, system, hotel.recordId, {
          kind: "record",
          target: bank.recordId,
          relation: "evidence",
        });
        const spent = (minor: number) =>
          Effect.gen(function* () {
            assert.deepStrictEqual(
              (yield* OwnerMoney.money(people, { orgId })).about?.spentThisMonth,
              { home: "USD", total: { minor, currency: "USD" }, missing: [] },
            );
          });
        yield* evidence;
        yield* spent(113_500);
        // Remove link takes the match off the expense, not the statement's entry: back to the rate.
        const [hotelLink] = yield* sql<{ shown: string; at: number }>`SELECT
            COALESCE(label, target) AS shown, created_at AS at FROM avalon_record_links
          WHERE org_id = ${orgId} AND record_id = ${hotel.recordId} AND target = ${bank.recordId}`;
        assert.isTrue(
          yield* records.unlink(orgId, system, hotel.recordId, { kind: "record", ...hotelLink! }),
        );
        yield* spent(112_900);
        yield* evidence;
        yield* spent(113_500);
        // Corrected to €800 after the match, the line no longer answers it: back to the rate.
        yield* records.update(orgId, system, hotel.key, {
          amount: { minor: 80_000, currency: "EUR" },
        });
        assert.deepStrictEqual((yield* OwnerMoney.money(people, { orgId })).about?.spentThisMonth, {
          home: "USD",
          total: { minor: 116_400, currency: "USD" },
          missing: [],
        });
        // The euros have a budget of their own now, so the dollar one leaves nothing out.
        yield* OwnerMoneyAnswers.setBudget(people, {
          orgId,
          category: "travel",
          project: null,
          currency: "EUR",
          limitMinor: 100_000,
          clientRequestId: "travel-eur",
        });
        const both = budgetsAnswer(yield* budgetsView(orgId, now)).budgets;
        assert.deepStrictEqual(
          both.map((one) => [one.limit, "notCounted" in one]),
          [
            ["€1,000.00", false],
            ["$500.00", false],
          ],
        );
        yield* records.create(orgId, system, {
          list: "expenses",
          title: "Invented train fare",
          owner,
          state: "done",
          category: "travel",
          amount: { minor: 2_500_00, currency: "INR" },
          dateAt: on("2026-11-05"),
          originKey: "train",
        });
        yield* OwnerMoneyAnswers.setBudget(people, {
          orgId,
          category: "travel",
          project: null,
          currency: "INR",
          limitMinor: 5_000_00,
          clientRequestId: "travel-inr",
        });
        yield* sql`DELETE FROM avalon_money_budgets
          WHERE org_id = ${orgId} AND category = 'travel' AND currency = 'EUR'`;
        const rates: Record<string, RecordedRate> = {
          EUR: { invoiceCurrency: "EUR", receivedCurrency: "USD", rate: "1.10", day: "2026-11-10" },
          INR: { invoiceCurrency: "INR", receivedCurrency: "USD", rate: "0.01", day: "2026-11-12" },
        };
        const read = (org: typeof orgId, from: string, to: string, asOf: number) =>
          Effect.succeed(org === orgId && to === "USD" && asOf === now ? rates[from] : undefined);
        const view = yield* budgetsView(orgId, now, undefined, false, read);
        const about = {
          total: { minor: 120_500, currency: "USD" },
          rateDays: ["2026-11-10", "2026-11-12"],
        };
        assert.deepStrictEqual(
          view.budgets.map((one) => [one.currency, one.about]),
          [
            ["INR", about],
            ["USD", about],
          ],
        );
        // Spend only in another currency still gets its line, as a goal's does.
        yield* records.create(orgId, system, {
          list: "expenses",
          title: "Invented team dinner",
          owner,
          state: "done",
          category: "meals",
          amount: { minor: 100_00, currency: "EUR" },
          dateAt: on("2026-11-06"),
          originKey: "dinner",
        });
        yield* OwnerMoneyAnswers.setBudget(people, {
          orgId,
          category: "meals",
          project: null,
          currency: "INR",
          limitMinor: 5_000_00,
          clientRequestId: "meals-inr",
        });
        const meals = (yield* budgetsView(orgId, now, undefined, false, read)).budgets.find(
          (one) => one.category === "meals",
        );
        assert.deepStrictEqual(meals?.about, {
          total: { minor: 11_000, currency: "USD" },
          rateDays: ["2026-11-10", "2026-11-12"],
        });
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "give cash only from confirmed statements, one account per proven chain, unknown with none",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const now = yield* Clock.currentTimeMillis;
        assert.deepStrictEqual(cashAnswer(yield* cashPosition(orgId, now)).known, false);
        yield* defined(1, { template: "invoices" });
        yield* defined(3, { template: "expenses" });
        const records = yield* AvalonRecords.AvalonRecords;
        // Read but never confirmed: no balance of record, though Avalon says what it read.
        yield* statement("st_unconfirmed", {
          bank: "HDFC Bank",
          account: "1234",
          currency: "INR",
          from: "2026-10-01",
          to: "2026-10-31",
          opening: 300_000_00,
          closing: 400_000_00,
          standing: "unconfirmed",
        });
        const unconfirmed = cashAnswer(yield* cashPosition(orgId, now));
        assert.isFalse(unconfirmed.known);
        // A statement read but not confirmed says nothing of how far Avalon sees the bank.
        assert.isNull((yield* cashPosition(orgId, now)).bank.through);
        assert.deepStrictEqual(unconfirmed.notOfRecord, [
          {
            account: "HDFC Bank Account ••1234",
            closingBalance: "₹4,00,000.00",
            on: "2026-10-31",
            standing: "not yet confirmed",
          },
        ]);
        yield* sql`DELETE FROM avalon_bank_statements`;
        // October, then November opening on October's closing: one account, its latest balance.
        yield* statement("st_oct", {
          bank: "HDFC Bank",
          account: "1234",
          currency: "INR",
          from: "2026-10-01",
          to: "2026-10-31",
          opening: 300_000_00,
          closing: 400_000_00,
        });
        yield* statement("st_nov", {
          bank: "HDFC Bank",
          account: "1234",
          currency: "INR",
          from: "2026-11-01",
          to: "2026-11-08",
          opening: 400_000_00,
          closing: 500_000_00,
        });
        // A newer read of it the owner hasn't confirmed sits beside it, never in a figure.
        yield* statement("st_nov_read", {
          bank: "HDFC Bank",
          account: "1234",
          currency: "INR",
          from: "2026-11-01",
          to: "2026-11-10",
          opening: 400_000_00,
          closing: 900_000_00,
          standing: "unconfirmed",
        });
        yield* statement("st_usd", {
          account: "9876",
          currency: "USD",
          to: "2026-10-01",
          closing: 2_000_00,
        });
        yield* statement("st_off", {
          account: "7777",
          currency: "INR",
          to: "2026-11-09",
          closing: 1,
          check: "off",
        });
        yield* statement("st_undone", {
          account: "8888",
          currency: "INR",
          to: "2026-11-09",
          closing: 2,
          standing: "undone",
        });
        yield* statement("st_scan", {
          account: "5555",
          currency: "INR",
          to: "2026-11-10",
          closing: 1,
          status: "scanned",
        });
        const { row } = yield* records.create(orgId, system, {
          list: "invoices",
          title: "Invented retainer",
          owner,
          amount: inr(50_000),
          originKey: "inv",
        });
        // Money in after the statement, and TDS the client kept, which is no cash.
        for (const [minor, withheld] of [
          [20_000_00, false],
          [2_000_00, true],
        ] as const)
          yield* records.pay(orgId, system, row.key, {
            amount: { minor, currency: "INR" },
            paidOn: "2026-11-09",
            originKey: `pay:${minor}`,
            withheld,
          });
        yield* records.create(orgId, system, {
          list: "expenses",
          title: "Invented hosting",
          owner,
          state: "done",
          category: "software",
          amount: inr(5_000),
          dateAt: on("2026-11-10"),
          originKey: "hosting",
        });
        // Recorded for a later day: no money has moved for it yet.
        yield* records.create(orgId, system, {
          list: "expenses",
          title: "Invented annual licence",
          owner,
          state: "done",
          amount: inr(7_000),
          dateAt: on("2026-11-20"),
          originKey: "licence ahead",
        });
        const answer = cashAnswer(yield* cashPosition(orgId, now));
        if (!answer.known) return assert.fail(answer.note);
        assert.deepStrictEqual(answer.accounts, [
          {
            account: "HDFC Bank Account ••1234",
            closingBalance: "₹5,00,000.00",
            on: "2026-11-08",
            daysOld: 4,
            newerRead: {
              closingBalance: "₹9,00,000.00",
              on: "2026-11-10",
              standing: "not yet confirmed",
            },
          },
          {
            account: "Account ••9876",
            closingBalance: "$2,000.00",
            on: "2026-10-01",
            daysOld: 42,
            stale: "No statement covers the 42 days since 2026-10-01.",
          },
        ]);
        assert.deepStrictEqual(
          answer.notOfRecord?.map((one) => [one.account, one.standing]),
          [
            ["Account ••7777", "its totals don't check out"],
            ["Account ••8888", "its confirm was undone"],
          ],
        );
        const [rupees, dollars] = answer.byCurrency;
        assert.deepStrictEqual(rupees, {
          currency: "INR",
          accounts: 1,
          totalOfTheseAccounts: "₹5,00,000.00",
          recordedSince: {
            since: "2026-11-08",
            account: "not known",
            in: "₹20,000.00",
            out: "₹5,000.00",
          },
        });
        // A statement 4 days old is the balance, with no estimate; one 42 days old has one.
        assert.deepStrictEqual(dollars?.estimate, {
          now: "$2,000.00",
          label: "An estimate, not a bank figure.",
          assumes:
            "Every payment and paid expense recorded since 2026-10-01 moved through the account above, and the company has no other USD account.",
        });
        // Confirmed bank lines, totals off or not, set how far Avalon sees each account; undone,
        // scanned and unconfirmed reads don't. The company sees as far as its earliest account.
        const { bank } = yield* cashPosition(orgId, now);
        assert.deepStrictEqual(
          bank.accounts.map((one) => [one.label, one.from, one.through]),
          [
            ["Account ••7777", "2026-11-09", "2026-11-09"],
            ["Account ••9876", "2026-10-01", "2026-10-01"],
            ["HDFC Bank Account ••1234", "2026-10-01", "2026-11-08"],
          ],
        );
        assert.strictEqual(bank.through, "2026-10-01");
        // Every money answer an agent reads says it beside its figures, each account on cash.
        yield* turn(9, "How much cash do we have, and what is owed?");
        const seen = {
          knownThrough: "2026-10-01",
          note: "The confirmed bank statements cover every day to 2026-10-01 on the accounts Avalon Flow has; it can't see the bank after that day.",
        };
        const asked = yield* LeadMoney.moneyQuery(scope, { view: "cash" });
        assert.deepInclude(asked.bank, seen);
        assert.lengthOf((asked.bank?.accounts ?? []) as ReadonlyArray<unknown>, 3);
        assert.deepStrictEqual(
          (yield* LeadMoney.moneyQuery(scope, { view: "outlook" })).bank,
          seen,
        );
        assert.deepStrictEqual((yield* LeadMoney.money(scope, {})).bank, seen);

        // A second HDFC ••1234 balance Avalon can't link to the first is listed apart, and INR has no
        // total, estimate or runway.
        yield* statement("st_twin", {
          bank: "HDFC Bank",
          account: "1234",
          currency: "INR",
          from: "2026-10-01",
          to: "2026-10-31",
          opening: 10_000_00,
          closing: 70_000_00,
        });
        const twins = cashAnswer(yield* cashPosition(orgId, now));
        if (!twins.known) return assert.fail(twins.note);
        assert.deepStrictEqual(
          twins.accounts.map((one) => [one.account, one.closingBalance, one.cannotTellApart]),
          [
            ["HDFC Bank Account ••1234", "₹70,000.00", true],
            ["HDFC Bank Account ••1234", "₹5,00,000.00", true],
            ["Account ••9876", "$2,000.00", undefined],
          ],
        );
        const [withheld] = twins.byCurrency;
        if (withheld === undefined || !("totalWithheld" in withheld)) return assert.fail("a total");
        assert.isUndefined(withheld.estimate);
        assert.include(withheld.totalWithheld, "can't tell");
        const [runway] = outlookAnswer(yield* outlook(orgId, now)).runway;
        assert.deepStrictEqual(
          [runway?.currency, runway?.runwayMonths, runway?.cash],
          ["INR", null, undefined],
        );
      }).pipe(Effect.provide(layer)),
  );

  /** A bank alert mail's printed balance, an HDFC Bank INR account's unless said, sent at `sentAt`. */
  const bankAlert = (
    id: string,
    account: string,
    minor: number,
    sentAt: number,
    { bank = "HDFC Bank", currency = "INR" } = {},
  ) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_bank_alerts (org_id, alert_id, connection_id, thread_id, sent_at,
          outcome, bank, account, currency, balance_minor, seen_at)
        VALUES (${orgId}, ${id}, 'inbox', ${id}, ${sentAt}, 'recorded', ${bank}, ${account},
          ${currency}, ${minor}, ${sentAt})`;
    });
  const named = (
    cash: Pick<AvalonCash, "figures">,
    name: string,
  ): ReadonlyArray<AvalonNamedFigure> => (cash.figures ?? []).filter((one) => one.name === name);
  const hdfc = (to: string, closing: number) =>
    statement(`st_${to}`, {
      bank: "HDFC Bank",
      account: "4821",
      currency: "INR",
      from: "2026-10-01",
      to,
      closing,
    });

  it.effect(
    "a bank alert newer than the last statement is the balance and no estimate is given",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const now = yield* Clock.currentTimeMillis;
        const records = yield* AvalonRecords.AvalonRecords;
        yield* hdfc("2026-11-02", 200_000_00);
        yield* bankAlert("newest", "4821", 240_000_00, now - 3_600_000);
        yield* ensureBankList(orgId, now);
        const { row: bankRow } = yield* records.create(orgId, system, {
          list: "bank_transactions",
          title: "Invented cafe",
          owner,
          amount: inr(1_200),
          dateAt: on("2026-11-11"),
          originKey: "alert:invented-cafe",
          fields: { direction: "debit", account: "HDFC Bank ••4821" },
        });
        const cash = yield* OwnerMoneyAnswers.cash(people, { orgId });
        const label = "HDFC Bank Account ••4821";
        assert.deepStrictEqual(named(cash, "cash.balance"), [
          {
            name: "cash.balance",
            label,
            values: [inr(240_000)],
            asOf: DateTime.formatIso(DateTime.makeUnsafe(now - 3_600_000)),
            basis: "bank",
            source: "bank alert",
            parts: [{ label, values: [inr(240_000)] }],
            behind: { _tag: "list", list: "bank_transactions" },
          },
        ]);
        assert.deepStrictEqual(named(cash, "cash.estimate"), []);
        // The old fields keep today's statement total and estimate for old phones.
        assert.deepStrictEqual(cash.byCurrency[0]?.total, inr(200_000));
        assert.deepStrictEqual(cash.byCurrency[0]?.estimate, inr(200_000));
        // The bank's newest row, as the list keeps it.
        assert.deepStrictEqual(cash.recent, [
          {
            key: bankRow.key,
            title: "Invented cafe",
            line: "HDFC Bank ••4821",
            money: inr(-1_200),
            day: "2026-11-11",
            state: "unexplained",
            direction: "debit",
          },
        ]);
        // The agent quotes the alert's balance and no estimate.
        const answer = cashAnswer(yield* cashPosition(orgId, now));
        if (!answer.known) return assert.fail(answer.note);
        assert.deepInclude(answer.byCurrency[0], { totalOfTheseAccounts: "₹2,40,000.00" });
        assert.notProperty(answer.byCurrency[0], "estimate");
      }).pipe(Effect.provide(layer)),
  );

  it.effect("an estimate appears only when the newest bank figure is over a week old", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* defined(1, { template: "invoices" });
      yield* defined(3, { template: "expenses" });
      const records = yield* AvalonRecords.AvalonRecords;
      const { row: invoice } = yield* records.create(orgId, system, {
        list: "invoices",
        title: "Invented retainer",
        owner,
        amount: inr(50_000),
        originKey: "inv",
      });
      yield* records.pay(orgId, system, invoice.key, {
        amount: inr(20_000),
        paidOn: "2026-11-06",
        originKey: "pay",
      });
      const { row: hosting } = yield* records.create(orgId, system, {
        list: "expenses",
        title: "Invented hosting",
        owner,
        state: "done",
        amount: inr(5_000),
        dateAt: on("2026-11-07"),
        originKey: "hosting",
      });
      // A statement 3 days old: the balance alone, nothing moved since, no estimate.
      yield* hdfc("2026-11-09", 100_000_00);
      const fresh = yield* OwnerMoneyAnswers.cash(people, { orgId });
      assert.deepStrictEqual(
        named(fresh, "cash.balance").map((one) => [one.values, one.source]),
        [[[inr(100_000)], "statement"]],
      );
      assert.deepStrictEqual(named(fresh, "cash.moved_since"), []);
      assert.deepStrictEqual(named(fresh, "cash.estimate"), []);
      // With no bank list, the newest money Avalon recorded stands in for the bank's rows.
      assert.deepStrictEqual(
        fresh.recent?.map((one) => [one.key, one.money, one.day, one.state]),
        [
          [hosting.key, inr(-5_000), "2026-11-07", "recorded"],
          [invoice.key, inr(20_000), "2026-11-06", "recorded"],
        ],
      );

      // A statement 8 days old with money recorded since: balance plus in less out, an estimate.
      yield* sql`DELETE FROM avalon_bank_statements`;
      yield* hdfc("2026-11-04", 100_000_00);
      const week = yield* OwnerMoneyAnswers.cash(people, { orgId });
      const label = "HDFC Bank Account ••4821";
      assert.deepInclude(named(week, "cash.moved_since")[0], {
        values: [inr(15_000)],
        basis: "recorded",
        parts: [
          { label: "Money in", values: [inr(20_000)] },
          { label: "Money out", values: [inr(-5_000)] },
        ],
        behind: {
          _tag: "entries",
          keys: [hosting.key, invoice.key],
          more: 0,
          rows: [
            { key: hosting.key, title: "Invented hosting", day: "2026-11-07", money: inr(-5_000) },
            { key: invoice.key, title: "Invented retainer", day: "2026-11-06", money: inr(20_000) },
          ],
        },
      });
      assert.deepInclude(named(week, "cash.estimate")[0], {
        values: [inr(115_000)],
        basis: "estimate",
        tone: "look",
        parts: [
          { label, values: [inr(100_000)] },
          { label: "Money in", values: [inr(20_000)] },
          { label: "Money out", values: [inr(-5_000)] },
        ],
      });
      // The balance itself is never moved.
      assert.deepStrictEqual(named(week, "cash.balance")[0]?.values, [inr(100_000)]);

      // An alert 2 days ago is the balance: no estimate on top of it.
      yield* bankAlert("two-days", "4821", 112_000_00, on("2026-11-10"));
      const alerted = yield* OwnerMoneyAnswers.cash(people, { orgId });
      assert.deepStrictEqual(
        named(alerted, "cash.balance").map((one) => [one.values, one.source]),
        [[[inr(112_000)], "bank alert"]],
      );
      assert.deepStrictEqual(named(alerted, "cash.estimate"), []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("counts every omitted payment row, even on the same invoice", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const records = yield* AvalonRecords.AvalonRecords;
      const { row: invoice } = yield* records.create(orgId, system, {
        list: "invoices",
        title: "Invented instalments",
        owner,
        amount: inr(50),
        originKey: "instalments",
      });
      for (let index = 0; index < 21; index += 1) {
        yield* records.pay(orgId, system, invoice.key, {
          amount: inr(1),
          paidOn: "2026-11-06",
          originKey: `instalment-${index}`,
        });
      }
      yield* hdfc("2026-11-04", 100_000_00);
      const cash = yield* OwnerMoneyAnswers.cash(people, { orgId });
      const [moved] = named(cash, "cash.moved_since");
      assert.deepStrictEqual(moved?.values, [inr(21)]);
      const behind = moved?.behind;
      if (behind?._tag !== "entries") return assert.fail("expected the counted payments");
      assert.deepStrictEqual(behind.keys, [invoice.key]);
      assert.lengthOf(behind.rows ?? [], 20);
      assert.strictEqual(behind.more, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("partner totals are their own figures", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('meera', ${orgId}, 'meera', 'Meera Iyer', ${at}, 'co_owner'),
          ('zoya', ${orgId}, 'zoya', 'Zoya Rao', ${at}, 'member')`;
      yield* scopesNamed(orgId);
      yield* defined(3, { template: "expenses" });
      const records = yield* AvalonRecords.AvalonRecords;
      const spend = (key: string, day: string, rupees: number, by: string) =>
        records.create(orgId, system, {
          owner,
          originKey: key,
          list: "expenses",
          title: `Invented ${key}`,
          state: "done",
          amount: inr(rupees),
          dateAt: on(day),
          fields: { fundedBy: `person:${by}` },
        });
      const { row: domain } = yield* spend("domain", "2026-10-02", 4_200, "meera");
      const { row: fonts } = yield* spend("fonts", "2026-10-05", 1_800, "meera");
      const { row: refund } = yield* spend("refund", "2026-10-07", -3_000, "zoya");
      const now = yield* Clock.currentTimeMillis;
      const cash = decodeCash(yield* OwnerMoneyAnswers.cash(people, { orgId }));
      const shared = {
        asOf: DateTime.formatIso(DateTime.makeUnsafe(now)),
        basis: "recorded" as const,
      };
      assert.deepStrictEqual(named(cash, "partners.owed"), [
        {
          name: "partners.owed",
          label: "Meera Iyer",
          partnerPersonId: AvalonPersonId.make("meera"),
          values: [inr(6_000)],
          ...shared,
          source: "recorded in Avalon Flow",
          line: "2 expenses paid personally, since 2 Oct",
          behind: {
            _tag: "entries",
            keys: [domain.key, fonts.key],
            more: 0,
            rows: [
              { key: domain.key, title: domain.title, day: "2026-10-02", money: inr(4_200) },
              { key: fonts.key, title: fonts.title, day: "2026-10-05", money: inr(1_800) },
            ],
          },
        },
      ]);
      assert.deepStrictEqual(named(cash, "partners.holds"), [
        {
          name: "partners.holds",
          label: "Zoya Rao",
          partnerPersonId: AvalonPersonId.make("zoya"),
          values: [inr(-3_000)],
          ...shared,
          source: "recorded in Avalon Flow",
          line: "holds ₹3,000.00: a refund received personally",
          behind: {
            _tag: "entries",
            keys: [refund.key],
            more: 0,
            rows: [{ key: refund.key, title: refund.title, day: "2026-10-07", money: inr(-3_000) }],
          },
        },
      ]);
      const meera = [{ _tag: "person" as const, orgId, personId: AvalonPersonId.make("meera") }];
      const coOwnerCash = decodeCash(yield* OwnerMoneyAnswers.cash(meera, { orgId }));
      assert.deepStrictEqual(coOwnerCash.figures, cash.figures);
      // The entries' words and partner IDs ride on the owner-level read.
      // Zoya, a teammate, is refused all of it.
      const zoya = [{ _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") }];
      assert.include(yield* Effect.flip(OwnerMoneyAnswers.cash(zoya, { orgId })), {
        reason: "not_allowed",
      });
      // The outlook's own partner rows, which old phones read, are as they were.
      assert.deepStrictEqual((yield* OwnerMoneyAnswers.outlook(people, { orgId })).owedToPartners, [
        {
          personId: AvalonPersonId.make("meera"),
          name: "Meera Iyer",
          address: null,
          owed: [inr(6_000)],
          expenses: 2,
          oldest: "2026-10-02",
        },
        {
          personId: AvalonPersonId.make("zoya"),
          name: "Zoya Rao",
          address: null,
          owed: [inr(-3_000)],
          expenses: 1,
          oldest: "2026-10-07",
        },
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("the old estimate field is still filled", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const records = yield* AvalonRecords.AvalonRecords;
      const { row: invoice } = yield* records.create(orgId, system, {
        list: "invoices",
        title: "Invented retainer",
        owner,
        amount: inr(50_000),
        originKey: "inv",
      });
      yield* records.pay(orgId, system, invoice.key, {
        amount: inr(20_000),
        paidOn: "2026-11-10",
        originKey: "pay",
      });
      // One account, its balance 3 days old: every balance from one day, as before.
      yield* hdfc("2026-11-09", 100_000_00);
      const cash = yield* OwnerMoneyAnswers.cash(people, { orgId });
      assert.deepInclude(cash.byCurrency[0], {
        total: inr(100_000),
        sameDay: true,
        receivedSince: inr(20_000),
        estimate: inr(120_000),
      });
      // The new figures say what moved since, and give no estimate on a fresh statement.
      assert.deepStrictEqual(named(cash, "cash.moved_since")[0]?.values, [inr(20_000)]);
      assert.deepStrictEqual(named(cash, "cash.estimate"), []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("one account's alerts count once, the newest, however the bank's name is cased", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const now = yield* Clock.currentTimeMillis;
      const balances = (cash: Effect.Success<ReturnType<typeof OwnerMoneyAnswers.cash>>) =>
        named(cash, "cash.balance").map((one) => [one.values, one.parts?.length]);
      // No statement: yesterday's alert and today's, one sender spelled two ways, are one account.
      yield* bankAlert("yesterday", "4821", 10_000_00, now - 86_400_000, { bank: "HDFC Bank" });
      yield* bankAlert("today", "4821", 12_000_00, now - 3_600_000, { bank: "hdfc bank" });
      const alone = yield* OwnerMoneyAnswers.cash(people, { orgId });
      assert.deepStrictEqual(balances(alone), [[[inr(12_000)], 1]]);
      assert.lengthOf(alone.alertAccounts ?? [], 1);
      // Beside an older statement, the newest alert is the balance, whichever spelling sent it.
      yield* sql`DELETE FROM avalon_bank_alerts`;
      yield* hdfc("2026-11-02", 9_000_00);
      yield* bankAlert("yesterday", "4821", 10_000_00, now - 86_400_000, { bank: "hdfc bank" });
      yield* bankAlert("today", "4821", 12_000_00, now - 3_600_000, { bank: "HDFC Bank" });
      const beside = yield* OwnerMoneyAnswers.cash(people, { orgId });
      assert.deepStrictEqual(balances(beside), [[[inr(12_000)], 1]]);
      assert.deepStrictEqual(beside.accounts[0]?.alert?.balance, {
        minor: 12_000_00,
        currency: "INR",
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("an alert that may be a statement's account withholds the total, saying why", () =>
    Effect.gen(function* () {
      yield* seed;
      const now = yield* Clock.currentTimeMillis;
      // A statement with no digits, and a later alert for ••4821: one account or two.
      yield* statement("st_nodigits", {
        bank: "HDFC Bank",
        account: null,
        currency: "INR",
        from: "2026-10-01",
        to: "2026-11-09",
        closing: 10_000_00,
      });
      yield* bankAlert("later", "4821", 12_000_00, now - 3_600_000);
      const cash = yield* OwnerMoneyAnswers.cash(people, { orgId });
      assert.deepStrictEqual(named(cash, "cash.balance"), [
        {
          name: "cash.balance",
          label: "INR accounts",
          values: [],
          asOf: null,
          basis: "bank",
          source: "bank",
          line: "No total: Avalon Flow can't tell whether HDFC Bank ••4821 is an account a statement already has",
          parts: [
            { label: "HDFC Bank Account", values: [inr(10_000)] },
            { label: "HDFC Bank ••4821", values: [inr(12_000)] },
          ],
          tone: "look",
        },
      ]);
      assert.deepStrictEqual(named(cash, "cash.estimate"), []);
      assert.deepStrictEqual(named(cash, "cash.moved_since"), []);
      // The old fields are as they were.
      assert.deepStrictEqual(cash.byCurrency[0]?.total, inr(10_000));
      // The agent gives no total either, and says why.
      const answer = cashAnswer(yield* cashPosition(orgId, now));
      if (!answer.known) return assert.fail(answer.note);
      assert.notProperty(answer.byCurrency[0], "totalOfTheseAccounts");
      assert.deepInclude(answer.byCurrency[0], {
        currency: "INR",
        accounts: 2,
        totalWithheld:
          "Avalon Flow can't tell whether the bank alert of HDFC Bank ••4821 is of an account a statement already gives, so INR has no total. A statement with that account's last four digits would tell.",
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("the agent quotes a balance the bank's alerts alone give", () =>
    Effect.gen(function* () {
      yield* seed;
      const now = yield* Clock.currentTimeMillis;
      yield* bankAlert("only", "4821", 12_000_00, now - 3_600_000);
      const alone = cashAnswer(yield* cashPosition(orgId, now));
      if (!alone.known) return assert.fail(alone.note);
      assert.deepStrictEqual(alone.byCurrency, [
        {
          currency: "INR",
          accounts: 1,
          totalOfTheseAccounts: "₹12,000.00",
          noConfirmedStatement:
            "No bank statement the owner confirmed gives a balance in INR: this total is the bank's alert mails only.",
          recordedSince: { since: "2026-11-12", account: "not known", in: "₹0.00", out: "₹0.00" },
        },
      ]);
      // With a dollar statement beside it, both currencies are quoted.
      yield* statement("st_usd", {
        bank: "Invented Bank",
        account: "9001",
        currency: "USD",
        to: "2026-11-09",
        closing: 2_000_00,
      });
      const both = cashAnswer(yield* cashPosition(orgId, now));
      if (!both.known) return assert.fail(both.note);
      assert.deepStrictEqual(
        both.byCurrency.map((one) => [
          one.currency,
          "totalOfTheseAccounts" in one ? one.totalOfTheseAccounts : undefined,
        ]),
        [
          ["INR", "₹12,000.00"],
          ["USD", "$2,000.00"],
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("recorded money counts in the currency that arrived, not the invoice's", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const records = yield* AvalonRecords.AvalonRecords;
      const { row: invoice } = yield* records.create(orgId, system, {
        list: "invoices",
        title: "Invented euro retainer",
        owner,
        amount: { minor: 100_00, currency: "EUR" },
        originKey: "inv-eur",
      });
      yield* records.pay(orgId, system, invoice.key, {
        amount: { minor: 100_00, currency: "EUR" },
        received: inr(9_300),
        rate: "93",
        paidOn: "2026-11-06",
        originKey: "pay-eur",
      });
      // An INR statement 8 days old: the rupees that arrived move its estimate.
      yield* hdfc("2026-11-04", 100_000_00);
      const cash = yield* OwnerMoneyAnswers.cash(people, { orgId });
      assert.deepStrictEqual(named(cash, "cash.moved_since")[0]?.values, [inr(9_300)]);
      assert.deepStrictEqual(named(cash, "cash.estimate")[0]?.values, [inr(109_300)]);
      assert.deepStrictEqual(
        (cash.figures ?? []).flatMap((one) => one.values.map((money) => money.currency)),
        ["INR", "INR", "INR"],
      );
      // An older client reads its estimate from here: the same rupees.
      assert.deepStrictEqual(cash.byCurrency[0]?.estimate, inr(109_300));
      assert.deepStrictEqual(
        cash.recent?.map((one) => [one.key, one.money, one.day]),
        [[invoice.key, inr(9_300), "2026-11-06"]],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("recent money is cut by the day it left the company, newest first", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "expenses" });
      const records = yield* AvalonRecords.AvalonRecords;
      const spend = (key: string, day: string, rupees: number, fields = {}) =>
        records.create(orgId, system, {
          owner,
          originKey: key,
          list: "expenses",
          title: `Invented ${key}`,
          state: "done",
          amount: inr(rupees),
          dateAt: on(day),
          fields,
        });
      const { row: laptop } = yield* spend("laptop", "2026-11-01", 4_000, {
        reimbursement: "repaid",
        repaidOn: "2026-11-12",
      });
      for (const [n, day] of [
        "2026-11-02",
        "2026-11-03",
        "2026-11-04",
        "2026-11-05",
        "2026-11-06",
      ].entries())
        yield* spend(`supplies-${n}`, day, 100 * (n + 1));
      // Stored as repaid later this month: it hasn't left yet, and takes no place.
      const { row: chair } = yield* spend("chair", "2026-11-07", 900, {
        reimbursement: "repaid",
        repaidOn: "2026-11-12",
      });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.repaidOn', '2026-11-20')
        WHERE org_id = ${orgId} AND record_id = ${chair.recordId}`;
      yield* scopesNamed(orgId);
      const cash = yield* OwnerMoneyAnswers.cash(people, { orgId });
      assert.deepStrictEqual(
        cash.recent?.map((one) => [one.title, one.day]),
        [
          [laptop.title, "2026-11-12"],
          ["Invented supplies-4", "2026-11-06"],
          ["Invented supplies-3", "2026-11-05"],
          ["Invented supplies-2", "2026-11-04"],
          ["Invented supplies-1", "2026-11-03"],
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a partner holding company money is negative, net of what they paid", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('zoya', ${orgId}, 'zoya', 'Zoya Rao', ${at}, 'member')`;
      yield* scopesNamed(orgId);
      yield* defined(1, { template: "expenses" });
      const records = yield* AvalonRecords.AvalonRecords;
      const spend = (key: string, day: string, rupees: number) =>
        records.create(orgId, system, {
          owner,
          originKey: key,
          list: "expenses",
          title: `Invented ${key}`,
          state: "done",
          amount: inr(rupees),
          dateAt: on(day),
          fields: { fundedBy: "person:zoya" },
        });
      const { row: refund } = yield* spend("refund", "2026-11-03", -5_000);
      const { row: taxi } = yield* spend("taxi", "2026-11-04", 2_000);
      const cash = yield* OwnerMoneyAnswers.cash(people, { orgId });
      assert.deepStrictEqual(named(cash, "partners.owed"), []);
      assert.deepInclude(named(cash, "partners.holds")[0], {
        label: "Zoya Rao",
        values: [inr(-3_000)],
        line: "holds ₹3,000.00: a refund received personally, less 1 expense paid personally",
        behind: {
          _tag: "entries",
          keys: [refund.key, taxi.key],
          more: 0,
          rows: [
            { key: refund.key, title: refund.title, day: "2026-11-03", money: inr(-5_000) },
            { key: taxi.key, title: taxi.title, day: "2026-11-04", money: inr(2_000) },
          ],
        },
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a recent bank row says what it was explained as", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const now = yield* Clock.currentTimeMillis;
      yield* defined(1, { template: "invoices" });
      yield* ensureBankList(orgId, now);
      const records = yield* AvalonRecords.AvalonRecords;
      const invoice = (key: string) =>
        records.create(orgId, system, {
          list: "invoices",
          title: `Invented ${key}`,
          owner,
          amount: inr(50_000),
          originKey: key,
        });
      const { row: paidByLink } = yield* invoice("linked");
      const { row: paidByStatement } = yield* invoice("statement");
      const bankRow = (key: string, day: string, direction: string) =>
        records.create(orgId, system, {
          list: "bank_transactions",
          title: `Invented ${key}`,
          owner,
          amount: inr(50_000),
          dateAt: on(day),
          originKey: `alert:${key}`,
          fields: { direction, account: "HDFC Bank ••4821" },
        });
      // Explained from the list as paying an invoice: the row links it.
      const { row: credit } = yield* bankRow("credit", "2026-11-10", "credit");
      yield* records.update(orgId, system, credit.key, {
        state: "done",
        category: "payment received",
      });
      yield* records.link(orgId, system, credit.recordId, {
        kind: "record",
        target: paidByLink.recordId,
        relation: "relates",
        label: paidByLink.key,
      });
      // Confirmed against an invoice from a statement: its entry names the invoice.
      const { row: confirmed } = yield* bankRow("confirmed", "2026-11-09", "credit");
      yield* records.update(orgId, system, confirmed.key, {
        state: "done",
        category: "payment received",
      });
      yield* hdfc("2026-11-09", 100_000_00);
      yield* sql`INSERT INTO avalon_bank_statement_entries (org_id, statement_id, seq, row_index,
          bank_record_id, action, target_record_id)
        VALUES (${orgId}, 'st_2026-11-09', 1, 0, ${confirmed.recordId}, 'payment',
          ${paidByStatement.recordId})`;
      // Explained by its category alone, and not explained at all.
      const { row: fee } = yield* bankRow("fee", "2026-11-08", "debit");
      yield* records.update(orgId, system, fee.key, { state: "done", category: "charges" });
      yield* bankRow("open", "2026-11-07", "debit");
      const cash = yield* OwnerMoneyAnswers.cash(people, { orgId });
      assert.deepStrictEqual(
        cash.recent?.map((one) => [one.title, one.line, one.state]),
        [
          ["Invented credit", `Payment received · ${paidByLink.key}`, "explained"],
          ["Invented confirmed", `Payment received · ${paidByStatement.key}`, "explained"],
          ["Invented fee", "Charges", "explained"],
          ["Invented open", "HDFC Bank ••4821", "unexplained"],
        ],
      );
      // Read by day, the bank list is newest first whatever each row's state.
      const byDay = yield* OwnerWork.list(people, {
        orgId,
        list: "bank_transactions",
        newestFirst: true,
      });
      assert.deepStrictEqual(
        byDay.records.map((one) => one.title),
        ["Invented credit", "Invented confirmed", "Invented fee", "Invented open"],
      );
      // The bank list says the same of every row it pages, by what each was matched to.
      const bank = { orgId, list: "bank_transactions", matches: true as const };
      assert.sameDeepMembers(
        [...((yield* OwnerWork.list(people, bank)).matched ?? [])],
        [
          { key: credit.key, to: [{ key: paidByLink.key, title: "Invented linked" }] },
          { key: confirmed.key, to: [{ key: paidByStatement.key, title: "Invented statement" }] },
        ],
      );
      // It names other lists' entries: a teammate is told none of it.
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('zoya', ${orgId}, 'zoya', 'Zoya Rao', ${at})`;
      yield* scopesNamed(orgId);
      const zoya = [{ _tag: "person" as const, orgId, personId: AvalonPersonId.make("zoya") }];
      const seen = yield* Effect.result(OwnerWork.list(zoya, bank));
      assert.isUndefined(seen._tag === "Success" ? seen.success.matched : undefined);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "read one account's monthly CSV statements as one account, whatever each said of its digits",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(Date.parse("2026-12-06T02:45:00.000Z"));
        const now = yield* Clock.currentTimeMillis;
        const october = [
          ["2026-10-01", "credit", 1_800_00, 1_800_00],
          ["2026-10-30", "credit", 47_150_00, 48_950_00],
          ["2026-10-31", "debit", 50_00, 48_900_00],
        ] as const;
        const november = [
          ["2026-11-01", "debit", 100_00, 48_800_00],
          ["2026-11-30", "debit", 40_00, 48_760_00],
        ] as const;
        const december = [
          ["2026-12-01", "debit", 110_00, 48_650_00],
          ["2026-12-31", "debit", 60_00, 48_590_00],
        ] as const;
        const csv = (
          id: string,
          account: string | null,
          rows: ReadonlyArray<readonly [string, "credit" | "debit", number, number]>,
        ) => statement(id, { account, currency: "INR", to: rows.at(-1)![0], closing: null, rows });
        const seen = Effect.gen(function* () {
          const cash = yield* cashPosition(orgId, now);
          const answer = cashAnswer(cash);
          if (!answer.known) return assert.fail(answer.note);
          return {
            accounts: answer.accounts.map((one) => [one.account, one.closingBalance, one.on]),
            apart: answer.accounts.some((one) => one.cannotTellApart === true),
            total: answer.byCurrency.map((one) =>
              "totalOfTheseAccounts" in one ? one.totalOfTheseAccounts : null,
            ),
            through: cash.bank.through,
            known: cash.bank.accounts.map((one) => [one.label, one.from, one.through]),
          };
        });
        // October stored before the file's account column was read, November with its digits.
        yield* csv("st_oct", null, october);
        yield* csv("st_nov", "1234", november);
        assert.deepStrictEqual(yield* seen, {
          accounts: [["Account ••1234", "₹48,760.00", "2026-11-30"]],
          apart: false,
          total: ["₹48,760.00"],
          through: "2026-11-30",
          known: [["Account ••1234", "2026-10-01", "2026-11-30"]],
        });
        // December runs to the 31st on the 6th: Avalon sees the bank to today, not past it.
        yield* csv("st_dec", "1234", december);
        assert.deepStrictEqual(yield* seen, {
          accounts: [["Account ••1234", "₹48,590.00", "2026-12-31"]],
          apart: false,
          total: ["₹48,590.00"],
          through: "2026-12-06",
          known: [["Account ••1234", "2026-10-01", "2026-12-06"]],
        });
        // A newest-first file reverses the order *within* each day too. The October closing
        // must chain to November's opening, and the very last debit sets the cash figure.
        yield* sql`DELETE FROM avalon_bank_statements`;
        yield* csv("st_oct", null, [
          ["2026-10-31", "debit", 250_00, 48_900_00],
          ["2026-10-31", "credit", 200_00, 49_150_00],
          ...october.slice(0, 2).toReversed(),
        ]);
        yield* csv("st_nov", "1234", [
          ["2026-11-30", "debit", 20_00, 48_760_00],
          ["2026-11-30", "debit", 20_00, 48_780_00],
          ["2026-11-01", "debit", 50_00, 48_800_00],
          ["2026-11-01", "debit", 50_00, 48_850_00],
        ]);
        const newestFirst = yield* seen;
        assert.deepStrictEqual(newestFirst.known, [["Account ••1234", "2026-10-01", "2026-11-30"]]);
        assert.deepStrictEqual(newestFirst.accounts, [
          ["Account ••1234", "₹48,760.00", "2026-11-30"],
        ]);
        // Even a file covering just one day can prove its order with signed movements.
        yield* sql`DELETE FROM avalon_bank_statements`;
        yield* csv("st_oct", null, october);
        yield* csv("st_nov", "1234", [
          ["2026-11-01", "debit", 40_00, 48_760_00],
          ["2026-11-01", "debit", 100_00, 48_800_00],
        ]);
        const oneDay = yield* seen;
        assert.deepStrictEqual(oneDay.known, [["Account ••1234", "2026-10-01", "2026-11-01"]]);
        assert.deepStrictEqual(oneDay.accounts, [["Account ••1234", "₹48,760.00", "2026-11-01"]]);
        // A previously confirmed file can cover the day without proving which balance closed it.
        yield* sql`DELETE FROM avalon_bank_statements`;
        yield* csv("st_day", "1234", [
          ["2026-12-05", "credit", 10_00, 110_00],
          ["2026-12-05", "debit", 10_00, 100_00],
        ]);
        const ambiguous = yield* cashPosition(orgId, now);
        assert.isFalse(ambiguous.known);
        assert.strictEqual(ambiguous.bank.through, "2026-12-05");
        // October and December without November: one account with a gap, seen to October's end.
        yield* sql`DELETE FROM avalon_bank_statements`;
        yield* csv("st_oct", "1234", october);
        yield* csv("st_dec", "1234", december);
        assert.deepStrictEqual(yield* seen, {
          accounts: [["Account ••1234", "₹48,590.00", "2026-12-31"]],
          apart: false,
          total: ["₹48,590.00"],
          through: "2026-10-31",
          known: [["Account ••1234", "2026-10-01", "2026-10-31"]],
        });
      }).pipe(Effect.provide(layer)),
  );

  it.effect("an expenses list counts each tab, this month's as Money's spent counts it", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* TestClock.setTime(Date.parse("2026-10-25T06:00:00.000Z"));
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('meera', ${orgId}, 'meera', 'Meera', ${at}, 'co_owner')`;
      yield* scopesNamed(orgId);
      yield* defined(3, { template: "expenses" });
      const records = yield* AvalonRecords.AvalonRecords;
      const spend = (key: string, day: string, state: "open" | "done", fields = {}) =>
        records.create(orgId, system, {
          owner,
          originKey: key,
          list: "expenses",
          title: `Invented ${key}`,
          state,
          amount: inr(1_000),
          dateAt: on(day),
          fields,
        });
      yield* spend("rent", "2026-10-01", "done");
      yield* spend("fonts", "2026-10-12", "done");
      yield* spend("august", "2026-09-28", "done");
      yield* spend("unpaid", "2026-10-20", "open");
      // Paid by a partner and not paid back: it hasn't left the company, so not this month's.
      yield* spend("owed", "2026-10-03", "done", { fundedBy: "person:meera" });
      const page = yield* OwnerWork.list(people, {
        orgId,
        list: "expenses",
        states: ["done"],
        kept: true,
        spentFrom: "2026-10-01",
        spentTo: "2026-10-31",
        stateCounts: true,
      });
      assert.deepStrictEqual(page.stateCounts, {
        all: 5,
        states: [
          { state: "open", count: 1 },
          { state: "done", count: 4 },
          { state: "dropped", count: 0 },
        ],
        late: 0,
        thisMonth: page.total,
        month: "2026-10",
      });
      assert.strictEqual(page.total, 2);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "count what partners are owed as going out, and their expenses in runway only once repaid",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('meera', ${orgId}, 'meera', 'Meera', ${at}, 'co_owner'),
            ('arjun', ${orgId}, 'arjun', 'Arjun', ${at}, 'member')`;
        yield* scopesNamed(orgId);
        yield* defined(3, { template: "expenses" });
        const records = yield* AvalonRecords.AvalonRecords;
        const spend = (key: string, day: string, rupees: number, fields = {}) =>
          records.create(orgId, system, {
            owner,
            originKey: key,
            list: "expenses",
            title: `Invented ${key}`,
            state: "done",
            amount: inr(rupees),
            dateAt: on(day),
            fields,
          });
        for (const day of ["2026-08-01", "2026-09-10", "2026-10-10"])
          yield* spend(`payroll ${day}`, day, 100_000);
        yield* spend("repaid", "2026-09-12", 20_000, {
          fundedBy: "person:meera",
          reimbursement: "repaid",
          repaidOn: "2026-10-20",
        });
        yield* spend("owed", "2026-10-02", 5_000, { fundedBy: "person:meera" });
        yield* spend("given", "2026-08-03", 7_000, {
          fundedBy: "person:meera",
          reimbursement: "not reimbursable",
        });
        // As an import left them before K210: an address that paid, and nothing said yet.
        const imported = (key: string, day: string, rupees: number, address: string) =>
          Effect.gen(function* () {
            const { row } = yield* spend(key, day, rupees);
            yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json,
                '$.paidPersonallyBy', ${address}) WHERE record_id = ${row.recordId}`;
            yield* scopesNamed(orgId);
            return row.key;
          });
        const first = yield* imported("domain", "2026-09-01", 3_000, "meera@invented.example");
        const second = yield* imported(
          "laptop",
          "2026-10-05",
          60_000,
          "Meera.Home@invented.example",
        );
        const figures = Effect.gen(function* () {
          const { paidPersonallyNotYetSaid: _unsaid, ...view } = outlookAnswer(
            yield* outlook(orgId, NOW),
          );
          return { view, cash: cashAnswer(yield* cashPosition(orgId, NOW)) };
        });

        // K210 again on a list it hadn't reached: no figure moves, nothing is marked owed.
        const fields = yield* sql<{ json: string }>`SELECT definition_json AS json
          FROM avalon_registers WHERE org_id = ${orgId} AND register_id = 'expenses'`;
        const definition = JSON.parse(fields[0]!.json) as {
          fields: ReadonlyArray<{ key: string }>;
        };
        const before = JSON.stringify({
          ...definition,
          fields: definition.fields.filter(
            (one) => !["fundedBy", "reimbursement", "repaidOn"].includes(one.key),
          ),
        });
        yield* sql`UPDATE avalon_registers SET definition_json = ${before}, built_in = 0
          WHERE org_id = ${orgId} AND register_id = 'expenses'`;
        yield* scopesNamed(orgId);
        const unmigrated = yield* figures;
        yield* sql`DELETE FROM avalon_sql_migrations WHERE migration_id >= 210`;
        yield* runAvalonMigrations();
        assert.deepStrictEqual(yield* figures, unmigrated);

        const view = outlookAnswer(yield* outlook(orgId, NOW));
        assert.deepStrictEqual(
          view.windows.map((one) => one.expectedOut),
          ["₹5,000.00", "₹5,000.00", "₹5,000.00"],
        );
        assert.deepStrictEqual(view.owedToPartnersCountedAsGoingOut, [
          { partner: "Meera", owed: "₹5,000.00", expenses: 1 },
        ]);
        assert.deepStrictEqual(view.paidPersonallyNotYetSaid, [
          { address: "meera.home@invented.example", total: "₹60,000.00", expenses: 1 },
          { address: "meera@invented.example", total: "₹3,000.00", expenses: 1 },
        ]);
        // Repaid in October, so not September's; owed and given never left the company; an
        // import not yet said counts on its own day, as it did before.
        assert.deepStrictEqual(
          view.runway[0]?.lastThreeMonths.map((one) => [one.month, one.out]),
          [
            ["2026-08", "₹1,00,000.00"],
            ["2026-09", "₹1,03,000.00"],
            ["2026-10", "₹1,80,000.00"],
          ],
        );
        // Spent's drill-down holds exactly what each month's figure counts.
        const spentIn = (spentFrom: string, spentTo: string) =>
          OwnerWork.list(people, {
            orgId,
            list: "expenses",
            states: ["done"],
            kept: true,
            spentFrom,
            spentTo,
            totalsBy: "none",
          }).pipe(
            Effect.map((page) => [
              page.records.map((one) => one.title).toSorted(),
              page.totals?.total,
            ]),
          );
        assert.deepStrictEqual(
          [yield* spentIn("2026-09-01", "2026-09-30"), yield* spentIn("2026-10-01", "2026-10-31")],
          [
            [["Invented domain", "Invented payroll 2026-09-10"], [inr(103_000)]],
            [["Invented laptop", "Invented payroll 2026-10-10", "Invented repaid"], [inr(180_000)]],
          ],
        );

        const as = (personId: string) => [
          { _tag: "person" as const, orgId, personId: AvalonPersonId.make(personId) },
        ];
        const match = (
          address: string,
          settled: "owed" | "repaid",
          seen?: Effect.Success<ReturnType<typeof seenOf>>,
        ) => ({
          orgId,
          address,
          personId: AvalonPersonId.make("meera"),
          settled,
          ...(seen === undefined ? {} : { seen }),
        });
        assert.strictEqual(
          (yield* Effect.flip(
            OwnerMoneyAnswers.matchPartner(as("arjun"), match("meera@invented.example", "owed")),
          ))._tag,
          "AvalonChatError",
        );
        // A co-owner says the first was paid back long ago: every figure stays where it was.
        assert.deepStrictEqual(
          yield* OwnerMoneyAnswers.matchPartner(
            as("meera"),
            match(
              " Meera@Invented.example",
              "repaid",
              yield* seenOf("meera@invented.example", true),
            ),
          ),
          { matched: [first] },
        );
        const { paidPersonallyNotYetSaid: _left, ...settledView } = outlookAnswer(
          yield* outlook(orgId, NOW),
        );
        assert.deepStrictEqual(settledView, unmigrated.view);
        // The owner says the second is still owed: it goes out now and leaves October's spend.
        assert.deepStrictEqual(
          yield* OwnerMoneyAnswers.matchPartner(
            people,
            match(
              "meera.home@invented.example",
              "owed",
              yield* seenOf("meera.home@invented.example", true),
            ),
          ),
          { matched: [second] },
        );
        const owed = yield* OwnerMoneyAnswers.outlook(people, { orgId });
        assert.strictEqual(owed.partnersUnsaid, undefined);
        assert.deepStrictEqual(owed.owedToPartners, [
          {
            personId: AvalonPersonId.make("meera"),
            name: "Meera",
            address: null,
            owed: [inr(65_000)],
            expenses: 2,
            oldest: "2026-10-02",
          },
        ]);
        const after = outlookAnswer(yield* outlook(orgId, NOW));
        assert.deepStrictEqual(
          after.runway[0]?.lastThreeMonths.map((one) => [one.month, one.out]),
          [
            ["2026-08", "₹1,00,000.00"],
            ["2026-09", "₹1,03,000.00"],
            ["2026-10", "₹1,20,000.00"],
          ],
        );
        const asked = yield* LeadMoney.moneyQuery(scope, { view: "partners" });
        // Amounts as Avalon writes them, so the agent quotes them and never converts minor units.
        const [meera] = (
          asked.answer as {
            partners: ReadonlyArray<{
              owed: ReadonlyArray<string>;
              oldest: ReadonlyArray<{ key: string; money: string }>;
            }>;
          }
        ).partners;
        assert.deepStrictEqual(
          [meera?.owed, meera?.oldest.map((one) => [one.key, one.money])],
          [
            ["₹65,000.00"],
            [
              ["EXP-5", "₹5,000.00"],
              [second, "₹60,000.00"],
            ],
          ],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "read a company's own Reimbursement text as nothing owed: K210 moves it off Avalon's key",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* defined(3, { template: "expenses" });
        // As a company's list was before: its own Reimbursement, a note, under Avalon's key.
        const [list] = yield* sql<{ json: string }>`SELECT definition_json AS json
          FROM avalon_registers WHERE org_id = ${orgId} AND register_id = 'expenses'`;
        const definition = JSON.parse(list!.json) as {
          fields: ReadonlyArray<{ key: string; label: string; type: string }>;
        };
        const own = JSON.stringify({
          ...definition,
          fields: [
            ...definition.fields.filter(
              (one) => !["fundedBy", "reimbursement", "repaidOn"].includes(one.key),
            ),
            { key: "reimbursement", label: "Reimbursement", type: "text", sensitive: false },
          ],
        });
        yield* sql`UPDATE avalon_registers SET definition_json = ${own}, built_in = 0
          WHERE org_id = ${orgId} AND register_id = 'expenses'`;
        yield* scopesNamed(orgId);
        const records = yield* AvalonRecords.AvalonRecords;
        const { row } = yield* records.create(orgId, system, {
          owner,
          originKey: "claim",
          list: "expenses",
          title: "Invented client dinner",
          state: "done",
          amount: inr(9_000),
          dateAt: on("2026-10-10"),
          fields: { reimbursement: "owed" },
        });
        yield* sql`DELETE FROM avalon_sql_migrations WHERE migration_id >= 210`;
        yield* runAvalonMigrations();

        const view = outlookAnswer(yield* outlook(orgId, NOW));
        const fields = JSON.parse((yield* records.get(orgId, row.key))!.fieldsJson);
        assert.deepStrictEqual(
          [
            fields,
            view.owedToPartnersCountedAsGoingOut,
            view.runway[0]?.lastThreeMonths.find((one) => one.month === "2026-10")?.out,
          ],
          [{ reimbursement2: "owed" }, undefined, "₹9,000.00"],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "owe each partner the net of their list per currency, and count each expense once, when repaid",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('meera', ${orgId}, 'meera', 'Meera', ${at}, 'co_owner'),
            ('dev', ${orgId}, 'dev', 'Dev Malhotra', ${at}, 'member')`;
        yield* scopesNamed(orgId);
        yield* defined(3, { template: "expenses" });
        const records = yield* AvalonRecords.AvalonRecords;
        const spend = (
          key: string,
          day: string,
          money: { minor: number; currency: string },
          fields: Record<string, string>,
          state: "done" | "dropped" = "done",
        ) =>
          records.create(orgId, system, {
            owner,
            originKey: key,
            list: "expenses",
            title: `Invented ${key}`,
            state,
            amount: money,
            dateAt: on(day),
            fields,
          });
        const meera = { fundedBy: "person:meera" };
        yield* spend("domain", "2026-09-01", inr(4_200), meera);
        yield* spend("domain refund", "2026-09-03", inr(-1_000), meera);
        yield* spend("font licence", "2026-09-04", { minor: 3_000, currency: "USD" }, meera);
        const { row: suggested } = yield* spend("suggested", "2026-09-05", inr(900), meera);
        yield* sql`UPDATE avalon_records SET confirmed = 0 WHERE record_id = ${suggested.recordId}`;
        yield* spend("dropped", "2026-09-06", inr(800), meera, "dropped");
        yield* spend("train", "2026-10-01", inr(500), { fundedBy: "person:dev" });

        const partners = yield* partnersOwed(orgId, "INR");
        // Each figure is the sum of its own list, per currency, refunds taking their part off.
        for (const partner of partners)
          assert.deepStrictEqual(
            partner.owed,
            addUp(
              partner.entries.map((one) => one.money),
              "INR",
            ),
          );
        assert.deepStrictEqual(
          partners.map((one) => [one.name, one.owed, one.entries.map((entry) => entry.key)]),
          [
            ["Meera", [inr(3_200), { minor: 3_000, currency: "USD" }], ["EXP-1", "EXP-2", "EXP-3"]],
            ["Dev Malhotra", [inr(500)], ["EXP-6"]],
          ],
        );
        const outOf = Effect.gen(function* () {
          const view = yield* outlook(orgId, NOW);
          return {
            out: view.windows[0]!.expectedOut,
            spent: Object.fromEntries(
              view.runway.map((one) => [
                one.currency,
                one.months.map((month) => [month.month, Number(month.spent)]),
              ]),
            ),
          };
        });
        // Owed: going out now, in no month's spending; the suggestion and the dropped one nowhere.
        assert.deepStrictEqual(yield* outOf, {
          out: [inr(3_700), { minor: 3_000, currency: "USD" }],
          spent: {},
        });
        // Another partner holding a refund nets against nobody: it comes back, on its own row.
        const comingIn = Effect.map(outlook(orgId, NOW), (view) => view.windows[0]!.expectedIn);
        const before = yield* comingIn;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES ('zoya', ${orgId}, 'zoya', 'Zoya', ${at})`;
        yield* scopesNamed(orgId);
        const { row: held } = yield* spend("zoya refund", "2026-09-07", inr(-3_000), {
          fundedBy: "person:zoya",
        });
        const view = yield* outlook(orgId, NOW);
        assert.deepStrictEqual(
          [
            view.windows[0]!.expectedOut,
            addUp([...before, inr(3_000)], "INR"),
            outlookAnswer(view).owedToPartnersCountedAsGoingOut,
            outlookAnswer(view).refundsPartnersHoldCountedAsComingIn,
          ],
          [
            [inr(3_700), { minor: 3_000, currency: "USD" }],
            view.windows[0]!.expectedIn,
            [
              { partner: "Meera", owed: "₹3,200.00 + $30.00", expenses: 3 },
              { partner: "Dev Malhotra", owed: "₹500.00", expenses: 1 },
            ],
            [{ partner: "Zoya", returns: "₹3,000.00" }],
          ],
        );
        yield* records.update(orgId, system, held.key, { state: "dropped" });

        // Paid back on 2026-10-20: out of what is owed, into October's spending, once.
        for (const key of ["EXP-1", "EXP-2", "EXP-3", "EXP-6"])
          yield* records.update(orgId, system, key, {
            fields: { reimbursement: "repaid", repaidOn: "2026-10-20" },
          });
        assert.deepStrictEqual(yield* partnersOwed(orgId, "INR"), []);
        assert.deepStrictEqual(yield* outOf, {
          out: [],
          spent: {
            INR: [
              ["2026-08", 0],
              ["2026-09", 0],
              ["2026-10", 370_000],
            ],
            USD: [
              ["2026-08", 0],
              ["2026-09", 0],
              ["2026-10", 3_000],
            ],
          },
        });
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "count a partner's expense in the month and the week's out on the day it was repaid",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES ('meera', ${orgId}, 'meera', 'Meera', ${at})`;
        yield* scopesNamed(orgId);
        yield* defined(3, { template: "expenses" });
        const records = yield* AvalonRecords.AvalonRecords;
        const spend = (key: string, day: string, rupees: number, fields = {}) =>
          records.create(orgId, system, {
            owner,
            originKey: key,
            list: "expenses",
            title: `Invented ${key}`,
            state: "done",
            amount: inr(rupees),
            dateAt: on(day),
            fields,
          });
        const partner = "person:meera";
        const company = yield* spend("company", "2026-11-09", 1_000);
        const owedOne = yield* spend("owed", "2026-11-10", 2_000, { fundedBy: partner });
        yield* spend("repaid in the week", "2026-10-01", 4_000, {
          fundedBy: partner,
          reimbursement: "repaid",
          repaidOn: "2026-11-11",
        });
        // Repaid with no day: counted on the day it was bought, as runway does.
        yield* spend("repaid, no day", "2026-11-07", 8_000, {
          fundedBy: partner,
          reimbursement: "repaid",
        });
        yield* spend("given", "2026-11-08", 16_000, {
          fundedBy: partner,
          reimbursement: "not reimbursable",
        });

        // Paid back tomorrow is not yet paid back; one an older import stored that way waits too.
        const ahead = yield* spend("repaid ahead", "2026-11-05", 32_000, { fundedBy: partner });
        const today = dayIn(yield* Clock.currentTimeMillis, "Asia/Kolkata");
        const tomorrow = dayIn((yield* Clock.currentTimeMillis) + 86_400_000, "Asia/Kolkata");
        assert.strictEqual(
          (yield* Effect.flip(
            records.update(orgId, system, ahead.row.key, {
              fields: { reimbursement: "repaid", repaidOn: tomorrow },
            }),
          )).message,
          `Repaid on can't be after today, ${today}.`,
        );
        yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json,
            '$.reimbursement', 'repaid', '$.repaidOn', '2026-11-13')
          WHERE record_id = ${ahead.row.recordId}`;
        yield* scopesNamed(orgId);

        const { series } = yield* OwnerMoney.money(people, { orgId });
        const spentIn = (month: string) => series.find((one) => one.month === month)?.spent;
        assert.deepStrictEqual(spentIn("2026-11"), [inr(45_000)]);
        assert.deepStrictEqual(spentIn("2026-10"), []);
        const figures = yield* weeklyFigures({ orgId, now: NOW });
        assert.include(figures, "Out this week: ₹13,000.00");

        // A funder set when it is added or later reads owed, as Money counts it; cleared, nothing.
        const fieldsOf = (key: string) =>
          records.get(orgId, key).pipe(Effect.map((row) => JSON.parse(row!.fieldsJson)));
        assert.include(yield* fieldsOf(owedOne.row.key), { reimbursement: "owed" });
        yield* records.update(orgId, system, company.row.key, { fields: { fundedBy: partner } });
        assert.include(yield* fieldsOf(company.row.key), {
          fundedBy: partner,
          reimbursement: "owed",
        });
        yield* records.update(orgId, system, company.row.key, { fields: { fundedBy: null } });
        assert.notProperty(yield* fieldsOf(company.row.key), "reimbursement");
      }).pipe(Effect.provide(layer)),
  );

  it.effect("keep Funded by only beside the fields that say it was paid back", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
        VALUES ('meera', ${orgId}, 'meera', 'Meera', ${at})`;
      yield* scopesNamed(orgId);
      yield* defined(1, { template: "expenses" });
      const records = yield* AvalonRecords.AvalonRecords;
      const { row: domain } = yield* records.create(orgId, system, {
        owner,
        originKey: "domain",
        list: "expenses",
        title: "Invented domain",
        state: "done",
        amount: inr(3_000),
        dateAt: on("2026-11-10"),
        fields: { fundedBy: "person:meera" },
      });
      const change = (input: { retireFields?: string[]; restoreFields?: string[] }) =>
        Effect.gen(function* () {
          const def = (yield* listDef(orgId, "expenses"))!;
          return yield* OwnerMoney.updateList(people, {
            orgId,
            list: "expenses",
            rev: def.rev,
            ...input,
          });
        });
      const refused = (input: Parameters<typeof change>[0]) =>
        Effect.map(Effect.flip(change(input)), (error) => error.message);

      for (const field of ["reimbursement", "repaidOn"])
        assert.match(yield* refused({ retireFields: [field] }), /Stop using Funded by first/);
      // Without Funded by, what is already owed still needs them.
      yield* change({ retireFields: ["fundedBy"] });
      assert.match(yield* refused({ retireFields: ["repaidOn"] }), /Mark those paid back/);
      yield* records.update(orgId, system, domain.key, {
        fields: { reimbursement: "repaid", repaidOn: "2026-11-11" },
      });
      yield* change({ retireFields: ["reimbursement", "repaidOn"] });
      assert.match(yield* refused({ restoreFields: ["fundedBy"] }), /keep all three/);
      const back = yield* change({ restoreFields: ["fundedBy", "reimbursement", "repaidOn"] });
      assert.isFalse(back.fields.some((field) => field.retired));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("record one payment two people both saw once, and two real part payments both", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      const asked = yield* turn(3, "Invoice");
      yield* LeadWork.create(scope, {
        sourceEventId: asked,
        records: [
          { list: "invoices", title: "Invented retainer", amount: "1,000", date: "2026-11-01" },
        ],
      });
      yield* issueAll("INV-1");
      const pay = (clientRequestId: string, rupees: number, owed?: number, tds?: number) =>
        OwnerMoney.recordPayment(people, {
          orgId,
          key: "INV-1",
          amount: inr(rupees),
          paidOn: "2026-11-05",
          clientRequestId,
          ...(tds === undefined ? {} : { tds: inr(tds) }),
          ...(owed === undefined ? {} : { owed: inr(owed) }),
        });
      const left = Effect.map(
        (yield* AvalonRecords.AvalonRecords).get(orgId, "INV-1"),
        (row) => row!.amountMinor! - row!.paid,
      );
      yield* pay("phone", 400, 1_000);
      const twice = yield* Effect.flip(pay("laptop", 400, 1_000));
      assert.include(twice, { reason: "conflict" });
      assert.match(twice.message, /Someone just recorded a payment/);
      assert.strictEqual(yield* left, 600_00);
      // The phone never heard back and sends the same tap again: it is the payment already there.
      yield* pay("phone", 400, 1_000);
      assert.strictEqual(yield* left, 600_00);
      // Another real part payment, from the balance as it is now, with its tax; its retry too.
      yield* pay("laptop", 300, 600, 100);
      yield* pay("laptop", 300, 600, 100);
      assert.strictEqual(yield* left, 200_00);
      // An older app says nothing of what it showed.
      yield* pay("old phone", 50);
      assert.strictEqual(yield* left, 150_00);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "let an agent say who funded an expense only as the owner asked in person, before reading anything outside, and never over a person's word",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES ('meera', ${orgId}, 'meera', 'Meera', ${at})`;
        yield* scopesNamed(orgId);
        yield* defined(1, { template: "expenses" });
        const records = yield* AvalonRecords.AvalonRecords;
        const agentIn = (wakeupId: string): AvalonRecords.Writer => ({
          actor: { _tag: "agent", agentId: lead },
          via: "lead",
          wakeupId,
        });
        const spend = (writer: AvalonRecords.Writer, key: string, fields = {}) =>
          records.create(orgId, writer, {
            owner,
            originKey: key,
            list: "expenses",
            title: `Invented ${key}`,
            state: "done",
            amount: inr(4_200),
            dateAt: on("2026-11-10"),
            fields,
          });
        const meera = { fundedBy: "person:meera" };
        const refusal = (
          writer: AvalonRecords.Writer,
          key: string,
          fields: Record<string, string>,
        ) =>
          Effect.map(
            Effect.flip(records.update(orgId, writer, key, { fields })),
            (error) => error.message,
          );
        const fieldsOf = (key: string) =>
          Effect.map(records.get(orgId, key), (row) => JSON.parse(row!.fieldsJson));

        // The owner's own message: the agent records it kept, funder and all, and may correct it.
        yield* turn(3, "I paid 4,200 for the domain from my own card");
        const asked = agentIn("wake-3");
        const { row: domain } = yield* spend(asked, "domain", { fundedBy: `person:${ownerId}` });
        assert.strictEqual(domain.confirmed, 1);
        yield* records.update(orgId, asked, domain.key, { fields: meera });
        assert.include(yield* fieldsOf(domain.key), { ...meera, reimbursement: "owed" });
        // What a person said stands, even in an owner's turn.
        const { row: byHand } = yield* spend(system, "by hand");
        yield* records.update(
          orgId,
          { actor: { _tag: "person", personId: ownerId }, via: "owner" },
          byHand.key,
          { fields: meera },
        );
        assert.strictEqual(
          yield* refusal(asked, byHand.key, { reimbursement: "repaid" }),
          AvalonRecords.FUNDING_A_PERSON_SET,
        );
        // Paid back is never an agent's mark, even asked in person: it's the owner's tap.
        const repaid = { reimbursement: "repaid", repaidOn: "2026-11-10" };
        assert.strictEqual(
          yield* refusal(asked, domain.key, repaid),
          AvalonRecords.REPAID_IS_THE_OWNERS,
        );
        assert.strictEqual(
          (yield* Effect.flip(spend(asked, "lunch", { ...meera, ...repaid }))).message,
          AvalonRecords.REPAID_IS_THE_OWNERS,
        );
        assert.strictEqual(
          AvalonRecords.REPAID_IS_THE_OWNERS,
          "Nothing was changed: an agent doesn't mark an expense repaid. The owner marks it on the mark-repaid card when Avalon Flow has matched the bank debit, or on the expense in Money.",
        );

        // After the turn reads a statement: nothing changes, and a new one waits to be kept.
        yield* markOutside({ orgId, wakeupId: "wake-3" }, "statement:invented");
        assert.strictEqual(
          yield* refusal(asked, domain.key, { reimbursement: "repaid" }),
          AvalonRecords.FUNDING_IS_THE_OWNERS,
        );
        const { row: cab } = yield* spend(asked, "cab", meera);
        assert.strictEqual(cab.confirmed, 0);
        // A turn no owner-level person started in person, such as a routine: the same.
        const routine = agentIn("wake-routine");
        const { row: plain } = yield* spend(routine, "plain");
        assert.strictEqual(
          yield* refusal(routine, plain.key, meera),
          AvalonRecords.FUNDING_IS_THE_OWNERS,
        );
        assert.deepStrictEqual(
          [yield* fieldsOf(domain.key), yield* fieldsOf(plain.key)].map((one) => one.reimbursement),
          ["owed", undefined],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "name an imported address however the import wrote it, and say when nothing is left to name",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('meera', ${orgId}, 'meera', 'Meera', ${at}, 'member'),
            ('co-owner', ${orgId}, 'co', 'Co', ${at}, 'co_owner')`;
        yield* scopesNamed(orgId);
        yield* defined(3, { template: "expenses" });
        const records = yield* AvalonRecords.AvalonRecords;
        const spend = (key: string, fields = {}) =>
          records.create(orgId, system, {
            owner,
            originKey: key,
            list: "expenses",
            title: `Invented ${key}`,
            state: "done",
            amount: inr(1_000),
            dateAt: on("2026-10-05"),
            fields,
          });
        // A CSV's tab, CR and NBSP and a non-ASCII capital, which SQLite's trim and lower keep.
        const { row: imported } = yield* spend("imported");
        const raw = "\tPARTNÉR@Invented.example\u00a0\r";
        yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.paidPersonallyBy',
            ${raw}) WHERE record_id = ${imported.recordId}`;
        yield* scopesNamed(orgId);
        assert.deepStrictEqual(
          (yield* OwnerMoneyAnswers.outlook(people, { orgId })).partnersUnsaid?.map(
            (one) => one.address,
          ),
          ["partnér@invented.example"],
        );
        const as = (personId: string) => [
          { _tag: "person" as const, orgId, personId: AvalonPersonId.make(personId) },
        ];
        // As the picker sends it: the address as Money grouped it.
        const match = {
          orgId,
          address: "partnér@invented.example",
          personId: AvalonPersonId.make("meera"),
          seen: yield* seenOf("partnér@invented.example", true),
        };
        const refused = (who: typeof people, input: typeof match) =>
          Effect.map(Effect.flip(OwnerMoneyAnswers.matchPartner(who, input)), (e) => e.message);
        assert.match(yield* refused(as("meera"), match), /owner|co-owner/i);
        assert.match(
          yield* refused(people, { ...match, address: "other@invented.example" }),
          /No expense owed to a partner carries that address/,
        );
        assert.match(yield* refused(people, match), /still owes them for these/);
        // A second expense from that address lands while the picker is open: nothing changes.
        const { row: late } = yield* spend("late");
        yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.paidPersonallyBy',
            'partnér@invented.example') WHERE record_id = ${late.recordId}`;
        yield* scopesNamed(orgId);
        const owedNow = { ...match, settled: "owed" as const };
        assert.strictEqual(
          (yield* Effect.flip(OwnerMoneyAnswers.matchPartner(people, owedNow))).message,
          MATCH_MOVED,
        );
        const untouched = JSON.parse((yield* records.get(orgId, imported.key))!.fieldsJson);
        assert.notProperty(untouched, "fundedBy");
        // Meera leaves before the owner answers: checked in the same transaction as the write.
        const fresh = { ...owedNow, seen: yield* seenOf("partnér@invented.example", true) };
        yield* sql`UPDATE avalon_people SET removed_at = ${at} WHERE person_id = 'meera'`;
        yield* scopesNamed(orgId);
        assert.strictEqual(
          (yield* Effect.flip(OwnerMoneyAnswers.matchPartner(people, fresh))).message,
          "That person isn't on the team.",
        );
        yield* sql`UPDATE avalon_people SET removed_at = NULL WHERE person_id = 'meera'`;
        yield* scopesNamed(orgId);
        {
          using _beforeSave = demoteBeforeSave(sql, orgId, AvalonPersonId.make("co-owner"));
          const raced = yield* Effect.result(OwnerMoneyAnswers.matchPartner(as("co-owner"), fresh));
          assert.strictEqual(raced._tag, "Failure");
          if (raced._tag === "Failure") assert.strictEqual(raced.failure, OwnerWork.ownerOnly);
        }
        yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE org_id = ${orgId} AND person_id = 'co-owner'`;
        yield* scopesNamed(orgId);
        // Owner level: a co-owner may say who it was, and that it is still owed.
        assert.deepStrictEqual(yield* OwnerMoneyAnswers.matchPartner(as("co-owner"), fresh), {
          matched: [imported.key, late.key],
        });
        assert.match(yield* refused(people, match), /already say who funded them/);

        // Marked owed by hand with no partner and no address: a person can still be named for it.
        const { row: nameless } = yield* spend("nameless", { reimbursement: "owed" });
        const unnamed = (yield* OwnerMoneyAnswers.outlook(people, { orgId })).owedToPartners?.find(
          (one) => one.personId === null,
        );
        assert.deepInclude(unnamed, { address: null, expenses: 1 });
        assert.deepStrictEqual(
          yield* OwnerMoneyAnswers.matchPartner(people, {
            orgId,
            personId: AvalonPersonId.make("meera"),
            seen: yield* seenOf(null, false),
          }),
          { matched: [nameless.key] },
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("runway counts the money that reached and left the bank, in its currency", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      yield* defined(3, { template: "expenses" });
      const records = yield* AvalonRecords.AvalonRecords;
      for (const month of ["2026-08", "2026-09", "2026-10"]) {
        const { row: invoice } = yield* records.create(orgId, system, {
          list: "invoices",
          title: `Invented export ${month}`,
          owner,
          amount: usd(2_000),
          dateAt: on(`${month}-01`),
          originKey: `inv-${month}`,
        });
        yield* records.pay(orgId, system, invoice.key, {
          amount: usd(2_000),
          received: inr(166_000),
          rate: "83",
          paidOn: `${month}-01`,
          originKey: `pay-${month}`,
        });
        yield* records.create(orgId, system, {
          list: "expenses",
          title: "Invented payroll",
          owner,
          state: "done",
          amount: inr(100_000),
          dateAt: on(`${month}-10`),
          originKey: `payroll-${month}`,
        });
      }
      yield* statement("st", {
        account: "1234",
        currency: "INR",
        to: "2026-11-08",
        closing: 500_000_00,
      });
      const now = yield* Clock.currentTimeMillis;
      const runway = Effect.map(outlook(orgId, now), (view) =>
        outlookAnswer(view).runway.map((one) => [
          one.currency,
          one.lastThreeMonths.map((month) => month.net),
          one.averageMonthlyNet,
          one.runwayMonths,
        ]),
      );
      assert.deepStrictEqual(yield* runway, [
        ["INR", ["₹66,000.00", "₹66,000.00", "₹66,000.00"], "₹66,000.00", null],
      ]);

      // A dollar subscription the card statement charged in rupees left as rupees.
      yield* ensureBankList(orgId, now);
      const made = Effect.fnUntraced(function* (list: string, amount: ReturnType<typeof usd>) {
        return (yield* records.create(orgId, system, {
          list,
          title: "Invented hosting",
          owner,
          ...(list === "expenses" ? { state: "done" as const } : {}),
          amount,
          dateAt: on("2026-10-20"),
          originKey: `hosting-${list}`,
        })).row;
      });
      const hosting = yield* made("expenses", usd(1_000));
      const charge = yield* made("bank_transactions", inr(84_000));
      yield* statement("st_card", {
        kind: "card",
        account: "4321",
        currency: "INR",
        to: "2026-10-31",
        closing: 84_000_00,
        readRows: [
          {
            index: 0,
            date: "2026-10-20",
            amountMinor: 84_000_00,
            direction: "debit",
            description: "INVENTED HOSTING USD 1,000.00",
            reference: null,
            balanceMinor: null,
            foreign: { currency: "USD", amountMinor: 1_000_00 },
          },
        ],
      });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_bank_statement_entries (org_id, statement_id, seq, row_index,
          bank_record_id, action, target_record_id)
        VALUES (${orgId}, 'st_card', 1, 0, ${charge.recordId}, 'expense_linked', ${hosting.recordId})`;
      yield* records.link(orgId, system, hosting.recordId, {
        kind: "record",
        target: charge.recordId,
        relation: "evidence",
      });
      assert.deepStrictEqual(yield* runway, [
        ["INR", ["₹66,000.00", "₹66,000.00", "-₹18,000.00"], "₹38,000.00", null],
      ]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("the weekly report totals every unpaid invoice and counts a payment in one week", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* defined(1, { template: "invoices" });
      yield* defined(3, { template: "expenses" });
      const records = yield* AvalonRecords.AvalonRecords;
      for (let n = 1; n <= 25; n += 1)
        yield* records.create(orgId, system, {
          list: "invoices",
          title: `Invented work ${n}`,
          owner,
          amount: inr(1_000),
          state: "waiting",
          dueAt: dueOn("2026-11-30"),
          dueAllDay: true,
          originKey: `work-${n}`,
        });
      yield* records.pay(orgId, system, "INV-1", {
        amount: inr(400),
        paidOn: "2026-11-12",
        originKey: "part",
      });
      // Billed in dollars, and it reached the bank in rupees: the week counts what arrived.
      const abroad = yield* records.create(orgId, system, {
        list: "invoices",
        title: "Invented work abroad",
        owner,
        amount: usd(1_000),
        state: "waiting",
        originKey: "abroad",
      });
      yield* records.pay(orgId, system, abroad.row.key, {
        amount: usd(1_000),
        received: inr(83_000),
        rate: "83.000000",
        paidOn: "2026-11-12",
        originKey: "wire",
      });
      yield* records.create(orgId, system, {
        list: "expenses",
        title: "Invented rent",
        owner,
        state: "done",
        amount: inr(300),
        dateAt: dueOn("2026-11-12"),
        dateAllDay: true,
        originKey: "rent",
      });
      const thisWeek = yield* weeklyFigures({ orgId, now: NOW });
      const nextWeek = yield* weeklyFigures({ orgId, now: NOW + 7 * 86_400_000 });
      assert.include(thisWeek, "Still to come in: ₹24,600.00");
      assert.strictEqual(thisWeek.match(/^- INV-\d+: /gm)?.length, 20);
      assert.match(thisWeek, /^- and 5 more$/m);
      assert.include(thisWeek, "2026-11-05 to 2026-11-11");
      // Both were on the report's own day, which isn't over when it is written.
      for (const line of ["In this week: ₹83,400.00", "Out this week: ₹300.00"]) {
        assert.notInclude(thisWeek, line);
        assert.include(nextWeek, line);
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "expect issued invoices in and what we owe out, never overdue or void invoices, with runway",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defined(1, { template: "invoices" });
        yield* defined(3, { template: "expenses" });
        yield* defined(7, { template: "quotes" });
        const records = yield* AvalonRecords.AvalonRecords;
        const create = (
          key: string,
          input: Omit<AvalonRecords.CreateInput, "originKey" | "owner">,
        ) => records.create(orgId, system, { owner, originKey: key, ...input });
        // A quote we sent is neither owed by us nor counted as coming in.
        yield* create("quote", {
          list: "quotes",
          title: "Invented quoted work",
          amount: inr(70_000),
          state: "waiting",
          dueAt: dueOn("2026-11-20"),
          dueAllDay: true,
        });
        // Quotes add up what is out and what was won; a draft is not counted in either.
        yield* create("draft", { list: "quotes", title: "Invented draft", amount: inr(9_000) });
        const quoted = yield* records.totals(orgId, { list: "quotes" });
        assert.deepStrictEqual([quoted.sent, quoted.accepted], [[inr(70_000)], []]);
        const invoices = [
          ["Invented retainer", inr(118_000), "2026-11-30", "waiting"],
          ["Invented build", inr(50_000), "2026-12-25", "waiting"],
          ["Invented overdue", inr(30_000), "2026-10-31", "waiting"],
          ["Invented void", inr(99_000), "2026-11-20", "dropped"],
          ["Invented export", { minor: 1_000_00, currency: "USD" }, "2026-12-01", "waiting"],
        ] as const;
        for (const [title, amount, due, state] of invoices)
          yield* create(title, {
            list: "invoices",
            title,
            amount,
            state,
            dueAt: dueOn(due),
            dueAllDay: true,
          });
        yield* records.pay(orgId, system, "INV-1", {
          amount: inr(2_000),
          paidOn: "2026-11-05",
          originKey: "tds",
          withheld: true,
        });
        // Three complete months: August, September and October.
        const { row: paidLater } = yield* create("august", {
          list: "invoices",
          title: "Invented August work",
          amount: inr(50_000),
          dateAt: on("2026-08-01"),
        });
        yield* records.pay(orgId, system, paidLater.key, {
          amount: inr(50_000),
          paidOn: "2026-09-05",
          originKey: "september",
        });
        for (const day of ["2026-08-10", "2026-09-10", "2026-10-10"])
          yield* create(day, {
            list: "expenses",
            title: "Invented payroll",
            state: "done",
            category: "contractors",
            amount: inr(100_000),
            dateAt: on(day),
          });
        yield* create("rent", {
          list: "expenses",
          title: "Invented rent",
          state: "open",
          category: "rent",
          amount: inr(40_000),
          dueAt: dueOn("2026-11-15"),
          dueAllDay: true,
          repeat: { every: "month" },
        });
        yield* create("laptop", {
          list: "expenses",
          title: "Invented laptop",
          state: "open",
          category: "hardware",
          amount: inr(60_000),
          dueAt: dueOn("2026-11-01"),
          dueAllDay: true,
        });
        yield* statement("st", {
          account: "1234",
          currency: "INR",
          to: "2026-11-08",
          closing: 500_000_00,
        });

        // Older than August, but none of it is cash history: TDS, a void invoice's payment, and
        // dollars, which say nothing of rupees.
        const { row: voided } = yield* create("void-july", {
          list: "invoices",
          title: "Invented voided July work",
          amount: inr(10_000),
        });
        const { row: settled } = yield* create("tds-july", {
          list: "invoices",
          title: "Invented July work",
          amount: inr(1_000),
        });
        for (const [key, originKey, withheld] of [
          [settled.key, "tds-july", true],
          [voided.key, "void-july", false],
        ] as const)
          yield* records.pay(orgId, system, key, {
            amount: inr(1_000),
            paidOn: "2026-07-15",
            originKey,
            withheld,
          });
        // Voided before that was refused for a paid invoice.
        yield* (yield* SqlClient.SqlClient)`UPDATE avalon_records SET state = 'dropped'
          WHERE org_id = ${orgId} AND key = ${voided.key}`;
        yield* create("usd-july", {
          list: "expenses",
          title: "Invented export fee",
          state: "done",
          amount: { minor: 10_00, currency: "USD" },
          dateAt: on("2026-07-01"),
        });
        // History from 10 August is no three complete months, so no runway yet.
        const partial = outlookAnswer(yield* outlook(orgId, yield* Clock.currentTimeMillis));
        assert.deepStrictEqual(
          partial.runway.map((one) => [one.currency, one.runwayMonths]),
          [["INR", null]],
        );
        assert.include(
          partial.runway[0] && "why" in partial.runway[0] ? partial.runway[0].why : "",
          "start 2026-08-10: not three complete months",
        );
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_records SET date_at = ${on("2026-08-01")}
          WHERE origin_key = '2026-08-10'`;

        const asked = yield* turn(
          5,
          "What's coming in and going out, and how long does cash last?",
        );
        const result = yield* LeadMoney.moneyQuery(scope, { view: "outlook" });
        assert.strictEqual(result.sensitive, true);
        assert.isDefined(asked);
        const view = result.answer as ReturnType<typeof outlookAnswer>;
        assert.deepStrictEqual(view.windows, [
          {
            days: 30,
            through: "2026-12-12",
            expectedIn: "₹1,16,000.00 + $1,000.00",
            expectedOut: "₹1,00,000.00",
            net: "₹16,000.00 + $1,000.00",
          },
          {
            days: 60,
            through: "2027-01-11",
            expectedIn: "₹1,66,000.00 + $1,000.00",
            expectedOut: "₹1,40,000.00",
            net: "₹26,000.00 + $1,000.00",
          },
          {
            days: 90,
            through: "2027-02-10",
            expectedIn: "₹1,66,000.00 + $1,000.00",
            expectedOut: "₹1,80,000.00",
            net: "-₹14,000.00 + $1,000.00",
          },
        ]);
        assert.deepStrictEqual(
          view.overdueNotCounted.map((one) => [one.key, one.balance]),
          [["INV-3", "₹30,000.00"]],
        );
        assert.notInclude(JSON.stringify(view), "INV-4");
        assert.deepStrictEqual(
          view.goingOut.map((one) => [one.title, one.on, one.amount, one.repeats ?? false]),
          [
            ["Invented rent", "2026-11-15", "₹40,000.00", false],
            ["Invented rent", "2026-12-15", "₹40,000.00", true],
            ["Invented rent", "2027-01-15", "₹40,000.00", true],
          ],
        );
        assert.deepStrictEqual(
          view.pastDueCountedAsGoingOut?.map((one) => one.title),
          ["Invented laptop"],
        );
        assert.deepStrictEqual(view.runway, [
          {
            currency: "INR",
            lastThreeMonths: [
              { month: "2026-08", in: "₹0.00", out: "₹1,00,000.00", net: "-₹1,00,000.00" },
              { month: "2026-09", in: "₹50,000.00", out: "₹1,00,000.00", net: "-₹50,000.00" },
              { month: "2026-10", in: "₹0.00", out: "₹1,00,000.00", net: "-₹1,00,000.00" },
            ],
            averageMonthlyNet: "-₹83,333.33",
            cash: "₹5,00,000.00",
            cashAsOf: "2026-11-08",
            runwayMonths: "6.0",
          },
        ]);
        const now = yield* Clock.currentTimeMillis;
        const enabled = yield* outlook(orgId, now);
        const shell = yield* AvalonShell.AvalonShell;
        const disabled = yield* shell.set(orgId, ownerId, (yield* shell.get(orgId)).rev, [
          { id: "invoices", on: false },
        ]);
        const hidden = yield* outlook(orgId, now);
        assert.deepStrictEqual(hidden.overdueIn, []);
        assert.deepStrictEqual(hidden.incoming, []);
        assert.isTrue(hidden.windows.every((window) => window.expectedIn.length === 0));
        assert.deepStrictEqual(hidden.runway, enabled.runway);
        assert.deepStrictEqual(hidden.dueOut, enabled.dueOut);
        assert.deepStrictEqual(hidden.overdueOut, enabled.overdueOut);
        yield* shell.set(orgId, ownerId, disabled.rev, [{ id: "invoices", on: true }]);
        assert.deepStrictEqual(yield* outlook(orgId, now), enabled);
        // One chosen window instead of three.
        const week = (yield* LeadMoney.moneyQuery(scope, { view: "outlook", days: 7 }))
          .answer as ReturnType<typeof outlookAnswer>;
        assert.deepStrictEqual(
          week.windows.map((one) => [one.days, one.expectedIn, one.expectedOut]),
          [[7, "none", "₹1,00,000.00"]],
        );
        // A daily charge set up two years ago still counts every day ahead: the past is skipped.
        yield* create("coffee", {
          list: "expenses",
          title: "Invented coffee",
          state: "open",
          amount: inr(10),
          dueAt: dueOn("2024-11-01"),
          dueAllDay: true,
          repeat: { every: "days", days: 1 },
        });
        yield* create("credit", {
          list: "expenses",
          title: "Invented recurring credit",
          state: "open",
          amount: inr(-500),
          dueAt: dueOn("2026-11-13"),
          dueAllDay: true,
          repeat: { every: "days", days: 1 },
        });
        const daily = (yield* LeadMoney.moneyQuery(scope, { view: "outlook", days: 7 }))
          .answer as ReturnType<typeof outlookAnswer>;
        assert.isFalse(daily.goingOut.some((one) => one.title === "Invented recurring credit"));
        assert.deepStrictEqual(
          [
            daily.goingOut.filter((one) => one.title === "Invented coffee").map((one) => one.on),
            daily.incomplete,
          ],
          [
            [
              "2026-11-12",
              "2026-11-13",
              "2026-11-14",
              "2026-11-15",
              "2026-11-16",
              "2026-11-17",
              "2026-11-18",
              "2026-11-19",
            ],
            undefined,
          ],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "hold the owner's monthly budgets against paid expenses in the owner's month, only for the owner",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* defined(1, { template: "expenses" });
        yield* presetList(orgId, "invoices", yield* Clock.currentTimeMillis);
        const records = yield* AvalonRecords.AvalonRecords;
        const { row: launch } = yield* records.create(orgId, system, {
          list: "projects",
          title: "Invented launch",
          owner,
          originKey: "launch",
        });
        const spend = (
          key: string,
          category: string,
          rupees: number,
          at: number,
          projectId?: string,
        ) =>
          records.create(orgId, system, {
            list: "expenses",
            title: `Invented ${key}`,
            owner,
            state: "done",
            category,
            amount: inr(rupees),
            dateAt: at,
            ...(projectId === undefined ? {} : { projectId }),
            originKey: key,
          });
        // 20:00 UTC on 31 October is already 1 November in India; 19:00 UTC on 30 November is December.
        yield* spend("flight", "travel", 12_000, Date.parse("2026-10-31T20:00:00.000Z"));
        yield* spend("train", "travel", 3_000, Date.parse("2026-11-30T19:00:00.000Z"));
        yield* spend("hosting", "software", 5_000, on("2026-11-10"));
        yield* spend("dinner", "meals", 20_000, on("2026-11-11"), launch.recordId);

        const asked = yield* turn(
          3,
          "Budget 10k a month for travel, 5k for software, 1 lakh for the launch",
        );
        const made = yield* LeadWork.create(scope, {
          sourceEventId: asked,
          records: [
            {
              list: "expenses",
              title: "Invented refund",
              category: "travel",
              amount: "-500",
              date: "2026-11-05",
            },
          ],
        });
        assert.strictEqual((yield* records.get(orgId, made.records[0]!.key))?.amountMinor, -50_000);
        const { row: invoice } = yield* records.create(orgId, system, {
          list: "invoices",
          title: "Invented invoice",
          owner,
          amount: inr(100),
          originKey: "invoice",
        });
        assert.include(
          yield* LeadWork.update(scope, {
            sourceEventId: asked,
            key: invoice.key,
            amount: "-500",
          }).pipe(Effect.flip),
          { reason: "invalid_state" },
        );
        assert.include(
          yield* records
            .pay(orgId, system, invoice.key, {
              amount: inr(-500),
              paidOn: "2026-11-05",
              originKey: "negative-payment",
            })
            .pipe(Effect.flip),
          { message: "A payment is more than nothing." },
        );
        assert.include(
          yield* LeadMoney.budget(scope, {
            sourceEventId: asked,
            category: "travel",
            limit: "-500",
          }).pipe(Effect.flip),
          { reason: "invalid_state" },
        );
        for (const input of [
          { category: "Travel", limit: "10k" },
          { category: "software", limit: "5,000" },
          { project: launch.key, limit: "1 lakh" },
        ])
          yield* LeadMoney.budget(scope, { sourceEventId: asked, ...input });
        const refused = yield* LeadMoney.budget(scope, {
          sourceEventId: asked,
          category: "Invented snacks",
          limit: "1k",
        }).pipe(Effect.flip);
        assert.include(refused.message, "Expenses have no category Invented snacks");

        const now = yield* Clock.currentTimeMillis;
        const answer = budgetsAnswer(yield* budgetsView(orgId, now));
        assert.deepStrictEqual(answer.budgets, [
          {
            for: "software",
            limit: "₹5,000.00",
            spent: "₹5,000.00",
            left: "₹0.00",
            expenses: 1,
            status: "near",
          },
          {
            for: "travel",
            limit: "₹10,000.00",
            spent: "₹11,500.00",
            over: "₹1,500.00",
            expenses: 2,
            status: "over",
          },
          {
            for: `Invented launch (${launch.key})`,
            limit: "₹1,00,000.00",
            spent: "₹20,000.00",
            left: "₹80,000.00",
            expenses: 1,
            status: "ok",
          },
        ]);
        const flags = yield* budgetFlags(orgId, now);
        assert.strictEqual(flags?.basis, answer.basis);
        assert.deepStrictEqual(
          flags?.budgets.map((one) => [one.for, one.status]),
          [
            ["software", "near"],
            ["travel", "over"],
          ],
        );
        const spent = (yield* OwnerMoney.money(people, { orgId })).spent.thisMonth;
        assert.deepStrictEqual(spent.total, [{ minor: 3_650_000, currency: "INR" }]);
        const december = yield* LeadMoney.moneyQuery(scope, { view: "budgets", month: "2026-12" });
        assert.strictEqual(
          (december.answer as ReturnType<typeof budgetsAnswer>).budgets[1]?.spent,
          "₹3,000.00",
        );
        // A retry of the same message repeats its outcome; another value under it is refused.
        const retried = yield* LeadMoney.budget(scope, {
          sourceEventId: asked,
          category: "travel",
          limit: "10k",
        });
        assert.deepStrictEqual([retried.status, retried.now], ["set", "₹10,000.00"]);
        assert.include(
          yield* LeadMoney.budget(scope, {
            sourceEventId: asked,
            category: "travel",
            limit: "20k",
          }).pipe(Effect.flip),
          { reason: "not_allowed" },
        );
        // The way out: a budget the owner drops is gone, and says what it was.
        const drop = yield* turn(5, "Drop the travel budget");
        const removed = yield* LeadMoney.budget(scope, {
          sourceEventId: drop,
          category: "travel",
          limit: null,
        });
        assert.deepStrictEqual(
          [
            removed.status,
            removed.was,
            (removed.answer as ReturnType<typeof budgetsAnswer>).budgets.length,
          ],
          ["removed", "₹10,000.00", 2],
        );
        // A budget only in dollars is removed without naming its currency; with two, Avalon asks.
        const dollars = yield* turn(6, "Meals $50 and software $100 too");
        for (const [category, limit] of [
          ["meals", "$50"],
          ["software", "$100"],
        ] as const)
          yield* LeadMoney.budget(scope, { sourceEventId: dollars, category, limit });
        const meals = yield* turn(7, "Remove the meals and software budgets");
        const gone = yield* LeadMoney.budget(scope, {
          sourceEventId: meals,
          category: "meals",
          limit: null,
        });
        assert.deepStrictEqual([gone.status, gone.was], ["removed", "$50.00"]);
        assert.include(
          (yield* LeadMoney.budget(scope, {
            sourceEventId: meals,
            category: "software",
            limit: null,
          }).pipe(Effect.flip)).message,
          "INR and USD",
        );
        const none = yield* LeadMoney.budget(scope, {
          sourceEventId: meals,
          category: "travel",
          limit: null,
        });
        assert.deepStrictEqual([none.status, none.was], ["none", "none"]);
        assert.deepStrictEqual(
          (yield* budgetsView(orgId, now)).budgets.map((one) => [one.category, one.currency]),
          [
            ["software", "INR"],
            ["software", "USD"],
            [null, "INR"],
          ],
        );
        assert.deepStrictEqual((yield* budgetsView(otherOrg, now)).budgets, []);

        // The owner's app sets, changes and removes one; a retry of the same tap repeats it.
        const app = (limitMinor: number | null, clientRequestId: string) =>
          OwnerMoneyAnswers.setBudget(people, {
            orgId,
            category: "Meals",
            project: launch.key,
            currency: "INR",
            limitMinor,
            clientRequestId,
          });
        const launchMeals = (view: Effect.Success<ReturnType<typeof app>>) =>
          view.budgets.find((one) => one.category === "meals" && one.project !== null);
        assert.deepInclude(launchMeals(yield* app(1_000_000, "tap-1")), {
          limit: { minor: 1_000_000, currency: "INR" },
          spent: { minor: 2_000_000, currency: "INR" },
          status: "over",
        });
        assert.deepInclude(launchMeals(yield* app(1_000_000, "tap-1")), { status: "over" });
        assert.deepInclude(launchMeals(yield* app(5_000_000, "tap-2")), { status: "ok" });
        assert.isUndefined(launchMeals(yield* app(null, "tap-3")));
        assert.include(
          yield* OwnerMoneyAnswers.setBudget(people, {
            orgId,
            category: "Invented snacks",
            project: null,
            currency: "INR",
            limitMinor: 100,
            clientRequestId: "tap-4",
          }).pipe(Effect.flip),
          { reason: "invalid_state" },
        );
        // A teammate's app reads and sets none of Money's answers.
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
          VALUES ('teammate', ${orgId}, 'teammate', 'Teammate', ${at})`;
        yield* scopesNamed(orgId);
        const teammate = [
          { _tag: "person" as const, orgId, personId: AvalonPersonId.make("teammate") },
        ];
        for (const refused of [
          Effect.asVoid(OwnerMoneyAnswers.cash(teammate, { orgId })),
          Effect.asVoid(OwnerMoneyAnswers.outlook(teammate, { orgId })),
          Effect.asVoid(OwnerMoneyAnswers.budgets(teammate, { orgId })),
          Effect.asVoid(OwnerMoneyAnswers.entryLines(teammate, { orgId, key: launch.key })),
          Effect.asVoid(
            OwnerMoneyAnswers.invoiceFromQuote(teammate, {
              orgId,
              key: launch.key,
              clientRequestId: "tap-5",
            }),
          ),
          Effect.asVoid(
            OwnerMoneyAnswers.setBudget(teammate, {
              orgId,
              category: "travel",
              project: null,
              currency: "INR",
              limitMinor: 100,
              clientRequestId: "tap-6",
            }),
          ),
        ])
          assert.include(yield* Effect.flip(refused), { reason: "not_allowed" });

        // A routine, or a request another lead passed on, sets no budget: the owner didn't ask.
        for (const [n, tag, json] of [
          [8, "routine", { routine: "morning_brief" }],
          [
            9,
            "chat.message",
            {
              chatId: "lead-chat",
              messageId: "msg-9",
              origin: { agentId: "other", chatId: "lead-chat" },
            },
          ],
        ] as const) {
          const eventId = yield* turn(n, "Set travel to 1k");
          yield* sql`UPDATE avalon_events SET tag = ${tag},
              json = json_patch(json, ${JSON.stringify({ _tag: tag, ...json })})
            WHERE event_id = ${eventId}`;
          const refusal = yield* LeadMoney.budget(scope, {
            sourceEventId: eventId,
            category: "travel",
            limit: "1k",
          }).pipe(Effect.flip);
          assert.include(refusal, { reason: "not_allowed" });
          assert.include(refusal.message, "Propose it to the owner", tag);
        }

        // A turn someone besides the owner reads gets no money figure and sets no budget.
        const shared = yield* turn(4, "How much cash do we have?");
        yield* sql`UPDATE avalon_wakeups SET audience = 'shared' WHERE wakeup_id = 'wake-4'`;
        for (const view of ["cash", "outlook", "budgets"] as const)
          assert.include(
            yield* LeadMoney.moneyQuery(scope, { view }).pipe(Effect.flip),
            { reason: "not_allowed" },
            view,
          );
        assert.include(
          yield* LeadMoney.budget(scope, {
            sourceEventId: shared,
            category: "travel",
            limit: "1",
          }).pipe(Effect.flip),
          { reason: "not_allowed" },
        );
      }).pipe(Effect.provide(layer)),
  );
});

it.effect("an agent's invoice list carries no lateness worked out from a client's terms", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* TestClock.setTime(NOW);
    const sql = yield* SqlClient.SqlClient;
    yield* presetList(orgId, "invoices", NOW);
    yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
      VALUES (${orgId}, 'clients', 'Clients', 'C', 1, 0) ON CONFLICT DO NOTHING`;
    yield* scopesNamed(orgId);
    const issued = NOW - 20 * 86_400_000;
    yield* sql`INSERT INTO avalon_records (org_id,record_id,register_id,key,title,owner_kind,owner_id,
      created_by_kind,origin_key,created_at,updated_at,confirmed,fields_json)
      VALUES (${orgId},'review-client','clients','C-938','Invented client','person',${ownerId},
        'system','review-client',0,0,1,'{"terms":"Net 15"}')`;
    yield* scopesNamed(orgId);
    yield* sql`INSERT INTO avalon_records (org_id,record_id,register_id,key,title,owner_kind,owner_id,
      created_by_kind,origin_key,created_at,updated_at,confirmed,state,amount_minor,currency,party_id,date_at)
      VALUES (${orgId},'review-terms','invoices','INV-938','Invented issued invoice','person',${ownerId},
        'system','review-terms',${issued},${issued},1,'waiting',10000,'INR','review-client',${issued})`;
    yield* scopesNamed(orgId);
    yield* turn(99, "Read the invoice list");
    const answer = yield* LeadWork.query(scope, { list: "invoices" });
    const row = answer.records.find((one) => one.key === "INV-938")!;
    assert.deepStrictEqual([row.due, row.late], [undefined, undefined]);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  ["a kept draft", "open"],
  ["an issued invoice", "waiting"],
] as const)(
  "an agent's late filter agrees with the late on its rows: %s past its stored date",
  ([, state]) =>
    Effect.gen(function* () {
      yield* seed;
      yield* TestClock.setTime(NOW);
      const sql = yield* SqlClient.SqlClient;
      yield* presetList(orgId, "invoices", NOW);
      yield* sql`INSERT INTO avalon_records (org_id,record_id,register_id,key,title,owner_kind,owner_id,
      created_by_kind,origin_key,created_at,updated_at,confirmed,state,amount_minor,currency,due_at)
      VALUES (${orgId},'review-late','invoices','INV-997','Invented invoice','person',${ownerId},
        'system','review-late',0,0,1,${state},10000,'INR',1000)`;
      yield* scopesNamed(orgId);
      yield* turn(99, "Find anything late, and anything not late");
      const read = (late?: boolean) =>
        LeadWork.query(scope, {
          list: "invoices",
          keys: ["INV-997"],
          ...(late === undefined ? {} : { late }),
        }).pipe(Effect.map((answer) => answer.records.map((row) => [row.key, row.late])));
      assert.deepStrictEqual(
        [yield* read(), yield* read(true), yield* read(false)],
        [[["INV-997", true]], [["INV-997", true]], []],
      );
    }).pipe(Effect.provide(layer)),
);
