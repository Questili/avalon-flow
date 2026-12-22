import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthSessionId,
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordKey,
  STORED_ID,
} from "@t3tools/contracts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Migrator from "effect/sql/Migrator";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import { runMigrations } from "../../persistence/Migrations.ts";
import * as DocumentText from "../../provider/DocumentText.ts";
import * as AttachmentStore from "../chat/AvalonAttachmentStore.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { authorityLayer, authorityLayerWithDatabase } from "../chat/WakeupAuthority.testkit.ts";
import * as Avalon from "../layer.ts";
import { avalonSecretsTest } from "../lead/layer.testkit.ts";
import { avalonMigrationLoader, runAvalonMigrations } from "../persistence/AvalonMigrations.ts";
import { migrateSoloTaskCommentsToChats } from "../persistence/migrations/K275_SoloTaskCommentsToChats.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as TasksKeyChat from "../tasksKey/chat.ts";
import * as TasksKeyTasks from "../tasksKey/tasks.ts";
import * as OwnerWork from "./ownerWork.ts";
import { discuss } from "./taskDiscuss.ts";

const NOW = Date.parse("2026-11-18T12:00:00.000Z");
const ISO = "2026-11-18T12:00:00.000Z";
const chief = AvalonAgentId.make("chief");
const zoyaId = AvalonPersonId.make("zoya");
const arjunId = AvalonPersonId.make("arjun");

const migrateAvalonThrough = (version: number) =>
  Migrator.make({})({
    table: "avalon_sql_migrations",
    loader: Effect.map(avalonMigrationLoader, (rows) => rows.filter(([id]) => id <= version)),
  });

const makeAvalonLayerOver = (sql: SqlClient.SqlClient) =>
  Layer.merge(
    Avalon.layer.pipe(
      Layer.provide(avalonSecretsTest),
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
    ),
    AttachmentStore.layer.pipe(
      Layer.provide(Layer.mock(DocumentText.DocumentText)({})),
      Layer.provide(
        ServerConfig.layerTest(process.cwd(), {
          prefix: "neon-sn-solo-upgrade-",
        }),
      ),
      Layer.provide(NodeServices.layer),
    ),
  ).pipe(
    Layer.provideMerge(environment),
    Layer.provideMerge(
      authorityLayerWithDatabase(
        AvalonPersistence.layer.pipe(Layer.provideMerge(Layer.succeed(SqlClient.SqlClient, sql))),
      ),
    ),
  );

