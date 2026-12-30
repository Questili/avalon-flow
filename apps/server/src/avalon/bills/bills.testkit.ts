// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
// oxlint-disable effecttsgo/node-builtin-import -- uploads are bytes laid in the test's attachments directory.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { createCanvas } from "@napi-rs/canvas";
import {
  AvalonBillBatchCard,
  type AvalonBillRead,
  AvalonBillsAddResult,
  AvalonBillsListResult,
} from "@t3tools/contracts/avalonBills";
import {
  type AvalonAttachment,
  AvalonAgentId,
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWidgetId,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import { AvalonEventId } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as ConfigProvider from "effect/ConfigProvider";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { recordTestUploadOwner, TEST_UPLOAD_OWNER } from "../../assets/AttachmentUpload.testkit.ts";
import { attachmentRelativePath, createPendingAttachmentId } from "../../attachmentStore.ts";
import type { McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as AttachmentStore from "../chat/AvalonAttachmentStore.ts";
import * as AvalonChatHub from "../chat/AvalonChatHub.ts";
import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import * as AvalonRefreshHub from "../chat/AvalonRefreshHub.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import * as AvalonFloor from "../floor/AvalonFloor.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { wakeupRun } from "../lead/Audience.testkit.ts";
import { AvalonTurnContent } from "../lead/turn/content.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Bills from "./bills.ts";
import type { BillBox } from "./billCutterProtocol.ts";
import * as LeadBills from "./leadBills.ts";
import { newCompanyProfileJson } from "../work/companyProfile.ts";
import { ensureFeedTables } from "../spaceEngine/feeds/schema.ts";
import * as SpaceRecords from "../spaceEngine/service/SpaceRecords.ts";
import { starterSources } from "../spaceEngine/starters/starters.ts";

// Ambermill, an invented company: Rhea owns it, Meera is a co-owner, Zoya a member.
export const orgId = AvalonOrgId.make(STORED_ID.defaultOrg);
export const rhea = AvalonPersonId.make(STORED_ID.defaultOwner);
export const meera = AvalonPersonId.make("meera");
export const zoya = AvalonPersonId.make("zoya");
export const finance = AvalonAgentId.make("finance");
export const at = "2026-11-01T00:00:00.000Z";
export const NOW = Date.parse("2026-11-20T06:00:00.000Z");
export const as = (personId: AvalonPersonId) => [{ _tag: "person" as const, orgId, personId }];

const identity = Layer.mock(AvalonIdentity)({
  owner: { _tag: "person" as const, orgId, personId: rhea },
  isAgentThread: () => true,
  isLeadThread: () => true,
  resolveAgent: () =>
    Effect.succeed({
      _tag: "agent" as const,
      orgId,
      agentId: finance,
      ownerPersonId: rhea,
      threadId: ThreadId.make("finance-thread"),
    }),
});
const documents = Layer.succeed(
  DocumentText.DocumentText,
  DocumentText.DocumentText.of({ ensure: () => Effect.undefined }),
);
const makeServices = (storage?: "memory" | "file") =>
  Layer.mergeAll(
    SpaceRecords.layer,
    Layer.effectDiscard(ensureFeedTables()),
    identity,
    AvalonChatHub.layer,
    AvalonFloor.layer,
    AvalonTurnContent.layer,
  ).pipe(
    Layer.provideMerge(AttachmentStore.layer),
    Layer.provideMerge(documents),
    Layer.provideMerge(AvalonChatRepository.layer),
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(AvalonEventQueue.layer),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-bills-" })),
    Layer.provideMerge(AvalonRefreshHub.layer),
    Layer.provideMerge(AvalonPersistence.layer),
    Layer.provideMerge(
      makeMigratedSqliteLayer(storage === "file" ? { storage: "file" } : undefined),
    ),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(
      Layer.succeed(
        SecureRandom.SecureRandom,
        SecureRandom.make((size) => new Uint8Array(size).fill(7)),
      ),
    ),
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
    withFixtureClock(NOW),
  );

export const services = makeServices();
export const layer = Bills.previewLayer.pipe(Layer.provideMerge(services));
export const fileLayer = Bills.previewLayer.pipe(Layer.provideMerge(makeServices("file")));

/** A person's fresh upload, as `attachments.createUploadUrl` and its POST leave one. */
export const upload = (name: string, input: string | Uint8Array, mimeType = "image/png") =>
  Effect.gen(function* () {
    const { attachmentsDir } = yield* ServerConfig.ServerConfig;
    const sample = typeof input === "string" && mimeType === "image/png";
    const bytes = sample
      ? Buffer.concat([
          yield* Effect.promise(() => createCanvas(40, 30).encode("jpeg", 90)),
          Buffer.from(input),
        ])
      : typeof input === "string"
        ? new TextEncoder().encode(input)
        : input;
    const attachment = {
      type: mimeType.startsWith("image/") ? ("image" as const) : ("file" as const),
      id: "",
      name,
      mimeType: sample ? "image/jpeg" : mimeType,
      sizeBytes: bytes.byteLength,
    };
    const extension = attachmentRelativePath(attachment)!.slice(1);
    attachment.id = createPendingAttachmentId(extension === "png" ? undefined : extension)!;
    NodeFS.mkdirSync(attachmentsDir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(attachmentsDir, attachmentRelativePath(attachment)!), bytes);
    recordTestUploadOwner(attachmentsDir, attachment.id, TEST_UPLOAD_OWNER);
    return attachment;
  });

const seedCompany = Effect.fn("BillsTest.seed")(function* (currency: "INR" | "EUR") {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT OR IGNORE INTO avalon_orgs VALUES (${orgId}, 'Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  for (const [personId, name, access] of [
    [rhea, "Rhea", "owner"],
    [meera, "Meera", "co_owner"],
    [zoya, "Zoya Sheikh", "member"],
  ] as const)
    yield* sql`INSERT OR IGNORE INTO avalon_people (person_id, org_id, handle, display_name, created_at,
        access)
      VALUES (${personId}, ${orgId}, ${personId}, ${name}, ${at}, ${access})`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id,
      created_at, retired_at)
    VALUES (${finance}, ${orgId}, 'Finance', 'lead', ${rhea}, ${at}, NULL)`;
  for (const [chatId, personId] of [
    ["rhea-finance", rhea],
    ["meera-finance", meera],
  ] as const) {
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES (${chatId}, ${orgId}, 'direct', ${`${personId}:${finance}`}, 0, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
        person_id, role, joined_at)
      VALUES (${`${chatId}-person`}, ${orgId}, ${chatId}, 'person', ${personId},
        ${personId === rhea ? "owner" : "member"}, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id,
        role, joined_at)
      VALUES (${`${chatId}-agent`}, ${orgId}, ${chatId}, 'agent', ${finance}, 'member', ${at})`;
  }
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, domain, level_since, thread_id,
      models_json, worker_projects_json, owner_chat_id)
    VALUES (${finance}, ${orgId}, 'Finance', 'finance', 0, 'finance-thread', '{}', '[]',
      'rhea-finance')`;
  const spaceStore = yield* SpaceRecords.SpaceRecords;
  const published = yield* spaceStore.publish(orgId, {
    sources: starterSources(),
    over: (yield* spaceStore.company(orgId)).definition,
    checkId: "test-seed",
    by: rhea,
  });
  if (!published.ok) return yield* Effect.die(new Error(published.say));
  if (currency === "EUR")
    yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
        updated_by_kind, updated_by_id)
      VALUES (${orgId}, json_set(json_remove(${yield* newCompanyProfileJson}, '$.countryPending'),
        '$.homeCurrency', 'EUR', '$.country', 'DE'), 1, ${NOW}, 'person', ${rhea})`;
});
export const seed = seedCompany("INR");