it.effect(
  "pre-K270 one-person task with two notes and a file stays readable after upgrade via Discuss, web/phone card, attachment access, and tasks key",
  () =>
    Effect.andThen(
      TestClock.setTime(NOW),
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`PRAGMA foreign_keys = ON`;

        // 1. Build a database strictly BEFORE K270 (up to K269).
        yield* runMigrations();
        yield* migrateAvalonThrough(269);

        const orgId = AvalonOrgId.make(STORED_ID.defaultOrg);
        const rheaId = AvalonPersonId.make(STORED_ID.defaultOwner);
        const createdAt = NOW - 5 * 86_400_000;
        const note1At = NOW - 3 * 86_400_000;
        const note2At = NOW - 2 * 86_400_000;
        const fileId = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000001`;
        const fileAttachment = {
          type: "file" as const,
          id: fileId,
          name: "invented-brief.pdf",
          mimeType: "application/pdf",
          sizeBytes: 420,
        };

        yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
          VALUES (${orgId}, 'Ambermill', ${ISO})`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_clients)
          VALUES (${rheaId}, ${orgId}, 'owner', 'Rhea', ${ISO}, 'owner', 1),
                 (${arjunId}, ${orgId}, 'arjun', 'Arjun', ${ISO}, 'member', 0)`;
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES ('phone-rhea', ${orgId}, ${rheaId}, ${ISO}),
                 ('phone-arjun', ${orgId}, ${arjunId}, ${ISO})`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${rheaId}, ${ISO})`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('rhea-chief-chat', ${orgId}, 'direct', ${`${rheaId}:${chief}`}, 0, ${ISO})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('rcm-rhea', ${orgId}, 'rhea-chief-chat', 'person', ${rheaId}, 'owner', ${ISO})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('rcm-chief', ${orgId}, 'rhea-chief-chat', 'agent', ${chief}, 'member', ${ISO})`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level, level_since, thread_id, models_json, worker_projects_json, owner_chat_id, domain, charter)
          VALUES (${chief}, ${orgId}, 'Chief of staff', 'L0', 0, 'chief-thread', '{}', '[]', 'rhea-chief-chat', 'chief-of-staff', 'Helps Rhea.')`;
        yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at)
          VALUES ('chief-thread', ${orgId}, ${chief}, ${ISO})`;
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
          VALUES (${orgId}, 'work', 'Work', 'W', 1, ${createdAt})`;

        // One-person task + agent holder (the live company's common shape): Rhea asked Chief of staff.
        const recordId = "rec-solo-1";
        const key = AvalonRecordKey.make("W-1");
        yield* sql`INSERT INTO avalon_records (
            org_id, record_id, register_id, key, title, owner_kind, owner_id,
            created_by_kind, created_by_id, asked_by_person_id, origin_key,
            fields_json, created_at, updated_at
          ) VALUES (
            ${orgId}, ${recordId}, 'work', ${key}, 'Invented: solo quarterly checklist',
            'agent', ${chief}, 'person', ${rheaId}, ${rheaId}, 'owner:solo-1',
            '{}', ${createdAt}, ${createdAt}
          )`;
        yield* sql`INSERT INTO avalon_record_comments (
            org_id, comment_id, record_id, seq, author_kind, author_id, body,
            files_json, request_hash, created_at, removed_at
          ) VALUES
            (${orgId}, 'cmt_solo_1', ${recordId}, 1, 'person', ${rheaId},
              'Invented: attached the Q4 brief.', ${JSON.stringify([fileAttachment])},
              'hash-1', ${note1At}, NULL),
            (${orgId}, 'cmt_solo_2', ${recordId}, 2, 'agent', ${chief},
              'Invented: reviewed the brief, two items left.', '[]',
              'hash-2', ${note2At}, NULL)`;
        yield* sql`INSERT INTO avalon_record_comment_files (org_id, attachment_id, comment_id)
          VALUES (${orgId}, ${fileId}, 'cmt_solo_1')`;

        // Also seed a 2-person task (Rhea + Arjun) in the same pre-K270 DB so K270 migrates it
        // and K275 migrates only the solo task without duplicating the K270 one.
        yield* sql`INSERT INTO avalon_records (
            org_id, record_id, register_id, key, title, owner_kind, owner_id,
            created_by_kind, created_by_id, asked_by_person_id, origin_key,
            fields_json, created_at, updated_at
          ) VALUES (
            ${orgId}, 'rec-duo-1', 'work', 'W-2', 'Invented: two-person checklist',
            'person', ${arjunId}, 'person', ${rheaId}, ${rheaId}, 'owner:duo-1',
            '{}', ${createdAt}, ${createdAt}
          )`;
        yield* sql`INSERT INTO avalon_record_comments (
            org_id, comment_id, record_id, seq, author_kind, author_id, body,
            files_json, request_hash, created_at, removed_at
          ) VALUES (
            ${orgId}, 'cmt_duo_1', 'rec-duo-1', 1, 'person', ${rheaId},
            'Invented: two-person K270 note.', '[]', 'hash-duo-1', ${note1At}, NULL
          )`;

        // 2. Upgrade the pre-K270 database to latest migrations.
        yield* runAvalonMigrations();

        // 3. Boot full Avalon services against the upgraded database.
        yield* Effect.gen(function* () {
          const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
          yield* Effect.gen(function* () {
            const chats = yield* AvalonChatService;
            const rhea: PersonIdentity = { _tag: "person", orgId, personId: rheaId };
            const arjun: PersonIdentity = { _tag: "person", orgId, personId: arjunId };

            // Issue coding-agent keys for Rhea (owner, sees task) and Arjun (member, cannot see task).
            const rheaKeyId = AuthSessionId.make("key-rhea-tasks");
            const arjunKeyId = AuthSessionId.make("key-arjun-tasks");
            yield* sql`INSERT INTO auth_sessions (session_id, subject, method, scopes, issued_at, expires_at)
              VALUES (${rheaKeyId}, ${STORED_ID.codingAgentTasks}, 'bearer-access-token', ${`["${STORED_ID.prefix}tasks"]`}, ${ISO}, '2026-12-18T12:00:00.000Z'),
                     (${arjunKeyId}, ${STORED_ID.codingAgentTasks}, 'bearer-access-token', ${`["${STORED_ID.prefix}tasks"]`}, ${ISO}, '2026-12-18T12:00:00.000Z')`;
            yield* sql`INSERT INTO avalon_tasks_keys (session_id, org_id, person_id, label, created_at, expires_at, made_by_session_id)
              VALUES (${rheaKeyId}, ${orgId}, ${rheaId}, 'Invented laptop', ${NOW}, ${Date.parse("2026-12-18T12:00:00.000Z")}, 'phone-rhea'),
                     (${arjunKeyId}, ${orgId}, ${arjunId}, 'Invented desktop', ${NOW}, ${Date.parse("2026-12-18T12:00:00.000Z")}, 'phone-arjun')`;
            const rheaKey = {
              orgId,
              personId: rheaId,
              sessionId: rheaKeyId,
              reach: "tasks" as const,
            };
            const arjunKey = {
              orgId,
              personId: arjunId,
              sessionId: arjunKeyId,
              reach: "tasks" as const,
            };

            // Both pre-K270 two-person task (migrated by K270) and solo task (migrated by K275)
            // coexist cleanly with zero duplicates.
            const duoKey = AvalonRecordKey.make("W-2");
            const duoSheet = yield* OwnerWork.get([rhea], { orgId, key: duoKey });
            assert.isNotNull(duoSheet.discussion?.chatId);
            const duoHistory = yield* chats.history(rhea, {
              chatId: duoSheet.discussion!.chatId!,
              beforeSeq: Number.MAX_SAFE_INTEGER,
              limit: 10,
            });
            assert.deepStrictEqual(
              duoHistory.messages.map((m) => m.body),
              ["Invented: two-person K270 note."],
            );

            // Web & phone task detail screen: discussion carries the task's chat with newest note and 0 unread.
            const sheet = yield* OwnerWork.get([rhea], { orgId, key });
            assert.isDefined(sheet.discussion);
            assert.isNotNull(sheet.discussion!.chatId);
            assert.strictEqual(sheet.discussion!.unread, 0);
            assert.strictEqual(
              sheet.discussion!.lastMessage?.body,
              "Invented: reviewed the brief, two items left.",
            );
            assert.deepStrictEqual(
              sheet.discussion!.members?.map((m) => m.principal),
              [{ _tag: "person", personId: rheaId }],
            );

            // Opening Discuss lands in that chat, without creating a duplicate.
            const opened = yield* discuss([rhea], { orgId, key });
            if (opened._tag !== "chat") return assert.fail(`expected chat, got ${opened._tag}`);
            assert.isFalse(opened.created);
            assert.strictEqual(opened.chat.chatId, sheet.discussion!.chatId);

            // Both notes are in order with original author, original timestamp, and attached file.
            const history = yield* chats.history(rhea, {
              chatId: opened.chat.chatId,
              beforeSeq: Number.MAX_SAFE_INTEGER,
              limit: 10,
            });
            assert.strictEqual(history.messages.length, 2);
            const [m1, m2] = history.messages;
            assert.strictEqual(m1!.body, "Invented: attached the Q4 brief.");
            assert.strictEqual(m1!.author._tag, "human");
            if (m1!.author._tag === "human") assert.strictEqual(m1!.author.personId, rheaId);
            assert.strictEqual(m1!.createdAt, DateTime.formatIso(DateTime.makeUnsafe(note1At)));
            assert.strictEqual(m1!.attachments?.[0]?.id, fileId);
            assert.strictEqual(m1!.attachments?.[0]?.name, "invented-brief.pdf");

            assert.strictEqual(m2!.body, "Invented: reviewed the brief, two items left.");
            assert.strictEqual(m2!.author._tag, "agent");
            if (m2!.author._tag === "agent") assert.strictEqual(m2!.author.agentId, chief);
            assert.strictEqual(m2!.createdAt, DateTime.formatIso(DateTime.makeUnsafe(note2At)));

            // File is readable by Rhea (web & phone) and refused to Arjun (no sight gained).
            assert.isTrue(yield* chats.attachmentReadable([rhea], fileId));
            assert.isFalse(yield* chats.attachmentReadable([arjun], fileId));

            // Tasks key reads both notes + file via read_chat(task) and get_task; Arjun's key cannot.
            const keyRead = yield* TasksKeyChat.chatHistory(rheaKey, { task: key });
            assert.deepStrictEqual(
              keyRead.messages.map((m) => m.text),
              ["Invented: reviewed the brief, two items left.", "Invented: attached the Q4 brief."],
            );
            assert.strictEqual(keyRead.messages[1]!.files?.[0]?.id, fileId);
            assert.strictEqual(keyRead.messages[1]!.files?.[0]?.name, "invented-brief.pdf");

            const keySheet = yield* TasksKeyTasks.getMine(rheaKey, key);
            assert.deepStrictEqual(
              keySheet.messages.map((m) => m.text),
              ["Invented: attached the Q4 brief.", "Invented: reviewed the brief, two items left."],
            );
            assert.strictEqual(keySheet.messages[0]!.files?.[0]?.name, "invented-brief.pdf");

            const arjunRead = yield* Effect.flip(TasksKeyChat.chatHistory(arjunKey, { task: key }));
            assert.strictEqual(arjunRead.reason, "not_found");

            // avalon_record_comments table is preserved, never dropped.
            const kept = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_record_comments
              WHERE org_id = ${orgId} AND record_id = ${recordId}`;
            assert.strictEqual(kept[0]?.n, 2);

            // Running K275 a second time is a no-op (no duplicate chats, members, messages, or files).
            const counts = Effect.gen(function* () {
              const [c] = yield* sql<{
                n: number;
              }>`SELECT COUNT(*) AS n FROM avalon_chats WHERE task_record_id = ${recordId}`;
              const [m] = yield* sql<{
                n: number;
              }>`SELECT COUNT(*) AS n FROM avalon_messages WHERE chat_id = ${opened.chat.chatId}`;
              const [a] = yield* sql<{
                n: number;
              }>`SELECT COUNT(*) AS n FROM avalon_message_attachments WHERE chat_id = ${opened.chat.chatId}`;
              return { chats: c!.n, messages: m!.n, attachments: a!.n };
            });
            const before = yield* counts;
            yield* migrateSoloTaskCommentsToChats();
            assert.deepStrictEqual(yield* counts, before);
          }).pipe(Effect.provideContext(services));
        }).pipe(Effect.provide(makeAvalonLayerOver(sql)));
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
    ),
);

it.effect(
  "K275 recovers zero-active-person tasks (agent-only & removed-author) and private teammate solo tasks without granting sight to outsiders",
  () =>
    Effect.andThen(
      TestClock.setTime(NOW),
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`PRAGMA foreign_keys = ON`;
        yield* runMigrations();
        yield* migrateAvalonThrough(269);

        const orgId = AvalonOrgId.make(STORED_ID.defaultOrg);
        const rheaId = AvalonPersonId.make(STORED_ID.defaultOwner);
        const leaverId = AvalonPersonId.make("former-teammate");
        const createdAt = NOW - 5 * 86_400_000;
        const t1 = NOW - 4 * 86_400_000;
        const t2 = NOW - 3 * 86_400_000;
        const agentFileId = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000002`;
        const zoyaFileId = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000003`;

        yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
          VALUES (${orgId}, 'Ambermill', ${ISO})`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, removed_at)
          VALUES (${rheaId}, ${orgId}, 'owner', 'Rhea', ${ISO}, 'owner', NULL),
                 (${zoyaId}, ${orgId}, 'zoya', 'Zoya', ${ISO}, 'member', NULL),
                 (${arjunId}, ${orgId}, 'arjun', 'Arjun', ${ISO}, 'member', NULL),
                 (${leaverId}, ${orgId}, 'former', 'Former', ${ISO}, 'member', ${ISO})`;
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES ('phone-rhea', ${orgId}, ${rheaId}, ${ISO}),
                 ('phone-zoya', ${orgId}, ${zoyaId}, ${ISO}),
                 ('phone-arjun', ${orgId}, ${arjunId}, ${ISO})`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${chief}, ${orgId}, 'Chief of staff', 'lead', ${rheaId}, ${ISO})`;
        yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at)
          VALUES ('chief-thread', ${orgId}, ${chief}, ${ISO})`;
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
          VALUES (${orgId}, 'work', 'Work', 'W', 1, ${createdAt})`;

        // 1. Agent-only task (0 people on task, agent wrote a note + file).
        const agentKey = AvalonRecordKey.make("W-10");
        yield* sql`INSERT INTO avalon_records (
            org_id, record_id, register_id, key, title, owner_kind, owner_id,
            created_by_kind, created_by_id, origin_key, fields_json, created_at, updated_at
          ) VALUES (
            ${orgId}, 'rec-agent-only', 'work', ${agentKey}, 'Invented: nightly audit',
            'agent', ${chief}, 'agent', ${chief}, 'lead:audit-1', '{}', ${createdAt}, ${createdAt}
          )`;
        yield* sql`INSERT INTO avalon_record_comments (
            org_id, comment_id, record_id, seq, author_kind, author_id, body,
            files_json, request_hash, created_at, removed_at
          ) VALUES (
            ${orgId}, 'cmt_agent_1', 'rec-agent-only', 1, 'agent', ${chief},
            'Invented: audit passed with 1 attachment.',
            ${JSON.stringify([{ type: "file", id: agentFileId, name: "audit.csv", mimeType: "text/csv", sizeBytes: 99 }])},
            'ha1', ${t1}, NULL
          )`;

        // 2. Removed-author task (leaver owned + commented, then left company; owner still sees it).
        const leaverKey = AvalonRecordKey.make("W-11");
        yield* sql`INSERT INTO avalon_records (
            org_id, record_id, register_id, key, title, owner_kind, owner_id,
            created_by_kind, created_by_id, origin_key, fields_json, created_at, updated_at
          ) VALUES (
            ${orgId}, 'rec-leaver-only', 'work', ${leaverKey}, 'Invented: handover notes',
            'person', ${leaverId}, 'person', ${leaverId}, 'owner:leaver-1', '{}', ${createdAt}, ${createdAt}
          )`;
        yield* sql`INSERT INTO avalon_record_comments (
            org_id, comment_id, record_id, seq, author_kind, author_id, body,
            files_json, request_hash, created_at, removed_at
          ) VALUES (
            ${orgId}, 'cmt_leaver_1', 'rec-leaver-only', 1, 'person', ${leaverId},
            'Invented: keys are in the locker.', '[]', 'hl1', ${t1}, NULL
          )`;

        // 3. Teammate's own solo task (Zoya holds + created + commented; Rhea is owner and not in candidatePeople).
        const zoyaKey = AvalonRecordKey.make("W-12");
        yield* sql`INSERT INTO avalon_records (
            org_id, record_id, register_id, key, title, owner_kind, owner_id,
            created_by_kind, created_by_id, asked_by_person_id, origin_key,
            fields_json, created_at, updated_at
          ) VALUES (
            ${orgId}, 'rec-zoya-solo', 'work', ${zoyaKey}, 'Invented: vendor quotes',
            'person', ${zoyaId}, 'person', ${zoyaId}, ${zoyaId}, 'owner:zoya-1',
            '{}', ${createdAt}, ${createdAt}
          )`;
        yield* sql`INSERT INTO avalon_record_comments (
            org_id, comment_id, record_id, seq, author_kind, author_id, body,
            files_json, request_hash, created_at, removed_at
          ) VALUES (
            ${orgId}, 'cmt_zoya_1', 'rec-zoya-solo', 1, 'person', ${zoyaId},
            'Invented: quote from Pine Co.',
            ${JSON.stringify([{ type: "file", id: zoyaFileId, name: "quote.pdf", mimeType: "application/pdf", sizeBytes: 120 }])},
            'hz1', ${t2}, NULL
          )`;

        yield* runAvalonMigrations();

        yield* Effect.gen(function* () {
          const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
          yield* Effect.gen(function* () {
            const chats = yield* AvalonChatService;
            const rhea: PersonIdentity = { _tag: "person", orgId, personId: rheaId };
            const zoya: PersonIdentity = { _tag: "person", orgId, personId: zoyaId };
            const arjun: PersonIdentity = { _tag: "person", orgId, personId: arjunId };

            const rheaKeyId = AuthSessionId.make("key-rhea-edge");
            const zoyaKeyId = AuthSessionId.make("key-zoya-edge");
            const arjunKeyId = AuthSessionId.make("key-arjun-edge");
            yield* sql`INSERT INTO auth_sessions (session_id, subject, method, scopes, issued_at, expires_at)
              VALUES (${rheaKeyId}, ${STORED_ID.codingAgentTasks}, 'bearer-access-token', ${`["${STORED_ID.prefix}tasks"]`}, ${ISO}, '2026-12-18T12:00:00.000Z'),
                     (${zoyaKeyId}, ${STORED_ID.codingAgentTasks}, 'bearer-access-token', ${`["${STORED_ID.prefix}tasks"]`}, ${ISO}, '2026-12-18T12:00:00.000Z'),
                     (${arjunKeyId}, ${STORED_ID.codingAgentTasks}, 'bearer-access-token', ${`["${STORED_ID.prefix}tasks"]`}, ${ISO}, '2026-12-18T12:00:00.000Z')`;
            yield* sql`INSERT INTO avalon_tasks_keys (session_id, org_id, person_id, label, created_at, expires_at, made_by_session_id)
              VALUES (${rheaKeyId}, ${orgId}, ${rheaId}, 'Invented Rhea', ${NOW}, ${Date.parse("2026-12-18T12:00:00.000Z")}, 'phone-rhea'),
                     (${zoyaKeyId}, ${orgId}, ${zoyaId}, 'Invented Zoya', ${NOW}, ${Date.parse("2026-12-18T12:00:00.000Z")}, 'phone-zoya'),
                     (${arjunKeyId}, ${orgId}, ${arjunId}, 'Invented Arjun', ${NOW}, ${Date.parse("2026-12-18T12:00:00.000Z")}, 'phone-arjun')`;
            const rheaKey = {
              orgId,
              personId: rheaId,
              sessionId: rheaKeyId,
              reach: "tasks" as const,
            };
            const zoyaTasksKey = {
              orgId,
              personId: zoyaId,
              sessionId: zoyaKeyId,
              reach: "tasks" as const,
            };
            const arjunTasksKey = {
              orgId,
              personId: arjunId,
              sessionId: arjunKeyId,
              reach: "tasks" as const,
            };

            // 1. Agent-only task: Rhea sees it in Discuss and via key, opens Discuss -> joins as owner and reads file; Arjun denied.
            const agentKeyRead = yield* TasksKeyChat.chatHistory(rheaKey, { task: agentKey });
            assert.deepStrictEqual(
              agentKeyRead.messages.map((m) => m.text),
              ["Invented: audit passed with 1 attachment."],
            );
            const agentOpened = yield* discuss([rhea], { orgId, key: agentKey });
            if (agentOpened._tag !== "chat")
              return assert.fail("expected chat for agent-only task");
            assert.isTrue(yield* chats.attachmentReadable([rhea], agentFileId));
            assert.isFalse(yield* chats.attachmentReadable([arjun], agentFileId));
            assert.strictEqual(
              (yield* Effect.flip(TasksKeyChat.chatHistory(arjunTasksKey, { task: agentKey })))
                .reason,
              "not_found",
            );

            // 2. Removed-author task: leaver stays left_at != null; Rhea joins via Discuss and reads it; Arjun denied.
            const leaverOpened = yield* discuss([rhea], { orgId, key: leaverKey });
            if (leaverOpened._tag !== "chat") return assert.fail("expected chat for leaver task");
            const leaverHist = yield* chats.history(rhea, {
              chatId: leaverOpened.chat.chatId,
              beforeSeq: Number.MAX_SAFE_INTEGER,
              limit: 10,
            });
            assert.deepStrictEqual(
              leaverHist.messages.map((m) => m.body),
              ["Invented: keys are in the locker."],
            );
            const [leaverMember] = yield* sql<{ leftAt: string | null }>`SELECT left_at AS "leftAt"
              FROM avalon_chat_members WHERE org_id = ${orgId} AND chat_id = ${leaverOpened.chat.chatId}
                AND person_id = ${leaverId}`;
            assert.isNotNull(leaverMember?.leftAt);
            assert.strictEqual(
              (yield* Effect.flip(TasksKeyChat.chatHistory(arjunTasksKey, { task: leaverKey })))
                .reason,
              "not_found",
            );

            // 3. Zoya's solo task: Zoya reads notes + file directly; Rhea reads via key even before joining, then joins via Discuss; Arjun gets nothing.
            assert.isTrue(yield* chats.attachmentReadable([zoya], zoyaFileId));
            assert.isFalse(yield* chats.attachmentReadable([arjun], zoyaFileId));
            const zoyaKeyRead = yield* TasksKeyChat.chatHistory(zoyaTasksKey, { task: zoyaKey });
            assert.deepStrictEqual(
              zoyaKeyRead.messages.map((m) => m.text),
              ["Invented: quote from Pine Co."],
            );
            const rheaBeforeJoin = yield* TasksKeyChat.chatHistory(rheaKey, { task: zoyaKey });
            assert.deepStrictEqual(
              rheaBeforeJoin.messages.map((m) => m.text),
              ["Invented: quote from Pine Co."],
            );
            const zoyaOpenedByRhea = yield* discuss([rhea], { orgId, key: zoyaKey });
            if (zoyaOpenedByRhea._tag !== "chat")
              return assert.fail("expected chat for zoya solo task");
            assert.isTrue(yield* chats.attachmentReadable([rhea], zoyaFileId));
            assert.strictEqual(
              (yield* Effect.flip(TasksKeyChat.chatHistory(arjunTasksKey, { task: zoyaKey })))
                .reason,
              "not_found",
            );
          }).pipe(Effect.provideContext(services));
        }).pipe(Effect.provide(makeAvalonLayerOver(sql)));
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
    ),
);