export const ownerWho = Effect.gen(function* () {
  const store = yield* SpaceRecords.SpaceRecords;
  return yield* store.who(orgId, { id: rhea, owner: true });
});

export const spaceExpenses = (kind = "expenses") =>
  Effect.gen(function* () {
    const store = yield* SpaceRecords.SpaceRecords;
    const who = yield* ownerWho;
    return (yield* store.list(orgId, who, { kind, size: 200 }))?.rows ?? [];
  });

export const spaceFigure = (name: string) =>
  Effect.gen(function* () {
    const store = yield* SpaceRecords.SpaceRecords;
    const who = yield* ownerWho;
    return (yield* store.figure(orgId, who, { name }))?.value;
  });

export const seedBaseOnly = Effect.fn("BillsTest.seedBaseOnly")(function* (
  currency: "INR" | "EUR" = "INR",
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT OR IGNORE INTO avalon_orgs VALUES (${orgId}, 'Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  for (const [personId, name, access] of [
    [rhea, "Rhea", "owner"],
    [meera, "Meera", "co_owner"],
    [zoya, "Zoya Sheikh", "member"],
  ] as const)
    yield* sql`INSERT OR IGNORE INTO avalon_people (person_id, org_id, handle, display_name, created_at,
        access)
      VALUES (${personId}, ${orgId}, ${personId}, ${name}, ${at}, ${access})`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id,
      created_at, retired_at)
    VALUES (${finance}, ${orgId}, 'Finance', 'lead', ${rhea}, ${at}, NULL)`;
  for (const [chatId, personId] of [
    ["rhea-finance", rhea],
    ["meera-finance", meera],
    ["zoya-finance", zoya],
  ] as const) {
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES (${chatId}, ${orgId}, 'direct', ${`${personId}:${finance}`}, 0, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
        person_id, role, joined_at)
      VALUES (${`${chatId}-person`}, ${orgId}, ${chatId}, 'person', ${personId},
        ${personId === rhea ? "owner" : "member"}, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id,
        role, joined_at)
      VALUES (${`${chatId}-agent`}, ${orgId}, ${chatId}, 'agent', ${finance}, 'member', ${at})`;
  }
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, domain, level_since, thread_id,
      models_json, worker_projects_json, owner_chat_id)
    VALUES (${finance}, ${orgId}, 'Finance', 'finance', 0, 'finance-thread', '{}', '[]',
      'rhea-finance')`;
  if (currency === "EUR")
    yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
        updated_by_kind, updated_by_id)
      VALUES (${orgId}, json_set(json_remove(${yield* newCompanyProfileJson}, '$.countryPending'),
        '$.homeCurrency', 'EUR', '$.country', 'DE'), 1, ${NOW}, 'person', ${rhea})`;
});