it.effect(
  "tasks key chatHistory on a task the person sees without being a chat member hides others' suggested messages, dismissed rows, and handoffs, and sendMessage hashes file bytes",
  () =>
    Effect.andThen(
      TestClock.setTime(NOW),
      Effect.gen(function* () {
        const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const identity = yield* AvalonIdentity;
          const chats = yield* AvalonChatService;
          const repo = yield* AvalonChatRepository;
          const owner = identity.owner;
          const { orgId } = owner;

          yield* sql`UPDATE avalon_people SET display_name = 'Rhea' WHERE person_id = ${owner.personId}`;
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_clients)
            VALUES (${zoyaId}, ${orgId}, 'zoya', 'Zoya', ${ISO}, 'member', 1),
                   (${arjunId}, ${orgId}, 'arjun', 'Arjun', ${ISO}, 'member', 1)`;
          yield* scopesNamed(orgId);
          yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
            VALUES ('phone-zoya', ${orgId}, ${zoyaId}, ${ISO}),
                   ('phone-arjun', ${orgId}, ${arjunId}, ${ISO})`;

          const rhea: PersonIdentity = { _tag: "person", orgId, personId: owner.personId };
          const zoya: PersonIdentity = { _tag: "person", orgId, personId: zoyaId };

          const arjunKeyId = AuthSessionId.make("key-arjun-shared");
          const zoyaKeyId = AuthSessionId.make("key-zoya-files");
          yield* sql`INSERT INTO auth_sessions (session_id, subject, method, scopes, issued_at, expires_at)
            VALUES (${arjunKeyId}, ${STORED_ID.codingAgentTasks}, 'bearer-access-token', ${`["${STORED_ID.prefix}tasks"]`}, ${ISO}, '2026-12-18T12:00:00.000Z'),
                   (${zoyaKeyId}, ${STORED_ID.codingAgentTasks}, 'bearer-access-token', ${`["${STORED_ID.prefix}tasks"]`}, ${ISO}, '2026-12-18T12:00:00.000Z')`;
          yield* sql`INSERT INTO avalon_tasks_keys (session_id, org_id, person_id, label, created_at, expires_at, made_by_session_id)
            VALUES (${arjunKeyId}, ${orgId}, ${arjunId}, 'Invented Arjun key', ${NOW}, ${Date.parse("2026-12-18T12:00:00.000Z")}, 'phone-arjun'),
                   (${zoyaKeyId}, ${orgId}, ${zoyaId}, 'Invented Zoya key', ${NOW}, ${Date.parse("2026-12-18T12:00:00.000Z")}, 'phone-zoya')`;
          const arjunKey = {
            orgId,
            personId: arjunId,
            sessionId: arjunKeyId,
            reach: "tasks" as const,
          };
          const zoyaKey = {
            orgId,
            personId: zoyaId,
            sessionId: zoyaKeyId,
            reach: "tasks" as const,
          };

          // Shared task between Rhea and Zoya: Arjun can see the task, but is NOT in its chat.
          const task = yield* OwnerWork.create([rhea], {
            orgId,
            title: "Invented: shared launch checklist",
            owner: { _tag: "person", personId: zoyaId },
            clientRequestId: "shared-task-1",
          });
          yield* OwnerWork.share([rhea], { orgId, keys: [task.key], shared: true });
          const opened = yield* discuss([rhea], { orgId, key: task.key });
          if (opened._tag !== "chat") return assert.fail("expected task chat");
          const chatId = opened.chat.chatId;

          // Post one visible message by Zoya.
          yield* chats.send(zoya, {
            chatId,
            body: "Invented: public status update.",
            clientMessageId: "pub-1",
          });

          // Insert a suggested message by Rhea, a dismissed message by Zoya, and an internal handoff.
          const members = yield* repo.listMembers({ orgId, chatId });
          const rheaMember = members.find(
            (m) => m.principal._tag === "person" && m.principal.personId === owner.personId,
          )!;
          const zoyaMember = members.find(
            (m) => m.principal._tag === "person" && m.principal.personId === zoyaId,
          )!;

          yield* sql`INSERT INTO avalon_messages (
              message_id, org_id, chat_id, seq, author_kind, author_person_id,
              author_member_id, author_role, kind, body, mentions_json, status, created_at
            ) VALUES
              ('msg-suggested-other', ${orgId}, ${chatId}, 2, 'human', ${owner.personId},
                ${rheaMember.memberId}, 'owner', 'text', 'Invented: secret suggested draft', '[]', 'suggested', ${ISO}),
              ('msg-dismissed-other', ${orgId}, ${chatId}, 3, 'human', ${zoyaId},
                ${zoyaMember.memberId}, 'member', 'text', 'Invented: secret dismissed draft', '[]', 'dismissed', ${ISO}),
              (${`${STORED_ID.handoff}internal-1`}, ${orgId}, ${chatId}, 4, 'system', NULL,
                NULL, 'member', 'text', 'Invented: internal agent handoff note', '[]', 'posted', ${ISO})`;
          yield* sql`UPDATE avalon_chats SET last_seq = 4 WHERE org_id = ${orgId} AND chat_id = ${chatId}`;

          // Arjun is NOT an active member of chatId, yet sees the task.
          const arjunRead = yield* TasksKeyChat.chatHistory(arjunKey, { task: task.key });
          assert.deepStrictEqual(
            arjunRead.messages.map((m) => m.text),
            ["Invented: public status update."],
          );

          // get_task and OwnerWork.get via Arjun also hide the internal handoff.
          const arjunSheet = yield* TasksKeyTasks.getMine(arjunKey, task.key);
          assert.deepStrictEqual(
            arjunSheet.messages.map((m) => m.text),
            ["Invented: public status update."],
          );
          const arjun: PersonIdentity = { _tag: "person", orgId, personId: arjunId };
          const arjunWorkSheet = yield* OwnerWork.get([arjun], { orgId, key: task.key });
          assert.strictEqual(
            arjunWorkSheet.discussion?.lastMessage?.body,
            "Invented: public status update.",
          );

          // Now add Arjun as an active member with joined_seq = 5 (showEarlier: false), then send seq 5.
          // Arjun's screen AND coding-agent key must both hide seq < 5 (only see seq 5).
          yield* sql`INSERT INTO avalon_chat_members (
              member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, joined_seq
            ) VALUES (
              'm-arjun-late', ${orgId}, ${chatId}, 'person', ${arjunId}, 'member', ${ISO}, 5
            )`;
          yield* chats.send(zoya, {
            chatId,
            body: "Invented: after Arjun joined.",
            clientMessageId: "after-join-1",
          });
          const arjunScreenAfterJoin = yield* chats.history(arjun, {
            chatId,
            beforeSeq: Number.MAX_SAFE_INTEGER,
            limit: 10,
          });
          assert.deepStrictEqual(
            arjunScreenAfterJoin.messages.map((m) => m.body),
            ["Invented: after Arjun joined."],
          );
          const arjunKeyAfterJoin = yield* TasksKeyChat.chatHistory(arjunKey, { task: task.key });
          assert.deepStrictEqual(
            arjunKeyAfterJoin.messages.map((m) => m.text),
            ["Invented: after Arjun joined."],
          );
          const arjunTaskAfterJoin = yield* TasksKeyTasks.getMine(arjunKey, task.key);
          assert.deepStrictEqual(
            arjunTaskAfterJoin.messages.map((m) => m.text),
            ["Invented: after Arjun joined."],
          );
          const arjunWorkAfterJoin = yield* OwnerWork.get([arjun], { orgId, key: task.key });
          assert.strictEqual(
            arjunWorkAfterJoin.discussion?.lastMessage?.body,
            "Invented: after Arjun joined.",
          );

          // Even if Arjun leaves the chat, his prior joined_seq floor still holds for key reads.
          yield* sql`UPDATE avalon_chat_members SET left_at = ${ISO}
            WHERE org_id = ${orgId} AND chat_id = ${chatId} AND member_id = 'm-arjun-late'`;
          const arjunKeyAfterLeave = yield* TasksKeyChat.chatHistory(arjunKey, { task: task.key });
          assert.deepStrictEqual(
            arjunKeyAfterLeave.messages.map((m) => m.text),
            ["Invented: after Arjun joined."],
          );

          // Nit: sendMessage with two files of identical name, mimeType, and length but different bytes
          // must send BOTH instead of silently deduplicating the second.
          const firstSend = yield* TasksKeyChat.sendMessage(zoyaKey, {
            task: task.key,
            requestId: "upload-diff",
            files: [
              {
                name: "diff.txt",
                mimeType: "text/plain",
                dataBase64: Buffer.from("AAAA").toString("base64"),
              },
            ],
          });
          const secondSend = yield* TasksKeyChat.sendMessage(zoyaKey, {
            task: task.key,
            requestId: "upload-diff",
            files: [
              {
                name: "diff.txt",
                mimeType: "text/plain",
                dataBase64: Buffer.from("BBBB").toString("base64"),
              },
            ],
          });
          assert.notStrictEqual(firstSend.message, secondSend.message);

          // Exact retry of the same requestId and content bytes stays idempotent.
          const retrySecond = yield* TasksKeyChat.sendMessage(zoyaKey, {
            task: task.key,
            requestId: "upload-diff",
            files: [
              {
                name: "diff.txt",
                mimeType: "text/plain",
                dataBase64: Buffer.from("BBBB").toString("base64"),
              },
            ],
          });
          assert.strictEqual(retrySecond.message, secondSend.message);

          // N1: archived task chat stays readable to the key (same history as web Discuss),
          // honoring joined_seq without reopening or mutating the chat.
          yield* sql`UPDATE avalon_chats SET archived_at = ${ISO} WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
          const archivedRead = yield* TasksKeyChat.chatHistory(arjunKey, { task: task.key });
          assert.isTrue(
            archivedRead.messages.some((m) => m.text === "Invented: after Arjun joined."),
          );
          assert.isFalse(
            archivedRead.messages.some((m) => m.text === "Invented: public status update."),
          );
          const [stillArchived] = yield* sql<{ archivedAt: string | null }>`SELECT
              archived_at AS "archivedAt"
            FROM avalon_chats WHERE org_id = ${orgId} AND chat_id = ${chatId}`;
          assert.strictEqual(stillArchived?.archivedAt, ISO);
        }).pipe(Effect.provideContext(services));
      }).pipe(
        Effect.provide(
          Layer.merge(
            Avalon.layer.pipe(
              Layer.provide(avalonSecretsTest),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true })),
              ),
            ),
            AttachmentStore.layer.pipe(
              Layer.provide(Layer.mock(DocumentText.DocumentText)({})),
              Layer.provide(
                ServerConfig.layerTest(process.cwd(), {
                  prefix: "neon-sn-key-read-",
                }),
              ),
              Layer.provide(NodeServices.layer),
            ),
          ).pipe(Layer.provideMerge(environment), Layer.provideMerge(authorityLayer)),
        ),
      ),
    ),
);

it.effect("H1: K275 does not resurrect notes or files an owner cleared from a K270 task chat", () =>
  Effect.andThen(
    TestClock.setTime(NOW),
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`PRAGMA foreign_keys = ON`;

      yield* runMigrations();
      yield* migrateAvalonThrough(269);

      const orgId = AvalonOrgId.make(STORED_ID.defaultOrg);
      const rheaId = AvalonPersonId.make(STORED_ID.defaultOwner);
      const createdAt = NOW - 5 * 86_400_000;
      const t1 = NOW - 3 * 86_400_000;
      const t2 = NOW - 2 * 86_400_000;
      const fileId = `${STORED_ID.attachmentDash}00000000-0000-4000-8000-000000000099`;

      yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
          VALUES (${orgId}, 'Ambermill', ${ISO})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES (${rheaId}, ${orgId}, 'owner', 'Rhea', ${ISO}, 'owner'),
                 (${arjunId}, ${orgId}, 'arjun', 'Arjun', ${ISO}, 'member')`;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
          VALUES (${orgId}, 'work', 'Work', 'W', 1, ${createdAt})`;
      yield* sql`INSERT INTO avalon_records (
            org_id, record_id, register_id, key, title, owner_kind, owner_id,
            created_by_kind, created_by_id, asked_by_person_id, origin_key,
            fields_json, created_at, updated_at
          ) VALUES (
            ${orgId}, 'rec-cleared-1', 'work', 'W-99', 'Invented: cleared task chat',
            'person', ${arjunId}, 'person', ${rheaId}, ${rheaId}, 'owner:cleared-1',
            '{}', ${createdAt}, ${createdAt}
          )`;
      yield* sql`INSERT INTO avalon_record_comments (
            org_id, comment_id, record_id, seq, author_kind, author_id, body,
            files_json, request_hash, created_at, removed_at
          ) VALUES
            (${orgId}, 'cmt_clr_1', 'rec-cleared-1', 1, 'person', ${rheaId},
              'Invented: cleared note 1',
              ${JSON.stringify([{ type: "file", id: fileId, name: "gone.pdf", mimeType: "application/pdf", sizeBytes: 50 }])},
              'hclr1', ${t1}, NULL),
            (${orgId}, 'cmt_clr_2', 'rec-cleared-1', 2, 'person', ${arjunId},
              'Invented: cleared note 2', '[]', 'hclr2', ${t2}, NULL)`;

      // Run through K273 (includes K270, before K275).
      yield* migrateAvalonThrough(273);

      const [chatRow] = yield* sql<{ chatId: string; lastSeq: number }>`SELECT
            chat_id AS "chatId", last_seq AS "lastSeq"
          FROM avalon_chats WHERE org_id = ${orgId} AND task_record_id = 'rec-cleared-1'`;
      assert.isDefined(chatRow);
      assert.strictEqual(chatRow!.lastSeq, 2);

      // Simulate owner clearing the task chat (AvalonChatRepository.clearChat).
      yield* sql`DELETE FROM avalon_message_attachments WHERE org_id = ${orgId} AND chat_id = ${chatRow!.chatId}`;
      yield* sql`DELETE FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${chatRow!.chatId}`;
      yield* sql`UPDATE avalon_chats SET cleared_seq = last_seq, last_message_at = NULL
          WHERE org_id = ${orgId} AND chat_id = ${chatRow!.chatId}`;

      // Now run K275.
      yield* migrateSoloTaskCommentsToChats();

      const [msgs] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = ${chatRow!.chatId}`;
      const [files] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_message_attachments
          WHERE org_id = ${orgId} AND chat_id = ${chatRow!.chatId}`;
      const [after] = yield* sql<{ lastSeq: number }>`SELECT last_seq AS "lastSeq"
          FROM avalon_chats WHERE org_id = ${orgId} AND chat_id = ${chatRow!.chatId}`;
      assert.strictEqual(msgs?.n, 0);
      assert.strictEqual(files?.n, 0);
      assert.strictEqual(after?.lastSeq, 2);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  ),
);

it.effect(
  "N2: an owner-level key not in a task chat reads it as on web: others' suggested lines by owner level, whatever its role",
  () =>
    Effect.andThen(
      TestClock.setTime(NOW),
      Effect.gen(function* () {
        const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const identity = yield* AvalonIdentity;
          const chats = yield* AvalonChatService;
          const repo = yield* AvalonChatRepository;
          const owner = identity.owner;
          const { orgId } = owner;
          const miraId = AvalonPersonId.make("mira-coowner");

          yield* sql`UPDATE avalon_people SET display_name = 'Rhea' WHERE person_id = ${owner.personId}`;
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_clients)
            VALUES (${miraId}, ${orgId}, 'mira', 'Mira', ${ISO}, 'co_owner', 1),
                   (${zoyaId}, ${orgId}, 'zoya', 'Zoya', ${ISO}, 'member', 1),
                   (${arjunId}, ${orgId}, 'arjun', 'Arjun', ${ISO}, 'member', 1)`;
          yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
            VALUES ('phone-mira', ${orgId}, ${miraId}, ${ISO}),
                   ('phone-zoya', ${orgId}, ${zoyaId}, ${ISO}),
                   ('phone-arjun', ${orgId}, ${arjunId}, ${ISO})`;

          const rhea: PersonIdentity = { _tag: "person", orgId, personId: owner.personId };
          const zoya: PersonIdentity = { _tag: "person", orgId, personId: zoyaId };
          const arjun: PersonIdentity = { _tag: "person", orgId, personId: arjunId };

          const rheaKeyId = AuthSessionId.make("key-rhea-n2");
          const miraKeyId = AuthSessionId.make("key-mira-n2");
          yield* sql`INSERT INTO auth_sessions (session_id, subject, method, scopes, issued_at, expires_at)
            VALUES (${rheaKeyId}, ${STORED_ID.codingAgentTasks}, 'bearer-access-token', ${`["${STORED_ID.prefix}tasks"]`}, ${ISO}, '2026-12-18T12:00:00.000Z'),
                   (${miraKeyId}, ${STORED_ID.codingAgentTasks}, 'bearer-access-token', ${`["${STORED_ID.prefix}tasks"]`}, ${ISO}, '2026-12-18T12:00:00.000Z')`;
          yield* sql`INSERT INTO avalon_tasks_keys (session_id, org_id, person_id, label, created_at, expires_at, made_by_session_id)
            VALUES (${rheaKeyId}, ${orgId}, ${owner.personId}, 'Rhea key', ${NOW}, ${Date.parse("2026-12-18T12:00:00.000Z")}, 'phone-mira'),
                   (${miraKeyId}, ${orgId}, ${miraId}, 'Mira key', ${NOW}, ${Date.parse("2026-12-18T12:00:00.000Z")}, 'phone-mira')`;
          const rheaKey = {
            orgId,
            personId: owner.personId,
            sessionId: rheaKeyId,
            reach: "tasks" as const,
          };
          const miraKey = {
            orgId,
            personId: miraId,
            sessionId: miraKeyId,
            reach: "tasks" as const,
          };

          // 1. Teammates Zoya and Arjun open a task chat (no owner member exists in chat yet).
          const task = yield* OwnerWork.create([zoya], {
            orgId,
            title: "Invented: teammate late task",
            owner: { _tag: "person", personId: arjunId },
            dueAt: DateTime.formatIso(DateTime.makeUnsafe(NOW - 2 * 86_400_000)),
            clientRequestId: "teammate-late-1",
          });
          const opened = yield* discuss([zoya], { orgId, key: task.key });
          if (opened._tag !== "chat") return assert.fail("expected task chat");
          const chatId = opened.chat.chatId;

          yield* chats.send(arjun, {
            chatId,
            body: "Invented: holder note before Mira joined.",
            clientMessageId: "holder-pre-1",
          });
          const members = yield* repo.listMembers({ orgId, chatId });
          const zoyaMember = members.find(
            (m) => m.principal._tag === "person" && m.principal.personId === zoyaId,
          )!;
          yield* sql`INSERT INTO avalon_messages (
              message_id, org_id, chat_id, seq, author_kind, author_person_id,
              author_member_id, author_role, kind, body, mentions_json, status, created_at
            ) VALUES
              ('msg-n2-suggested', ${orgId}, ${chatId}, 2, 'human', ${zoyaId},
                ${zoyaMember.memberId}, 'member', 'text', 'Invented: teammate suggested draft', '[]', 'suggested', ${ISO})`;
          yield* sql`UPDATE avalon_chats SET last_seq = 2 WHERE org_id = ${orgId} AND chat_id = ${chatId}`;

          // Owner Rhea is NOT a member yet, and the chat has NO owner member:
          // on web opening Discuss would make Rhea chat owner, so Rhea's key sees the suggested draft too,
          // without mutating avalon_chat_members.
          const rheaKeyBefore = yield* TasksKeyChat.chatHistory(rheaKey, { task: task.key });
          assert.deepStrictEqual(
            rheaKeyBefore.messages.map((m) => m.text),
            ["Invented: teammate suggested draft", "Invented: holder note before Mira joined."],
          );
          const rheaNotAdded = (yield* repo.listMembers({ orgId, chatId })).some(
            (m) => m.principal._tag === "person" && m.principal.personId === owner.personId,
          );
          assert.isFalse(rheaNotAdded);

          // Once Rhea actually joins on web as chat owner, co-owner Mira (not in chat) would join as
          // "member" on web; others' suggested lines follow owner level, not that role, so her key
          // sees the draft as her web view does.
          yield* discuss([rhea], { orgId, key: task.key });
          const miraKeyBeforeJoin = yield* TasksKeyChat.chatHistory(miraKey, { task: task.key });
          assert.deepStrictEqual(
            miraKeyBeforeJoin.messages.map((m) => m.text),
            ["Invented: teammate suggested draft", "Invented: holder note before Mira joined."],
          );
        }).pipe(Effect.provideContext(services));
      }).pipe(
        Effect.provide(
          Layer.merge(
            Avalon.layer.pipe(
              Layer.provide(avalonSecretsTest),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true })),
              ),
            ),
            AttachmentStore.layer.pipe(
              Layer.provide(Layer.mock(DocumentText.DocumentText)({})),
              Layer.provide(
                ServerConfig.layerTest(process.cwd(), {
                  prefix: "neon-sn-n2-",
                }),
              ),
              Layer.provide(NodeServices.layer),
            ),
          ).pipe(Layer.provideMerge(environment), Layer.provideMerge(authorityLayer)),
        ),
      ),
    ),
);

it.effect(
  "late-task holder preview in workMoves (lastHolderMessageByTask) reaches someone put on the task later",
  () =>
    Effect.andThen(
      TestClock.setTime(NOW),
      Effect.gen(function* () {
        const services = Option.getOrThrow((yield* Avalon.AvalonServer).services);
        yield* Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const identity = yield* AvalonIdentity;
          const chats = yield* AvalonChatService;
          const owner = identity.owner;
          const { orgId } = owner;
          const miraId = AvalonPersonId.make("mira-late-preview");

          yield* sql`UPDATE avalon_people SET display_name = 'Rhea' WHERE person_id = ${owner.personId}`;
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_clients)
            VALUES (${miraId}, ${orgId}, 'mira', 'Mira', ${ISO}, 'co_owner', 1),
                   (${zoyaId}, ${orgId}, 'zoya', 'Zoya', ${ISO}, 'member', 1),
                   (${arjunId}, ${orgId}, 'arjun', 'Arjun', ${ISO}, 'member', 1)`;
          yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
            VALUES ('phone-mira-p', ${orgId}, ${miraId}, ${ISO}),
                   ('phone-zoya-p', ${orgId}, ${zoyaId}, ${ISO}),
                   ('phone-arjun-p', ${orgId}, ${arjunId}, ${ISO})`;

          const rhea: PersonIdentity = { _tag: "person", orgId, personId: owner.personId };
          const mira: PersonIdentity = { _tag: "person", orgId, personId: miraId };
          const arjun: PersonIdentity = { _tag: "person", orgId, personId: arjunId };

          const task = yield* OwnerWork.create([rhea], {
            orgId,
            title: "Invented: late task preview floor",
            owner: { _tag: "person", personId: arjunId },
            dueAt: DateTime.formatIso(DateTime.makeUnsafe(NOW - 2 * 86_400_000)),
            clientRequestId: "late-preview-1",
          });
          const opened = yield* discuss([rhea], { orgId, key: task.key });
          if (opened._tag !== "chat") return assert.fail("expected task chat");
          const chatId = opened.chat.chatId;

          yield* chats.send(arjun, {
            chatId,
            body: "Invented: holder note before Mira joined.",
            clientMessageId: "holder-pre-preview-1",
          });

          // Mira was in the chat from seq 2 (showEarlier: false); being put on the task on
          // `alsoOn` lets her read the task's earlier discussion, Arjun's seq 1 note included.
          yield* sql`INSERT INTO avalon_chat_members (
              member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, joined_seq
            ) VALUES (
              'm-mira-late-p', ${orgId}, ${chatId}, 'person', ${miraId}, 'member', ${ISO}, 2
            )`;
          yield* OwnerWork.update([rhea], {
            orgId,
            key: task.key,
            rev: task.rev,
            alsoOn: [{ _tag: "person", personId: miraId }],
          });
          const miraMoves = yield* OwnerWork.list([mira], {
            orgId,
            list: "work",
            byMove: true,
          });
          const miraMove = miraMoves.moves?.find((m) => m.key === task.key);
          assert.strictEqual(miraMove?.group, "needsYou");
          assert.strictEqual(miraMove?.said, "Invented: holder note before Mira joined.");

          // Rhea gets the holder's preview too.
          const rheaMoves = yield* OwnerWork.list([rhea], {
            orgId,
            list: "work",
            byMove: true,
          });
          const rheaMove = rheaMoves.moves?.find((m) => m.key === task.key);
          assert.strictEqual(rheaMove?.said, "Invented: holder note before Mira joined.");
        }).pipe(Effect.provideContext(services));
      }).pipe(
        Effect.provide(
          Layer.merge(
            Avalon.layer.pipe(
              Layer.provide(avalonSecretsTest),
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true })),
              ),
            ),
            AttachmentStore.layer.pipe(
              Layer.provide(Layer.mock(DocumentText.DocumentText)({})),
              Layer.provide(
                ServerConfig.layerTest(process.cwd(), {
                  prefix: "neon-sn-late-preview-",
                }),
              ),
              Layer.provide(NodeServices.layer),
            ),
          ).pipe(Layer.provideMerge(environment), Layer.provideMerge(authorityLayer)),
        ),
      ),
    ),
);