const decodeCard = Schema.decodeUnknownSync(AvalonBillBatchCard);
export const decodeBillList = Schema.decodeEffect(AvalonBillsListResult);
export const decodeReaderInput = Schema.decodeEffect(LeadBills.ReadInput);
export const decodeCutterInput = Schema.decodeEffect(LeadBills.CutInput);
export const encodeAdded = Schema.encodeUnknownEffect(AvalonBillsAddResult);
export const card = (batchId: string) =>
  Effect.gen(function* () {
    const repo = yield* AvalonChatRepository.AvalonChatRepository;
    const widget = Option.getOrThrow(
      yield* repo.getWidget({ orgId, widgetId: AvalonWidgetId.make(`bills:${batchId}`) }),
    );
    return { ...decodeCard(widget.state), awaiting: widget.awaiting, closed: widget.closedAt };
  });

/** The Finance agent's next turn: Avalon hands it the queued bills, as the runner claims them. */
export const claimTurn = (
  n: number,
  agentId: AvalonAgentId = finance,
  { preparePhotos = true } = {},
) =>
  Effect.gen(function* () {
    const queue = yield* AvalonEventQueue.AvalonEventQueue;
    const sql = yield* SqlClient.SqlClient;
    yield* TestClock.adjust("3 minutes");
    const wakeupId = AvalonWakeupId.make(`wake-${n}`);
    const claimed = yield* Effect.scoped(queue.claim({ orgId, agentId, wakeupId, model: "test" }));
    const events = preparePhotos
      ? (yield* Effect.forEach(
          claimed,
          Effect.fnUntraced(function* (event) {
            if (event._tag !== "bills.read") return event;
            return yield* Bills.prepareClaimedPhotos(event, wakeupId);
          }),
        )).filter((event) => event !== undefined)
      : claimed;
    // As the runner records the thread and who reads the turn (`turnAudience`).
    yield* sql`UPDATE avalon_wakeups SET thread_id = 'finance-thread', audience = 'owner_only',
        run_id = ${`run-${wakeupId}`}
      WHERE wakeup_id = ${wakeupId}`;
    // And the run Avalon started for it, still going.
    yield* wakeupRun({
      threadId: "finance-thread",
      runId: `run-${wakeupId}`,
      ordinal: n,
      wakeupId,
      status: "running",
    });
    return { wakeupId, events };
  });
export const endTurn = (wakeupId: AvalonWakeupId, status: "completed" | "failed" = "completed") =>
  Effect.gen(function* () {
    const queue = yield* AvalonEventQueue.AvalonEventQueue;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE orchestration_v2_projection_runs SET status = ${status}
      WHERE run_id = ${`run-${wakeupId}`}`;
    yield* queue.finish({ orgId, wakeupId, status });
    yield* Bills.turnEnded(orgId, wakeupId);
  });
export const billRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    name: string;
    state: string;
    problem: string | null;
    readJson: string | null;
  }>`SELECT name, state, problem, read_json AS "readJson" FROM avalon_bill_reads
    WHERE org_id = ${orgId} ORDER BY added_at, position`;
});
/** Finance's `bill_read` answer, in its latest turn. */
export const read = (
  input: AvalonBillRead & { readonly bill: string; readable?: boolean; cannotRead?: string },
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [latest] = yield* sql<{ wakeupId: string }>`SELECT wakeup_id AS "wakeupId"
      FROM avalon_wakeups WHERE org_id = ${orgId} AND agent_id = ${finance}
      ORDER BY started_at DESC, wakeup_id DESC LIMIT 1`;
    const { bill, readable = true, cannotRead, ...printed } = input;
    return yield* Bills.answer(
      { orgId, agentId: finance, wakeupId: latest!.wakeupId },
      { bill, readable, read: { paymentStatus: "paid", ...printed }, cannotRead },
    );
  });

export const enteredBill = {
  paymentStatus: "paid" as const,
  vendor: "Harbor Cafe",
  date: "2026-11-20",
  amount: "12.00",
  currency: "EUR",
  tax: "1.25",
  category: "meals",
  number: "HC-12",
};

export const billPair = Effect.fn("BillsTest.billPair")(function* (cleanFirst = false) {
  yield* seedCompany("EUR");
  const added = yield* Bills.add(
    as(rhea),
    {
      orgId,
      attachments: [yield* upload("first.png", "harbor"), yield* upload("second.png", "ink")],
      clientRequestId: "add",
    },
    TEST_UPLOAD_OWNER,
  );
  const { wakeupId } = yield* claimTurn(1);
  yield* read({ bill: "B1", ...enteredBill, readable: cleanFirst });
  yield* read({ bill: "B2", readable: false, vendor: "Harbor Cafe" });
  yield* endTurn(wakeupId);
  const [first, second] = (yield* Bills.list(as(rhea), { orgId, batchId: added.batchId })).bills;
  return { batchId: added.batchId, first: first!, second: second! };
});

export const keepEntered = (sha256: string, entered: AvalonBillRead = enteredBill) =>
  Bills.keepEntered(as(meera), { orgId, sha256, clientRequestId: "fix", entered });

export const keepCounts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* spaceExpenses();
  const [counts] = yield* sql<{ receipts: number }>`
    SELECT (SELECT count(*) FROM avalon_bill_requests WHERE org_id = ${orgId}
        AND person_id = ${meera} AND request_id = 'fix') AS receipts`;
  return {
    expenses: rows.length,
    paid: rows.filter((row) => row.stage !== "void").length,
    receipts: counts!.receipts,
  };
});

export const beforeBillTransaction = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  entered: Deferred.Deferred<void>,
  resume: Deferred.Deferred<void>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const withTransaction: typeof sql.withTransaction = (inner) =>
      Deferred.succeed(entered, undefined).pipe(
        Effect.andThen(Deferred.await(resume)),
        Effect.andThen(sql.withTransaction(inner)),
      );
    const gated = new Proxy(sql, {
      get: (target, key, receiver) =>
        key === "withTransaction" ? withTransaction : Reflect.get(target, key, receiver),
    });
    return yield* effect.pipe(Effect.provideService(SqlClient.SqlClient, gated));
  });

export const threeBoxes: ReadonlyArray<BillBox> = [
  [25, 50, 280, 900],
  [350, 50, 300, 900],
  [695, 50, 280, 900],
];
export const stripes = () => {
  const sheet = createCanvas(300, 120);
  const context = sheet.getContext("2d");
  ["#e00000", "#00d000", "#0000d0"].forEach((color, i) => {
    context.fillStyle = color;
    context.fillRect(100 * i, 0, 100, 120);
  });
  return sheet;
};
export const addPage = (attachment: AvalonAttachment, clientRequestId = "page") =>
  Bills.add(as(rhea), { orgId, attachments: [attachment], clientRequestId }, TEST_UPLOAD_OWNER);
export const photoPage = Effect.gen(function* () {
  const bytes = yield* Effect.promise(() => stripes().encode("png"));
  return yield* upload("page.png", bytes);
});
export const firstCut = Effect.gen(function* () {
  const added = yield* addPage(yield* photoPage);
  const { wakeupId } = yield* claimTurn(1);
  const cut = yield* Bills.cut(
    { orgId, agentId: finance, wakeupId },
    { bill: "B1", boxes: threeBoxes },
  );
  return { added, wakeupId, cut };
});

export const mailedIn = (
  currency: string | undefined,
  tax: string | undefined,
  readable = true,
  paymentStatus: AvalonBillRead["paymentStatus"] = "unpaid",
) =>
  Effect.gen(function* () {
    const store = yield* AttachmentStore.AvalonAttachmentStore;
    const sql = yield* SqlClient.SqlClient;
    const bytes = new TextEncoder().encode("Invoice from Inkspot Cloud");
    const id = yield* store.storeFile(bytes, "txt");
    const added = yield* sql.withTransaction(
      Bills.addMailBills({
        orgId,
        adder: rhea,
        mail: { from: "billing@inkspot.example", at: Date.parse("2026-11-04T12:00:00Z") },
        files: [
          {
            attachment: {
              id,
              type: "file",
              name: "invoice.txt",
              mimeType: "text/plain",
              sizeBytes: bytes.length,
            },
            sha256: "2".repeat(64),
          },
        ],
      }),
    );
    if (added._tag !== "added") return yield* Effect.die("No reader for the mailed invoice");
    const { wakeupId } = yield* claimTurn(1);
    yield* read({
      bill: "B1",
      readable,
      paymentStatus,
      vendor: "Inkspot Cloud",
      date: "2026-11-03",
      amount: "1180",
      ...(tax === undefined ? {} : { tax }),
      ...(currency === undefined ? {} : { currency }),
    });
    yield* endTurn(wakeupId);
    return added.batchId;
  });
export const mailedInvoice = mailedIn("INR", "180");

export const expenseOf = (batchId: string) =>
  Bills.list(as(rhea), { orgId, batchId }).pipe(Effect.map((view) => view.bills[0]!.expense!));

export const readerScope: McpInvocationScope = {
  environmentId: EnvironmentId.make("fixture"),
  requestNamespace: "fixture",
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: undefined,
};

export const billAsk = (
  text: string,
  personId = rhea,
  { number = 3, files = [] }: { number?: number; files?: ReadonlyArray<AvalonAttachment> } = {},
) =>
  Effect.gen(function* () {
    const repo = yield* AvalonChatRepository.AvalonChatRepository;
    const queue = yield* AvalonEventQueue.AvalonEventQueue;
    const chatId = AvalonChatId.make(personId === meera ? "meera-finance" : "rhea-finance");
    if (personId === zoya) {
      // Keep the same private turn fixture, with a stored member as the speaker.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_chat_members SET person_id = ${zoya} WHERE member_id = 'rhea-finance-person'`;
    }
    const messageId = AvalonMessageId.make(number === 3 ? "bill-ask" : `bill-ask-${number}`);
    const store = yield* AttachmentStore.AvalonAttachmentStore;
    const { attachments } = yield* store.claim(files, TEST_UPLOAD_OWNER);
    const memberId = AvalonMemberId.make(`${chatId}-person`);
    yield* repo.insertMessage({
      orgId,
      chatId,
      messageId,
      audience: "chat",
      kind: "text",
      body: text,
      ...(attachments.length === 0 ? {} : { attachments }),
      author: { _tag: "human", personId, memberId },
      intent: null,
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      clientMessageId: null,
      createdAt: at,
      editedAt: null,
    });
    const sourceEventId = AvalonEventId.make(`${messageId}-event`);
    yield* queue.enqueue({
      _tag: "chat.message",
      orgId,
      agentId: finance,
      eventId: sourceEventId,
      receivedAt: DateTime.makeUnsafe(NOW + 1),
      dedupeKey: null,
      provenance: { _tag: "human", personId, memberId },
      chatId,
      messageId,
    });
    const turn = yield* claimTurn(number);
    return { ...turn, sourceEventId };
  });
