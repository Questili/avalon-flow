// Loaded first: the chat and trigger modules import each other.
import * as Chat from "../chat/AvalonChatService.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
// oxlint-disable effecttsgo/node-builtin-import -- the test writes a doc's file where the host keeps attachments.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AVALON_EXPORT_HOLDS, AVALON_EXPORT_LEAVES } from "@t3tools/contracts/avalonFinance";
import {
  AVALON_SCOPE_COMPANY,
  avalonPrivateScopeId,
  avalonProjectScopeId,
} from "@t3tools/contracts/avalonScopes";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { AvalonRecordId } from "@t3tools/contracts/avalonWork";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Yauzl from "yauzl";

import * as Option from "effect/Option";
import * as PayloadSigner from "../../auth/PayloadSigner.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "../chat/AvalonIdentity.ts";
import * as Scheduled from "../scheduled/AvalonScheduled.ts";
import * as MemoryChanges from "../memory/MemoryChanges.ts";
import * as MemoryConfig from "../memory/MemoryConfig.ts";
import * as Memory from "../memory/Memory.ts";
import * as ScopedMarkdownMemory from "../storage/ScopedMarkdownMemory.ts";
import * as ScopedMemoryStore from "../storage/ScopedMemoryStore.ts";
import * as Files from "../files/AvalonFiles.ts";
import { blobCopyId } from "../files/stored.ts";
import * as Blobs from "../storage/BlobStore.ts";
import * as ServerConfig from "../../config.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { readBack } from "./companyFile.testkit.ts";
import { EXPORT_READS, exportLink, exportZip, readExportToken } from "./exportBundle.ts";
import { sha256Hex } from "../shortHash.ts";
import { newCompanyProfileJson } from "./companyProfile.ts";
import { publishJobs, addJob } from "../spaceEngine/waits/jobs.testkit.ts";
import { ensureNotesSchema } from "../spaceEngine/notes/store.ts";
import * as SpaceEngine from "../spaceEngine/service/SpaceEngine.ts";
import * as SpaceRecords from "../spaceEngine/service/SpaceRecords.ts";

// Invented companies, people, amounts and secrets only.
const from = AvalonOrgId.make(STORED_ID.defaultOrg);
const into = AvalonOrgId.make("org-into");
const owner = AvalonPersonId.make(STORED_ID.defaultOwner);
const ownerInto = AvalonPersonId.make("owner-into");
const coOwner = AvalonPersonId.make("coowner-from");
const member = AvalonPersonId.make("member-from");
const at = "2026-11-11T00:00:00.000Z";
const NOW = Date.parse("2026-11-12T06:00:00.000Z");
const CANARY = "CANARY-SECRET-7f3a";
const ATTACHMENT = `${STORED_ID.attachmentDash}docs-00000000-0000-4000-8000-000000000001-png`;
const GONE = `${STORED_ID.attachmentDash}docs-00000000-0000-4000-8000-000000000002-png`;
const UNREADABLE = `${STORED_ID.attachmentDash}docs-00000000-0000-4000-8000-000000000003-png`;

const layer = SpaceEngine.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(SpaceRecords.layer, Scheduled.layer)),
  Layer.provideMerge(MemoryChanges.layer),
  Layer.provideMerge(AvalonIdentity.layer),
  Layer.provideMerge(AvalonIdentityConfig.layer),
  Layer.provideMerge(Files.layer),
  Layer.provideMerge(Memory.layer),
  Layer.provideMerge(MemoryConfig.layer([{ orgId: from, repoUrl: "local" }])),
  Layer.provideMerge(ScopedMemoryStore.layer),
  Layer.provideMerge(ScopedMarkdownMemory.layer),
  Layer.provideMerge(Chat.layer),
  Layer.provideMerge(Hub.layer),
  Layer.provideMerge(Repository.layer),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(Blobs.hostLayer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-export-" })),
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(NodeCrypto.layer),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
);

const org = (orgId: AvalonOrgId, name: string, personId: AvalonPersonId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    if (orgId === from) {
      const memory = yield* Memory.Memory;
      yield* (yield* MemoryChanges.AvalonMemoryChanges).attachWriter({
        items: (company) => memory.items(company),
        readRulesBook: (company) =>
          memory.readRulesBook(company, "").pipe(Effect.map(({ book }) => book)),
        retire: () => Effect.die("read only"),
        restore: () => Effect.die("read only"),
        relabel: () => Effect.die("read only"),
        recordDecision: () => Effect.die("read only"),
      });
    }
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, ${name}, ${at})
      ON CONFLICT (org_id) DO UPDATE SET name = excluded.name`;
    yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
        dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
      VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${personId}, ${orgId}, ${`h-${personId}`}, 'Owner', ${at}, 'owner') ON CONFLICT (person_id) DO NOTHING`;
  });

const unzip = (bytes: Uint8Array) =>
  Effect.promise(
    () =>
      new Promise<Map<string, Buffer>>((resolve, reject) => {
        Yauzl.fromBuffer(Buffer.from(bytes), { lazyEntries: true }, (error, zip) => {
          if (error !== null) return reject(error);
          const out = new Map<string, Buffer>();
          zip.on("entry", (entry: Yauzl.Entry) =>
            zip.openReadStream(entry, (cause, readable) => {
              if (cause !== null) return reject(cause);
              const parts: Array<Buffer> = [];
              readable.on("data", (part: Buffer) => parts.push(part));
              readable.on("end", () => {
                if (out.has(entry.fileName))
                  return reject(new Error("Duplicate ZIP entry: " + entry.fileName));
                out.set(entry.fileName, Buffer.concat(parts));
                zip.readEntry();
              });
            }),
          );
          zip.on("end", () => resolve(out));
          zip.on("error", reject);
          zip.readEntry();
        });
      }),
  );

/** A Space that sells: two lists linked to each other, with an amount in more than one currency. */
const SHOP = `
space: shop
name: "Shop / floor"
kinds:
  buyers:
    title: name
    words: { one: Buyer, many: Buyers }
    fields:
      name: { type: text, need: true }
  orders:
    title: what
    words: { one: Order, many: Orders }
    fields:
      what: { type: text, need: true }
      buyer: { type: link, to: buyers }
      held_by: { words: Held by, type: person }
      amount: { words: Amount, type: money }
      note: { words: Note, type: text, long: true }
    stages:
      open: {}
      sent: {}
    moves:
      send: { from: [open], to: sent }
roles:
  seller:
    buyers: { see: all }
screens:
  home:
    orders: { list: orders, show: [what, buyer, amount] }
`;
const download = (orgId: AvalonOrgId, personId: AvalonPersonId) =>
  exportZip(orgId, personId).pipe(
    Effect.flatMap(Stream.runCollect),
    Effect.map((parts) => Buffer.concat(parts)),
  );
const linesOf = (zip: ReadonlyMap<string, Buffer>, name: string) =>
  zip
    .get(name)!
    .toString()
    .trimEnd()
    .split("\n")
    .map((row) => JSON.parse(row));

describe("Download everything", () => {
  it.effect("refuses oversized ZIPs before issuing a link or starting the stream", () =>
    Effect.gen(function* () {
      yield* org(from, "Invented Studio", owner);
      const sql = yield* SqlClient.SqlClient;
      const signer = yield* PayloadSigner.fromSecret(new Uint8Array(32).fill(5));
      const link = () =>
        exportLink([{ _tag: "person", orgId: from, personId: owner }], "reader", signer, {
          orgId: from,
        });
      const allowed = Effect.gen(function* () {
        yield* link();
        assert.isTrue(Option.isSome(yield* Stream.runHead(yield* exportZip(from, owner))));
      });
      const refused = Effect.gen(function* () {
        for (const error of [
          yield* link().pipe(Effect.flip),
          yield* exportZip(from, owner).pipe(Effect.flip),
        ]) {
          assert.strictEqual(error.reason, "limit");
          assert.strictEqual(
            error.message,
            "This export is too large for one file; ask whoever runs the host for a backup.",
          );
        }
      });
      const margin = 3.5 * 1024 ** 3;
      yield* sql`INSERT INTO avalon_files (org_id,file_id,serial,kind,parent_id,name,name_key,disk_name,disk_key,
          bytes,created_at,changed_at,changed_by_kind)
          VALUES (${from}, 'root', 1, 'folder', NULL, '', '', '', '', NULL, ${NOW}, ${NOW}, 'system'),
            (${from}, 'big', 2, 'file', 'root', 'Big', 'big', 'Big', 'big', ${margin - 1}, ${NOW}, ${NOW}, 'system')`;
      yield* allowed;
      yield* sql`UPDATE avalon_files SET bytes = ${margin + 1} WHERE file_id = 'big'`;
      yield* refused;
      yield* sql`UPDATE avalon_files SET trashed_at = ${NOW} WHERE file_id = 'big'`;
      yield* sql`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<59999)
        INSERT INTO avalon_files (org_id,file_id,serial,kind,parent_id,name,name_key,disk_name,disk_key,
          created_at,changed_at,changed_by_kind)
          SELECT ${from}, 'id-' || x, 100+x, 'folder', 'root', x, x, x, x, ${NOW}, ${NOW}, 'system' FROM n`;
      yield* allowed;
      yield* sql`UPDATE avalon_people SET avatar_attachment_id = ${GONE} WHERE person_id = ${owner}`;
      yield* sql`UPDATE avalon_files SET bytes=1, trashed_at=NULL WHERE file_id='big'`;
      yield* refused;

      // History counts too: a record's changes, and a doc's earlier versions.
      yield* sql`DELETE FROM avalon_files WHERE file_id LIKE 'id-%'`;
      yield* sql`UPDATE avalon_people SET avatar_attachment_id = NULL WHERE person_id = ${owner}`;
      yield* sql`UPDATE avalon_files SET bytes = ${margin - 3000} WHERE file_id = 'big'`;
      yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id, created_by_kind, origin_key, created_at, updated_at)
        VALUES (${from}, 'doc1', 'D-1', 'Invented doc', 'person', ${owner}, 'person', 'test:doc1', ${NOW}, ${NOW})`;
      yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body, title, kind,
          summary, operations_json, actor_kind, via, origin_key, created_at)
        VALUES (${from}, 'doc1', 1, 'Now.', 'Invented doc', 'created', '', '[]', 'person', 'owner',
          'test:v1', ${NOW})`;
      yield* allowed;
      yield* sql`UPDATE avalon_files SET bytes = ${margin - 9000} WHERE file_id = 'big'`;
      yield* publishJobs(from, owner);
      yield* allowed;
      yield* addJob(from, owner, { what: "y".repeat(5000), holder: owner });
      yield* refused;
      yield* sql`UPDATE avalon_files SET bytes = ${margin - 14_000} WHERE file_id = 'big'`;
      yield* allowed;
      yield* sql`UPDATE avalon_doc_versions SET version = 2 WHERE org_id = ${from} AND record_id = 'doc1'`;
      yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body, title, kind,
          summary, operations_json, actor_kind, via, origin_key, created_at)
        VALUES (${from}, 'doc1', 1, ${"z".repeat(6000)}, 'Invented doc', 'created', '', '[]',
          'person', 'owner', 'test:v0', ${NOW})`;
      yield* refused;
      yield* sql`DELETE FROM avalon_doc_versions WHERE org_id = ${from} AND record_id = 'doc1' AND version = 1`;
      yield* allowed;
      // Mail rules and file history count in the size pre-check too (written twice as .jsonl and .txt).
      yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host,
          auth, reach, state, created_at, updated_at)
        VALUES (${from}, 'mail1', 'google', 'Studio mail', 'builtin', 'gmail.googleapis.com',
          'oauth', 'open', 'active', ${NOW}, ${NOW})`;
      const bigRule = "Check every message: " + "w".repeat(1600);
      yield* sql`INSERT INTO avalon_mail_rules (org_id, rule_id, connection_id, match_json, what,
          agent_id, chat_id, said_by, source_event, content_sha256, state, monthly_cap,
          created_at, updated_at)
        VALUES (${from}, 'mr1', 'mail1', '{}', ${bigRule}, 'chief', 'desk', ${owner}, 'ev1',
          ${sha256Hex("{}" + bigRule)}, 'on', 50, ${NOW}, ${NOW})`;
      yield* refused;
      yield* sql`DELETE FROM avalon_mail_rules WHERE org_id = ${from}`;
      yield* allowed;
      yield* sql`INSERT INTO avalon_file_changes (org_id, batch_id, file_id, op, actor_kind, actor_id,
          to_name, at)
        VALUES (${from}, 'b1', 'big', 'rename', 'person', ${owner}, ${"f".repeat(1600)}, ${NOW})`;
      yield* refused;
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "writes earlier doc versions without a secret in their title, past one it can't read",
    () =>
      Effect.gen(function* () {
        yield* org(from, "Invented Studio", owner);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id, created_by_kind, origin_key, created_at, updated_at, category)
        VALUES (${from}, 'doc9', 'D-9', 'Plan', 'person', ${owner}, 'person', 'test:doc9', ${NOW}, ${NOW}, 'reference')`;
        const keyed = "Plan " + "x".repeat(90) + " ghp_INVENTED" + "X".repeat(28);
        for (const [version, title, body] of [
          [1, "Plan", "First plan."],
          [2, keyed, "Second plan."],
          [3, "Plan", "Third plan."],
          [4, "Plan", "Fourth plan."],
          [5, "Plan", "Fifth plan."],
        ] as const)
          yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body, title, kind,
            summary, operations_json, actor_kind, via, origin_key, created_at)
          VALUES (${from}, 'doc9', ${version}, ${body}, ${title}, 'edited', '', '[]', 'person',
            'owner', ${`test:doc9:${version}`}, ${NOW})`;
        // Version 3 goes while the download runs: listed by History, gone when it is read.
        let gone = false;
        const bytes = Buffer.concat(
          yield* Stream.runCollect(
            (yield* exportZip(from, owner)).pipe(
              Stream.tap((chunk) =>
                gone || !Buffer.from(chunk).includes("docs/history/D-9 v4")
                  ? Effect.void
                  : Effect.gen(function* () {
                      gone = true;
                      yield* sql`DELETE FROM avalon_doc_versions
                      WHERE org_id = ${from} AND record_id = 'doc9' AND version = 3`;
                    }),
              ),
            ),
          ),
        );
        assert.isTrue(gone);
        const zip = yield* unzip(bytes);
        const written = [...zip.keys()].filter((name) => name.startsWith("docs/history/"));
        assert.deepStrictEqual(written, [
          "docs/history/D-9 v4 Plan.md",
          "docs/history/D-9 v1 Plan.md",
        ]);
        const missing = zip.get("MISSING.txt")!.toString();
        assert.include(missing, "docs/history/D-9 v3  could not be read");
        assert.include(missing, "docs/history/D-9 v2  1 item did not pass the secret check");
        assert.notInclude(missing, "xxxx");
        for (const [, body] of zip) assert.notInclude(body.toString(), "ghp_");
      }).pipe(Effect.provide(layer)),
  );
  it.effect("streams the current Files tree, not the Bin, private mail or another company", () =>
    Effect.gen(function* () {
      yield* org(from, "Invented Studio", owner);
      yield* org(into, "Elsewhere", ownerInto);
      const sql = yield* SqlClient.SqlClient;
      const blobs = yield* Blobs.BlobStore;
      const data = yield* blobs.put(new TextEncoder().encode("current copy"));
      const old = yield* blobs.put(new TextEncoder().encode(CANARY));
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${coOwner}, ${from}, 'co', 'Meera', ${at}, 'co_owner'),
          (${member}, ${from}, 'member', 'Zoya', ${at}, 'member')`;
      for (const blob of [data, old])
        yield* sql`INSERT INTO avalon_file_copies (org_id, sha256, attachment_id, bytes, made_at)
          VALUES (${from}, ${blob.sha256}, ${blobCopyId(from, blob.sha256)}, ${blob.bytes}, ${NOW})`;
      yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id, created_by_kind, origin_key, created_at, updated_at, category)
        VALUES (${from}, 'doc1', 'D-1', ${CANARY}, 'person', ${owner}, 'person', 'test:doc1', ${NOW}, ${NOW}, 'reference')`;
      yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body, title, kind,
          summary, operations_json, actor_kind, via, origin_key, created_at)
        VALUES (${from}, 'doc1', 1, ${CANARY}, ${CANARY}, 'created', '', '[]', 'person',
          'owner', 'test:v1', ${NOW})`;
      for (const [company, id, parent, name, kind, blob, trashed] of [
        [from, "root", null, "", "folder", null, null],
        [from, "reports", "root", "Reports", "folder", null, null],
        [from, "empty", "reports", "Empty", "folder", null, null],
        [from, "doc", "reports", "Current.txt", "file", data, null],
        [from, "owners", "root", "Owners.txt", "file", data, null],
        [from, "missing", "root", "Missing.txt", "file", null, null],
        [from, "unsafe", "reports", "../unsafe", "file", old, null],
        [from, "bin", "root", "Bin", "folder", null, NOW],
        [from, "child", "bin", CANARY, "file", old, null],
        [from, "deleted", "reports", "Deleted.txt", "file", old, NOW],
        [into, "root", null, "", "folder", null, null],
        [into, "foreign", "root", CANARY, "folder", null, null],
      ] as const) {
        yield* sql`INSERT INTO avalon_files (org_id, file_id, serial, kind, parent_id, name, name_key,
          disk_name, disk_key, owners_only, record_id, doc_version, sha256, bytes, created_at, changed_at,
          changed_by_kind, trashed_at)
          VALUES (${company}, ${id}, (SELECT count(*) + 1 FROM avalon_files), ${kind}, ${parent},
            ${name}, ${name}, ${name}, ${name}, ${id === "owners" ? 1 : 0},
            ${id === "child" ? "doc1" : null}, ${id === "child" ? 1 : null},
            ${blob?.sha256 ?? null}, ${blob?.bytes ?? null}, ${NOW}, ${NOW}, 'person', ${trashed})`;
      }
      yield* sql`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<201)
        INSERT INTO avalon_files (org_id,file_id,serial,kind,parent_id,name,name_key,disk_name,disk_key,
          created_at,changed_at,changed_by_kind)
          SELECT ${from}, 'id-' || x, 100+x, 'folder', 'root', x, x, x, x, ${NOW}, ${NOW}, 'system' FROM n`;
      // An item moved into a path that was already written on the first page.
      const stream = yield* exportZip(from, coOwner);
      let moved = false;
      const zip = yield* unzip(
        Buffer.concat(
          yield* Stream.runCollect(
            stream.pipe(
              Stream.tap((chunk) => {
                if (moved || !Buffer.from(chunk).includes("Company Files/Reports/Current.txt"))
                  return Effect.void;
                moved = true;
                return sql`UPDATE avalon_files SET serial = 999 WHERE org_id = ${from} AND file_id = 'doc'`;
              }),
            ),
          ),
        ),
      );
      for (const folder of ["Reports/", "Reports/Empty/", "201/"])
        assert.isTrue(zip.has("Company Files/" + folder));
      for (const file of ["Reports/Current.txt", "Owners.txt"])
        assert.strictEqual(zip.get("Company Files/" + file)?.toString(), "current copy");
      assert.include(zip.get("MISSING.txt")!.toString(), "Company Files/Missing.txt");
      assert.include(zip.get("MISSING.txt")!.toString(), "an item has an invalid path");
      assert.include(zip.get("MISSING.txt")!.toString(), "Reports/.. unsafe");
      assert.include(
        zip.get("MISSING.txt")!.toString(),
        "Company Files/Reports/Current.txt  duplicate path",
      );
      assert.isFalse(zip.has("Company Files/Missing.txt"));
      assert.isFalse(zip.has("Company Files/Bin/"));
      assert.isFalse(zip.has("Company Files/Reports/Deleted.txt"));
      for (const [path, body] of zip) {
        assert.notInclude(path, CANARY);
        assert.notInclude(body.toString(), CANARY);
      }
      assert.strictEqual((yield* exportZip(from, member).pipe(Effect.flip)).reason, "not_allowed");
    }).pipe(Effect.provide(layer)),
  );
  it.effect.each(["message", "permission"] as const)(
    "excludes an attachment that fails only its %s check",
    (guard) =>
      Effect.gen(function* () {
        yield* org(from, "Invented Studio", owner);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('one', ${from}, 'direct', 'pair', 2, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, joined_seq)
          VALUES ('me', ${from}, 'one', 'person', ${owner}, 'owner', ${at}, 1)`;
        const id = guard === "message" ? ATTACHMENT : ATTACHMENT.replace("docs", "receipt");
        const files = [{ type: "image", id, name: CANARY, mimeType: "image/png", sizeBytes: 8 }];
        yield* sql`INSERT INTO avalon_messages (org_id, chat_id, message_id, seq, author_kind, author_person_id,
          author_member_id, author_role, kind, body, mentions_json, status, created_at, attachments_json)
          VALUES (${from}, 'one', 'msg1', 1, 'human', ${owner}, 'me', 'owner', 'text', 'first', '[]', 'posted', ${at}, ${JSON.stringify(files)}),
                 (${from}, 'one', 'msg2', 2, 'human', ${owner}, 'me', 'owner', 'text', 'second', '[]', 'posted', ${at}, '[]')`;
        yield* sql`INSERT INTO avalon_message_attachments VALUES (${id}, ${from}, 'one', ${guard === "message" ? "msg2" : "msg1"})`;
        const chat = yield* Chat.AvalonChatService;
        assert.strictEqual(
          yield* chat.attachmentReadable({ _tag: "person", orgId: from, personId: owner }, id),
          guard === "message",
        );
        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        NodeFS.mkdirSync(attachmentsDir, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(attachmentsDir, id + ".png"), CANARY);
        const zip = yield* unzip(
          Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
        );
        assert.include(zip.get("chats.txt")!.toString(), "first");
        assert.isFalse(zip.has(`chats/${id}.png`));
        for (const [, body] of zip) assert.notInclude(body.toString(), CANARY);
      }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "includes visible schedules and check-ins, excluding deleted and unsafe instructions",
    () =>
      Effect.gen(function* () {
        yield* org(from, "Invented Studio", owner);
        const sql = yield* SqlClient.SqlClient;
        for (const id of ["daily", "weekly", "removed", "unsafe"]) {
          yield* sql`INSERT INTO scheduled_tasks (task_id, title, prompt, enabled, schedule_json,
            project_id, workspace_strategy_json, model_selection_json, runtime_mode,
            interaction_mode, created_by, creation_source, created_at, updated_at,
            last_run_status, run_count)
          VALUES (${id}, ${id + " report"}, ${id === "unsafe" ? "ghp_" + "X".repeat(36) : "Send " + id + " summary"}, 1,
            '{"type":"fixed_time","timeOfDay":"10:00","weekdays":[1]}', 'project', '{}', '{}',
            'approval-required', 'plan', 'system', 'server', ${at}, ${at}, 'never', 0)`;
          yield* sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id,
            source_event, said_by, audience, content_sha256, inbox_thread_id, created_at,
            updated_at, check_in, deleted_at)
          VALUES (${id}, ${from}, ${id}, 'chief', 'desk', ${"event:" + id}, ${owner}, 'owner_only', 'hash', 'inbox', 0, 0,
            ${id === "daily" ? 1 : 0},${id === "removed" ? 1 : null})`;
        }
        const zip = yield* unzip(
          Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
        );
        for (const format of ["jsonl", "txt"]) {
          const data = zip.get("schedules." + format)!.toString();
          assert.include(data, "Send daily summary");
          assert.include(data, "Send weekly summary");
          assert.notInclude(data, "removed");
          assert.notInclude(data, "unsafe");
          assert.notInclude(data, "ghp_");
        }
        assert.include(
          zip.get("MISSING.txt")!.toString(),
          "schedules  1 item did not pass the secret check",
        );
      }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "exports only agents in the viewer’s list, their characters and non-bank company details",
    () =>
      Effect.gen(function* () {
        yield* org(from, "Invented Studio", owner);
        yield* org(into, "Other Company", ownerInto);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${member}, ${from}, 'mate', 'Teammate', ${at}, 'member')`;
        const profile = JSON.parse(yield* newCompanyProfileJson);
        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        const logoBytes = Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>',
        );
        const attachmentId = ATTACHMENT.replace("-png", "-svg");
        NodeFS.mkdirSync(attachmentsDir, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(attachmentsDir, attachmentId + ".svg"), logoBytes);
        const logo = {
          attachmentId,
          name: "studio.svg",
          mimeType: "image/svg+xml",
          bytes: logoBytes.length,
          width: 1,
          height: 1,
          sha256: sha256Hex(logoBytes),
        };
        for (const [company, reader, name] of [
          [from, owner, "Invented Trading"],
          [into, ownerInto, CANARY],
        ] as const) {
          yield* sql`INSERT INTO avalon_company_profile (org_id,profile_json,rev,updated_at,updated_by_kind,updated_by_id)
          VALUES (${company},${JSON.stringify({ ...profile, logo, legalName: name, address: "18 Example Road", bank: { ...profile.bank, accountNumber: "00112233445566" } })},1,${NOW},'person',${reader})`;
        }
        for (const [agent, key, reader, name, body] of [
          ["ada", "D-1", owner, "Ada", "Keep explanations short."],
          ["other", "D-2", member, "Hidden agent", CANARY],
          ["unsafe", "D-3", owner, "Unsafe agent", "ghp_" + "X".repeat(36)],
        ] as const) {
          yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES (${agent}, ${from}, ${name}, 'lead', ${reader}, ${at})`;
          yield* sql`INSERT INTO avalon_chats(chat_id,org_id,kind,direct_key,last_seq,created_at)
          VALUES (${agent},${from},'direct',${reader + ":" + agent},0,${at})`;
          yield* sql`INSERT INTO avalon_leads(agent_id,org_id,name,domain,charter,level_since,models_json,worker_projects_json,owner_chat_id)
          VALUES (${agent},${from},${name},'engineering','Help the studio.',0,'{"instanceId":"claudeAgent","model":"invented"}','[]',${agent})`;
          yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id, created_by_kind, origin_key, created_at, updated_at, confirmed)
        VALUES (${from}, ${agent}, ${key}, ${name}, 'person', ${reader}, 'system', ${STORED_ID.character + agent}, ${NOW}, ${NOW}, 1)`;
          yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body, title, kind,
          summary, operations_json, actor_kind, via, origin_key, created_at)
          VALUES (${from},${agent},1,${body},${name},'created','','[]','person','rpc',${agent},${NOW})`;
        }
        const zip = yield* unzip(
          Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
        );
        assert.deepStrictEqual(zip.get("company/logo.svg"), logoBytes);
        const company = zip.get("company.json")!.toString();
        assert.include(company, '"legal_name": "Invented Trading"');
        assert.include(company, "18 Example Road");
        assert.notInclude(company, '"bank"');
        assert.include(zip.get("README.txt")!.toString(), "for Invented Trading");
        for (const ext of ["jsonl", "txt"]) {
          const agents = zip.get("agents." + ext)!.toString();
          assert.include(agents, "Ada");
          assert.include(agents, "Keep explanations short.");
          assert.include(agents, "Help the studio.");
          assert.notInclude(agents, "Unsafe agent");
          assert.notInclude(agents, "Hidden agent");
        }
        for (const [, body] of zip) {
          assert.notInclude(body.toString(), CANARY);
          assert.notInclude(body.toString(), "ghp_");
          assert.notInclude(body.toString(), "00112233445566");
        }
        assert.include(
          zip.get("MISSING.txt")!.toString(),
          "agents  1 item did not pass the secret check",
        );
        NodeFS.writeFileSync(
          NodePath.join(attachmentsDir, attachmentId + ".svg"),
          "<svg>changed</svg>",
        );
        const changed = yield* unzip(
          Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
        );
        assert.isFalse(changed.has("company/logo.svg"));
        assert.include(
          changed.get("MISSING.txt")!.toString(),
          "company/logo  not found or changed",
        );
      }).pipe(Effect.provide(layer)),
  );
  it.effect("downloads only readable chat history, with the files of those messages", () =>
    Effect.gen(function* () {
      yield* org(from, "Invented Studio", owner);
      yield* org(into, "Another company", ownerInto);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${coOwner}, ${from}, 'co', 'Meera', ${at}, 'co_owner')`;
      for (const [id, company, reader, title] of [
        ["one", from, coOwner, "Our discussion"],
        ["two", from, owner, "Other person's chat"],
        ["three", into, ownerInto, "Other company chat"],
      ] as const) {
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, direct_key, last_seq, created_at)
          VALUES (${id}, ${company}, 'direct', ${title}, ${CANARY + id}, 102, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
          person_id, role, joined_at, joined_seq)
          VALUES (${id}, ${company}, ${id}, 'person', ${reader}, 'owner', ${at}, 2)`;
        yield* sql`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<102)
          INSERT INTO avalon_messages (org_id, chat_id, message_id, seq, author_kind, author_person_id,
            author_member_id, author_role, kind, body, mentions_json, status, created_at, client_message_id)
          SELECT ${company}, ${id}, ${id} || n, n, 'human', ${reader}, ${id}, 'owner', 'text',
            CASE WHEN n=1 THEN ${CANARY} ELSE ${id} || ' line ' || n END, '[]', 'posted', ${at}, ${CANARY} || n FROM seq`;
      }
      yield* sql`INSERT INTO avalon_messages (org_id, chat_id, message_id, seq, author_kind, author_person_id,
        author_member_id, author_role, kind, body, mentions_json, status, created_at)
        VALUES (${from}, 'one', 'deleted', 103, 'human', ${coOwner}, 'one', 'owner', 'text', ${CANARY}, '[]', 'deleted', ${at})`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('untitled', ${from}, 'direct', 'pair', 0, ${at}), ('archived', ${from}, 'direct', 'old', 0, ${at})`;
      yield* sql`UPDATE avalon_chats SET title=${CANARY}, archived_at=${at} WHERE chat_id='archived'`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, joined_seq)
          VALUES ('me', ${from}, 'untitled', 'person', ${coOwner}, 'owner', ${at}, 1),
            ('peer', ${from}, 'untitled', 'person', ${owner}, 'member', ${at}, 1),
            ('old', ${from}, 'archived', 'person', ${coOwner}, 'owner', ${at}, 1)`;
      const file = {
        type: "image",
        id: ATTACHMENT,
        name: "plan.png",
        mimeType: "image/png",
        sizeBytes: 8,
      };
      yield* sql`INSERT INTO avalon_message_attachments VALUES (${ATTACHMENT}, ${from}, 'one', 'one2')`;
      yield* sql`INSERT INTO avalon_message_attachments VALUES (${GONE}, ${from}, 'two', 'two2')`;
      const huge = JSON.stringify([{ ...file, sizeBytes: 4 * 1024 ** 3 }]);
      yield* sql`UPDATE avalon_messages SET attachments_json = ${huge} WHERE message_id = 'one2'`;
      assert.strictEqual((yield* exportZip(from, coOwner).pipe(Effect.flip)).reason, "limit");
      yield* sql`UPDATE avalon_messages SET attachments_json = ${JSON.stringify([file, { ...file, id: GONE, name: CANARY }])}
        WHERE message_id = 'one2'`;
      yield* sql`UPDATE avalon_messages SET attachments_json = ${JSON.stringify([{ ...file, id: GONE, sizeBytes: 4 * 1024 ** 3 }])}
        WHERE message_id = 'two2'`;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      NodeFS.mkdirSync(attachmentsDir, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(attachmentsDir, ATTACHMENT + ".png"), "test png");
      NodeFS.writeFileSync(NodePath.join(attachmentsDir, GONE + ".png"), CANARY);
      const zip = yield* unzip(
        Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, coOwner))),
      );
      const lines = zip.get("chats.jsonl")!.toString().trimEnd().split("\n");
      assert.strictEqual(lines.length, 103);
      assert.deepInclude(JSON.parse(lines[0]!).chat, {
        chatId: "one",
        kind: "direct",
        title: "Our discussion",
        createdAt: at,
      });
      const transcript = zip.get("chats.txt")!.toString();
      assert.include(transcript, "Our discussion");
      assert.include(transcript, `[${at}] Meera: one line 2`);
      assert.include(transcript, `plan.png (chats/${ATTACHMENT}.png)`);
      assert.include(transcript, "# Owner (untitled)");
      assert.include(zip.get("README.txt")!.toString(), "Archived chats are not included.");
      assert.deepStrictEqual(
        [...transcript.matchAll(/one line (\d+)/g)].map((m) => Number(m[1])),
        Array.from({ length: 101 }, (_, i) => i + 2),
      );
      assert.include(transcript, "one line 102");
      assert.isFalse(zip.has(`chats/${GONE}.png`));
      const messages = lines.slice(1, -1).map((row) => JSON.parse(row).message);
      assert.deepStrictEqual(
        messages.map((row) => row.seq).sort((a, b) => a - b),
        Array.from({ length: 101 }, (_, i) => i + 2),
      );
      assert.deepInclude(
        messages.find((row) => row.seq === 2),
        {
          chatId: "one",
          messageId: "one2",
          body: "one line 2",
          by: "Meera",
          personId: coOwner,
          createdAt: at,
          attachments: [file],
        },
      );
      assert.strictEqual(zip.get(`chats/${ATTACHMENT}.png`)!.toString(), "test png");
      for (const [, body] of zip) {
        assert.notInclude(body.toString(), CANARY);
        assert.notInclude(body.toString(), "Other person");
        assert.notInclude(body.toString(), "Other company");
        assert.notInclude(body.toString(), ownerInto);
      }
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "includes current readable memory without private scopes, credentials or other companies",
    () =>
      Effect.gen(function* () {
        yield* org(from, "Invented Studio", owner);
        yield* org(into, "Another company", ownerInto);
        const sql = yield* SqlClient.SqlClient;
        const blobs = yield* Blobs.BlobStore;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${coOwner}, ${from}, 'co', 'Meera', ${at}, 'co_owner')`;
        yield* sql`INSERT INTO avalon_secret_allow (org_id, path, rule_id, fingerprint, signed_action_id, created_at)
        VALUES (${from}, 'MEMORY.md', 'jwt', ${"a".repeat(64)}, ${CANARY}, ${NOW})`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${member}, ${from}, 'member', 'Zoya', ${at}, 'member')`;
        const personal = avalonPrivateScopeId(owner);
        const theirs = avalonPrivateScopeId(member);
        // An agent's shadow branch: what it noted before the company branch took it.
        const shadow = avalonProjectScopeId(AvalonRecordId.make("shadow:agent-1"));
        for (const [scope, person] of [
          [personal, owner],
          [theirs, member],
        ] as const) {
          yield* sql`INSERT INTO avalon_scopes (org_id, scope_id, kind, label, ref_id, created_at)
          VALUES (${from}, ${scope}, 'private', 'Own', ${person}, ${NOW}) ON CONFLICT DO NOTHING`;
          yield* sql`INSERT INTO avalon_scope_members (org_id, scope_id, person_id, derived_role, granted_at)
          VALUES (${from}, ${scope}, ${person}, 'admin', ${NOW}) ON CONFLICT DO NOTHING`;
        }
        const claim = (id: string, title: string, body: string, ended = false) => `---
id: ${id}
kind: claim
title: "${title}"
status: open
due: null
recorded_at: "${at}"
valid_from: "${at}"
invalid_at: ${ended ? '"1970-01-01T00:00:00.000Z"' : "null"}
superseded_by: null
review_by: null
source: "fixture"
said_by: "${owner}"
trust: owner
links: []
---
${body}`;
        yield* TestClock.setTime(NOW);
        for (const [company, scope, path, content] of [
          [
            from,
            AVALON_SCOPE_COMPANY,
            "claims/public.md",
            claim("public", "Studio", "Paper first. " + "x".repeat(220) + " Full text tail."),
          ],
          [
            from,
            AVALON_SCOPE_COMPANY,
            "claims/key.md",
            claim("key", "Secret", "-----BEGIN PRIVATE KEY----- " + CANARY),
          ],
          [
            from,
            AVALON_SCOPE_COMPANY,
            "claims/deploy.md",
            claim(
              "deploy",
              "Deploy",
              "Deploy notes. " + "y".repeat(220) + " ghp_INVENTED" + "X".repeat(28),
            ),
          ],
          [from, AVALON_SCOPE_COMPANY, "claims/ended.md", claim("ended", CANARY, CANARY, true)],
          // Ended, under the same id as the current Studio item.
          [
            from,
            AVALON_SCOPE_COMPANY,
            "claims/public-old.md",
            claim("public", "Studio", "INVENTED old words", true),
          ],
          [from, theirs, "claims/theirs.md", claim("theirs", "Zoya's", "INVENTED note of Zoya's")],
          [from, shadow, "claims/shadow.md", claim("shadow", "Shadow", "INVENTED shadow note")],
          [from, AVALON_SCOPE_COMPANY, "MEMORY.md", CANARY],
          [from, AVALON_SCOPE_COMPANY, "rules.md", "Invented rule: quote in INR.\n"],
          [from, personal, "claims/private.md", claim("private", CANARY, "Only for the owner")],
          [into, AVALON_SCOPE_COMPANY, "claims/other.md", claim("other", CANARY, CANARY)],
          [from, personal, "USER.md", "Only for the owner"],
          [into, AVALON_SCOPE_COMPANY, "MEMORY.md", CANARY],
          [from, AVALON_SCOPE_COMPANY, "RULES.md", "-----BEGIN PRIVATE KEY-----\n" + CANARY],
        ] as const) {
          const blob = yield* blobs.put(new TextEncoder().encode(content));
          yield* sql`INSERT INTO avalon_memory_slots (org_id, scope_id, path, sha256, bytes, updated_at)
          VALUES (${company}, ${scope}, ${path}, ${blob.sha256}, ${blob.bytes}, ${NOW})`;
        }
        for (const reader of [owner, coOwner]) {
          const zip = yield* unzip(
            Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, reader))),
          );
          const rows = zip
            .get("memory.jsonl")!
            .toString()
            .trimEnd()
            .split("\n")
            .map((row) => JSON.parse(row));
          const app = yield* (yield* MemoryChanges.AvalonMemoryChanges).list(
            [{ _tag: "person", personId: reader, orgId: from }],
            { orgId: from },
          );
          const preview = app.items.find((item) => item.title === "Studio")?.preview;
          assert.include(preview ?? "", "Paper first.");
          assert.notInclude(preview ?? "", "Full text tail.");
          // The full text, past the preview's cut; an item the secret check stops stands redacted.
          assert.sameDeepMembers(rows, [
            {
              title: "Studio",
              preview,
              body: "Paper first. " + "x".repeat(220) + " Full text tail.",
            },
            { redacted: true },
            { redacted: true },
          ]);
          assert.include(zip.get("MISSING.txt")!.toString(), "memory");
          assert.include(
            zip.get("README.txt")!.toString(),
            "Redacted: 2 of these looked like they held a password or key",
          );
          assert.strictEqual(
            zip.get("standing-rules.md")!.toString(),
            "Invented rule: quote in INR.\n",
          );
          assert.include(
            zip.get("README.txt")!.toString(),
            "standing-rules.md  The standing rules every agent follows.",
          );
          for (const [, body] of zip) {
            assert.notInclude(body.toString(), CANARY);
            assert.notInclude(body.toString(), "ghp_");
            assert.notInclude(body.toString(), "Only for the owner");
            assert.notInclude(body.toString(), "INVENTED");
          }
        }
        // Only the owner level of this company reads memory or the rules for an export.
        const changes = yield* MemoryChanges.AvalonMemoryChanges;
        const refused = (people: ReadonlyArray<{ personId: AvalonPersonId; orgId: AvalonOrgId }>) =>
          Effect.gen(function* () {
            const as = people.map((one) => ({ _tag: "person" as const, ...one }));
            const items = yield* changes.exportItems(as, { orgId: from }).pipe(Effect.flip);
            const rules = yield* changes.exportRules(as, { orgId: from }).pipe(Effect.flip);
            for (const { reason } of [items, rules])
              assert.oneOf(reason, ["not_allowed", "not_found"]);
          });
        yield* refused([{ personId: member, orgId: from }]);
        yield* refused([{ personId: ownerInto, orgId: into }]);
        yield* sql`UPDATE avalon_people SET removed_at = ${NOW} WHERE person_id = ${coOwner}`;
        yield* refused([{ personId: coOwner, orgId: from }]);

        // A key in the rules: only the notice is written, counted and named.
        const keyed = yield* blobs.put(
          new TextEncoder().encode("Quote in INR.\ntoken ghp_INVENTED" + "X".repeat(28) + "\n"),
        );
        yield* sql`UPDATE avalon_memory_slots SET sha256 = ${keyed.sha256}, bytes = ${keyed.bytes}
          WHERE org_id = ${from} AND scope_id = ${AVALON_SCOPE_COMPANY} AND path = 'rules.md'`;
        const zip = yield* unzip(
          Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
        );
        assert.strictEqual(
          zip.get("standing-rules.md")!.toString(),
          "Redacted: these rules looked like they held a password or key. Open them in Settings.\n",
        );
        assert.include(zip.get("README.txt")!.toString(), "Redacted: 3 of these");
        assert.include(zip.get("MISSING.txt")!.toString(), "standing-rules");
        for (const [, body] of zip) assert.notInclude(body.toString(), "ghp_");
      }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "holds every list of each Space, its changes and notes, and says what is put away",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        yield* org(from, "Invented Studio", owner);
        yield* org(into, "Elsewhere", ownerInto);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${coOwner}, ${from}, 'co', 'Meera', ${at}, 'co_owner'),
          (${member}, ${from}, 'member', 'Zoya', ${at}, 'member')`;
        yield* ensureNotesSchema();
        yield* publishJobs(into, ownerInto);
        yield* addJob(into, ownerInto, { what: CANARY, holder: ownerInto });
        const store = yield* SpaceRecords.SpaceRecords;
        const publish = (version: number, body: string, checkId: string) =>
          Effect.gen(function* () {
            const { definition } = yield* store.company(from);
            const sources = [
              { space: "shop", version, body },
              // Asleep from its first day, so nobody has met it.
              {
                space: "loft",
                version: 1,
                body: SHOP.replaceAll("shop", "loft")
                  .replaceAll("buyers", "tenants")
                  .replaceAll("orders", "stays")
                  .replace("Shop / floor", "Loft"),
              },
              {
                space: "attic",
                version,
                body: SHOP.replaceAll("shop", "attic")
                  .replaceAll("buyers", "guests")
                  .replaceAll("orders", "visits")
                  .replace("Shop / floor", "Attic"),
              },
            ];
            const out = yield* store.publish(from, {
              sources: checkId === "away" ? sources.slice(0, 2) : sources,
              over: definition,
              checkId,
              by: owner,
              ...(checkId === "away"
                ? { why: "Attic isn't used" }
                : { notes: [{ did: "asleep", space: "loft" }] }),
            });
            assert.isTrue(out.ok, JSON.stringify(out));
          });
        yield* publish(1, SHOP, "first");
        yield* store.setRoles(from, {
          space: "shop",
          person: member,
          roles: ["seller"],
          by: owner,
        });
        const act = (requestId: string, commands: Parameters<typeof store.act>[2]["commands"]) =>
          store
            .act(from, { id: owner, owner: true, roles: [] }, { requestId, via: "test", commands })
            .pipe(
              Effect.map((out) => {
                assert.isTrue("ok" in out, JSON.stringify(out));
                return "ok" in out ? out.wrote.map((one) => one.id) : [];
              }),
            );
        const [buyer] = yield* act("r1", [
          { do: "add", kind: "buyers", with: { name: "Invented Acme" } },
        ]);
        const [order] = yield* act("r2", [
          {
            do: "add",
            kind: "orders",
            with: {
              what: "=Desk lamps",
              buyer: buyer!,
              held_by: member,
              amount: { minor: 6123450, currency: "INR" },
              note: "Two boxes",
            },
          },
        ]);
        // More than one page of them.
        yield* act(
          "r3",
          Array.from({ length: 230 }, (_, i) => ({
            do: "add" as const,
            kind: "orders",
            with: { what: `Order ${i}`, note: "" },
          })),
        );
        yield* act("r4", [
          { do: "edit", id: order!, with: { note: "login ghp_INVENTED" + "X".repeat(28) } },
        ]);
        yield* act("r5", [{ do: "edit", id: order!, with: { note: "Three boxes" } }]);
        yield* act("r6", [{ do: "move", id: order!, by: "send" }]);
        yield* act("r7", [{ do: "add", kind: "guests", with: { name: "Old guest" } }]);
        yield* publish(2, SHOP, "away");
        const file = {
          type: "image",
          id: ATTACHMENT,
          name: "lamp / side.png",
          mimeType: "image/png",
          sizeBytes: 8,
        };
        yield* sql`INSERT INTO avalon_engine_record_notes (org_id, note_id, record_id, seq, author_kind,
          author_id, body, files_json, request_hash, created_at, removed_at)
        VALUES (${from}, 'n1', ${order!}, 1, 'person', ${member}, 'Sent it over',
            ${JSON.stringify([file])}, 'h1', ${NOW}, NULL),
          (${from}, 'n2', ${order!}, 2, 'person', ${member}, ${CANARY}, '[]', 'h2', ${NOW}, ${NOW}),
          (${into}, 'n3', 'jobs:1', 1, 'person', ${ownerInto}, ${CANARY}, '[]', 'h3', ${NOW}, NULL)`;
        const { attachmentsDir } = yield* ServerConfig.ServerConfig;
        NodeFS.mkdirSync(attachmentsDir, { recursive: true });
        NodeFS.writeFileSync(NodePath.join(attachmentsDir, `${ATTACHMENT}.png`), "invented png");

        const zip = yield* unzip(yield* download(from, coOwner));
        assert.deepStrictEqual(
          [...zip.keys()].filter((name) => name.startsWith("Spaces/")),
          ["Spaces/Shop floor/Buyers.csv", "Spaces/Shop floor/Orders.csv"],
        );
        const orders = zip.get("Spaces/Shop floor/Orders.csv")!.toString().trimEnd().split("\r\n");
        assert.lengthOf(orders, 232);
        assert.lengthOf(new Set(orders), 232);
        assert.strictEqual(orders[0], "Id,What,Stage,Buyer,Held by,Amount (INR),Note");
        // Nothing a spreadsheet would run as a formula.
        assert.include(
          orders,
          `${order},'=Desk lamps,Sent,Invented Acme,Zoya,61234.50,Three boxes`,
        );
        assert.include(
          zip.get("Spaces/Shop floor/Buyers.csv")!.toString(),
          `${buyer},Invented Acme`,
        );

        const changes = linesOf(zip, "record-changes.jsonl").filter((one) => one.record === order);
        assert.deepStrictEqual(
          changes.map((one) => [one.did, one.by, one.at]),
          [
            ["add", "Owner", "2026-11-12T06:00:00.000Z"],
            ["move", "Owner", "2026-11-12T06:00:00.000Z"],
          ],
        );
        assert.deepInclude(changes[0].became, {
          buyer: "Invented Acme",
          held_by: "Zoya",
          amount: "61234.50 INR",
        });
        assert.deepInclude(changes[1], { was: { stage: "Open" }, became: { stage: "Sent" } });
        assert.include(
          zip.get("MISSING.txt")!.toString(),
          "record-changes  2 items did not pass the secret check",
        );
        const kept = `files/${order!.replace(":", " ")}/${ATTACHMENT.slice(-6)} lamp side.png`;
        assert.deepStrictEqual(linesOf(zip, "record-notes.jsonl"), [
          {
            record: order,
            title: "=Desk lamps",
            at: "2026-11-12T06:00:00.000Z",
            by: "Zoya",
            text: "Sent it over",
            files: [kept],
          },
        ]);
        assert.strictEqual(zip.get(kept)!.toString(), "invented png");

        const spaces = linesOf(zip, "spaces.jsonl");
        assert.deepStrictEqual(spaces.map((one) => [one.name, one.state, one.version]).toSorted(), [
          ["Attic", "archived", 1],
          ["Shop / floor", "live", 2],
        ]);
        const shop = spaces.find((one) => one.space === "shop");
        assert.deepStrictEqual(shop.roles, [
          { person: "Zoya", role: "seller", since: "2026-11-12T06:00:00.000Z" },
        ]);
        assert.deepStrictEqual(
          shop.versions.map((one: { version: number; by: string }) => [one.version, one.by]),
          [
            [2, "Owner"],
            [1, "Owner"],
          ],
        );
        assert.strictEqual(shop.definition, SHOP);
        assert.include(zip.get("spaces.txt")!.toString(), "# Attic (archived, version 1)");
        assert.include(zip.get("README.txt")!.toString(), "An archived Space is only here");
        for (const [path, body] of zip) {
          assert.notInclude(path + body.toString(), CANARY);
          assert.notMatch(path + body.toString(), /\bloft\b/i);
          assert.notInclude(body.toString(), "ghp_");
        }
      }).pipe(Effect.provide(layer)),
  );
  it.effect("publishing another Space during the ZIP preserves later CSVs and record history", () =>
    Effect.gen(function* () {
      yield* org(from, "Invented Studio", owner);
      yield* publishJobs(from, owner);
      const store = yield* SpaceRecords.SpaceRecords;
      const jobs = yield* store.company(from);
      const sources = [...jobs.sources, { space: "shop", version: 1, body: SHOP }];
      const live = yield* store.publish(from, {
        sources,
        over: jobs.definition,
        checkId: "shop",
        by: owner,
      });
      if (!live.ok) throw new Error(live.say);
      const added = yield* store.act(
        from,
        { id: owner, owner: true, roles: [] },
        {
          requestId: "order",
          via: "test",
          commands: [{ do: "add", kind: "orders", with: { what: "Desk lamps" } }],
        },
      );
      if (!("ok" in added)) throw new Error(JSON.stringify(added));
      const stream = yield* exportZip(from, owner);
      let published = false;
      const bytes = yield* stream.pipe(
        Stream.tap((chunk) =>
          Effect.gen(function* () {
            if (published || !Buffer.from(chunk).includes("Spaces/Shop floor/Buyers.csv")) return;
            const next = yield* store.publish(from, {
              sources: sources.map((one) => (one.space === "jobs" ? { ...one, version: 2 } : one)),
              over: live.definition,
              checkId: "change-jobs",
              by: owner,
            });
            assert.isTrue(next.ok);
            published = true;
          }),
        ),
        Stream.runCollect,
      );
      assert.isTrue(published);
      const zip = yield* unzip(Buffer.concat(bytes));
      assert.include(zip.get("Spaces/Shop floor/Orders.csv")!.toString(), "Desk lamps");
      assert.include(zip.get("record-changes.jsonl")!.toString(), added.wrote[0]!.id);
      assert.notInclude(zip.get("MISSING.txt")?.toString() ?? "", "could not finish reading");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("is for owners alone, names what is missing, and holds no secret", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* org(from, "Invented Studio", owner);
      yield* org(into, "Invented Studio Again", ownerInto);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${coOwner}, ${from}, 'co', 'Meera', ${at}, 'co_owner'),
          (${member}, ${from}, 'member', 'Zoya', ${at}, 'member')`;
      yield* sql`UPDATE avalon_people SET role_tags_json = '["design"]', skills = 'Print',
        github_login = ${CANARY}, github_login_pending = ${CANARY}, sees_clients = 1, time_zone = 'Europe/Paris'
        WHERE org_id = ${from} AND person_id = ${member}`;
      yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES (${CANARY}, ${from}, ${member}, ${at})`;
      yield* sql`INSERT INTO avalon_tasks_keys (session_id, org_id, person_id, label, created_at, expires_at)
        VALUES (${CANARY}, ${from}, ${member}, ${CANARY}, ${NOW}, ${NOW + 1000})`;
      yield* sql`INSERT INTO auth_pairing_links (id, credential, method, scopes, subject, created_at, expires_at)
        VALUES ('test-link', ${CANARY}, 'pairing', '[]', ${member}, ${at}, ${at})`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, direct_key, last_seq, created_at)
        VALUES ('private', ${from}, 'direct', ${CANARY}, ${CANARY}, 0, ${at})`;
      // A doc with a picture in it, kept as the host keeps both.
      yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id, created_by_kind, origin_key, created_at, updated_at, category)
        VALUES (${from}, 'doc1', 'D-1', 'Brand guide', 'person', ${owner}, 'person', 'test:doc1', ${NOW}, ${NOW}, 'reference')`;
      yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body, title, kind,
          summary, operations_json, actor_kind, via, origin_key, created_at)
        VALUES (${from}, 'doc1', 1, 'Old words.', 'Brand guide', 'created', '', '[]', 'person',
          'owner', 'test:v1', ${NOW}), (${from}, 'doc1', 2, ${`Use the blue. ${STORED_ID.file}x`}, 'Brand guide',
          'edited', '', '[]', 'person', 'owner', 'test:v2', ${NOW})`;
      // Beside it, a picture gone from disk and one that can't be read: the zip says so.
      yield* sql`INSERT INTO avalon_doc_files (org_id, record_id, attachment_id, created_at)
        VALUES (${from}, 'doc1', ${ATTACHMENT}, ${NOW}), (${from}, 'doc1', ${GONE}, ${NOW}),
          (${from}, 'doc1', ${UNREADABLE}, ${NOW})`;
      const { attachmentsDir } = yield* ServerConfig.ServerConfig;
      NodeFS.mkdirSync(attachmentsDir, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(attachmentsDir, `${ATTACHMENT}.png`), "invented png");
      NodeFS.mkdirSync(NodePath.join(attachmentsDir, `${UNREADABLE}.png`));

      // Secrets the host keeps beside the company's records.
      yield* sql`INSERT INTO avalon_push_devices (org_id, token, person_id, platform, aps_environment,
          session_id, created_at, updated_at)
        VALUES (${from}, ${CANARY}, ${owner}, 'ios', 'development', ${`s-${CANARY}`}, ${NOW}, ${NOW})`;
      yield* sql`INSERT INTO avalon_company_profile (org_id, profile_json, rev, updated_at,
          updated_by_kind, updated_by_id)
        VALUES (${from}, ${JSON.stringify({ bankAccount: CANARY })}, 1, ${NOW}, 'person', ${owner})`;

      const signer = yield* PayloadSigner.fromSecret(new Uint8Array(32).fill(5));
      const as = (personId: AvalonPersonId) => [{ _tag: "person" as const, orgId: from, personId }];
      const reader = "co-owner-session";
      const link = yield* exportLink(as(coOwner), reader, signer, { orgId: from });
      const token = link.url.split("/").at(-2)!;
      // A company with no usable name still downloads under Avalon Flow's name, not the old one.
      const [named] = yield* sql<{
        name: string;
      }>`SELECT name FROM avalon_orgs WHERE org_id = ${from}`;
      yield* sql`UPDATE avalon_orgs SET name = '***' WHERE org_id = ${from}`;
      const unnamed = yield* exportLink(as(coOwner), reader, signer, { orgId: from });
      assert.match(unnamed.fileName, /^avalon-flow-\d{4}-\d{2}-\d{2}\.zip$/);
      assert.include(unnamed.url, `/${unnamed.fileName}`);
      yield* sql`UPDATE avalon_orgs SET name = ${named!.name} WHERE org_id = ${from}`;
      assert.include(Option.getOrThrow(yield* readExportToken(token, signer)), {
        orgId: from,
        reader,
      });
      for (const refused of [
        yield* exportLink(as(ownerInto), "other-session", signer, { orgId: from }).pipe(
          Effect.flip,
        ),
        yield* exportLink(as(member), "member-session", signer, { orgId: from }).pipe(Effect.flip),
        yield* exportZip(from, member).pipe(Effect.flip),
        yield* exportZip(from, ownerInto).pipe(Effect.flip),
      ])
        assert.strictEqual(refused.reason, "not_allowed");
      yield* sql`UPDATE avalon_people SET removed_at = ${NOW} WHERE person_id = ${coOwner}`;
      assert.strictEqual(
        (yield* exportLink(as(coOwner), reader, signer, { orgId: from }).pipe(Effect.flip)).reason,
        "not_allowed",
      );
      assert.strictEqual((yield* exportZip(from, coOwner).pipe(Effect.flip)).reason, "not_allowed");
      yield* sql`UPDATE avalon_people SET removed_at = NULL WHERE person_id = ${coOwner}`;
      // An already-issued link cannot download after a demotion.
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE org_id = ${from} AND person_id = ${coOwner}`;
      assert.strictEqual((yield* exportZip(from, coOwner).pipe(Effect.flip)).reason, "not_allowed");
      yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE org_id = ${from} AND person_id = ${coOwner}`;

      const bytes = yield* download(from, coOwner);
      const zip = yield* unzip(bytes);
      assert.strictEqual(
        zip.get("docs/history/D-1 v1 Brand guide.md")!.toString().split("\n").at(-2),
        "Old words.",
      );
      assert.include(zip.get("README.txt")!.toString(), "docs/history/");
      for (const [, body] of zip) assert.notInclude(body.toString(), "ghp_");
      assert.deepStrictEqual(
        [...zip.keys()],
        [
          "README.txt",
          "people.jsonl",
          "chats.jsonl",
          "chats.txt",
          "memory.jsonl",
          "spaces.jsonl",
          "spaces.txt",
          "schedules.jsonl",
          "schedules.txt",
          "agents.jsonl",
          "agents.txt",
          "company.json",
          "record-changes.jsonl",
          "record-notes.jsonl",
          "record-notes.txt",
          "settings.jsonl",
          "settings.txt",
          "connections.jsonl",
          "connections.txt",
          "mail-rules.jsonl",
          "mail-rules.txt",
          "file-history.jsonl",
          "file-history.txt",
          "docs/D-1 Brand guide.md",
          "docs/history/D-1 v1 Brand guide.md",
          `docs/D-1/${ATTACHMENT}.png`,
          `docs/D-1/${UNREADABLE}.png`,
          "MISSING.txt",
        ],
      );
      assert.strictEqual(
        zip.get("MISSING.txt")!.toString(),
        "These files belong in this export but aren't fully in it:\n\n" +
          `docs/D-1/${GONE}  not found on this computer\n` +
          `docs/D-1/${UNREADABLE}.png  couldn't be read; the copy here is cut short\n`,
      );
      const people = zip
        .get("people.jsonl")!
        .toString()
        .trimEnd()
        .split("\n")
        .map((row) => JSON.parse(row));
      assert.deepStrictEqual(
        people.map(({ personId, access }) => [personId, access]),
        [
          [coOwner, "co_owner"],
          [owner, "owner"],
          [member, "member"],
        ],
      );
      assert.deepStrictEqual(people[2], {
        personId: member,
        handle: "member",
        displayName: "Zoya",
        createdAt: at,
        access: "member",
        roleTags: ["design"],
        skills: "Print",
        timeZone: "Europe/Paris",
        seesClients: true,
        seesDocs: false,
        seesMoney: false,
      });
      assert.notInclude(bytes.toString("latin1"), ownerInto);
      for (const [, body] of zip) assert.notInclude(body.toString(), ownerInto);
      assert.strictEqual(
        zip.get("docs/D-1 Brand guide.md")!.toString(),
        `# Brand guide\n\nUse the blue. ${STORED_ID.file}x\n`,
      );
      assert.strictEqual(zip.get(`docs/D-1/${ATTACHMENT}.png`)!.toString(), "invented png");
      // What it holds and leaves out reads the same in the zip, in Settings and in the user guide.
      const guide = NodeFS.readFileSync(
        NodePath.resolve(import.meta.dirname, "../../../../../docs/user/avalon.md"),
        "utf8",
      ).replace(/\s+/g, " ");
      for (const words of [AVALON_EXPORT_HOLDS, AVALON_EXPORT_LEAVES]) {
        assert.include(zip.get("README.txt")!.toString(), words);
        assert.include(guide, words);
      }
      for (const file of ["memory.jsonl", "Spaces/"])
        assert.include(zip.get("README.txt")!.toString(), file);
      // No rules saved here, so no file and no line for one.
      assert.notInclude(zip.get("README.txt")!.toString(), "standing-rules.md");

      // Nothing kept outside the company's records leaves: no token, key, session or invite.
      assert.notInclude(bytes.toString("latin1"), CANARY);
      for (const [, body] of zip) assert.notInclude(body.toString(), CANARY);
      assert.deepStrictEqual(EXPORT_READS, [
        "avalon_orgs",
        "avalon_engine_spaces",
        "avalon_engine_versions",
        "avalon_engine_changes",
        "avalon_engine_roles",
        "avalon_engine_record_notes",
        "avalon_docs",
        "avalon_doc_sequences",
        "avalon_doc_links",
        "avalon_doc_changes",
        "avalon_doc_comments",
        "avalon_doc_comment_files",
        "avalon_doc_looks",
        "avalon_doc_versions",
        "avalon_doc_files",
        "avalon_people",
        "avalon_handovers",
        "avalon_agents",
        "avalon_chats",
        "avalon_chat_members",
        "avalon_messages",
        "avalon_message_attachments",
        "avalon_files",
        "avalon_file_copies",
        "avalon_leads",
        "avalon_company_profile",
        "avalon_schedules",
        "avalon_scheduled_memory",
        "avalon_trigger_settings",
        "avalon_company_settings",
        "avalon_budget_limits",
        "avalon_agent_defaults",
        "avalon_agent_instructions",
        "avalon_team_agents",
        "avalon_team_memory",
        "avalon_visual_hosts",
        "avalon_visual_seal",
        "avalon_reach_limits",
        "avalon_connections",
        "avalon_connection_tools",
        "avalon_github_watch",
        "avalon_github_repo_prefs",
        "avalon_github_branch_guards",
        "avalon_mail_rules",
        "avalon_bill_senders",
        "avalon_file_changes",
      ]);

      const privateMail = {
        source: { kind: "mail", from: null, date: null, untrusted: true, privateTo: owner },
        attachmentId: ATTACHMENT,
        name: "Owner's mail.png",
        mimeType: "image/png",
        bytes: 12,
        sha256: "fixture",
        pages: null,
        recipe: null,
        inputsHash: "fixture",
        workerId: "fixture",
        number: null,
        draft: false,
      };
      yield* sql`UPDATE avalon_doc_versions SET file_json = ${JSON.stringify(privateMail)}
        WHERE org_id = ${from} AND record_id = 'doc1' AND version = 2`;
      yield* sql`INSERT INTO avalon_files (org_id,file_id,serial,kind,parent_id,name,name_key,disk_name,disk_key,
          record_id,doc_version,created_at,changed_at,changed_by_kind)
          VALUES (${from}, 'root', 1, 'folder', NULL, '', '', '', '', NULL, NULL, ${NOW}, ${NOW}, 'system'),
            (${from}, 'mail', 2, 'file', 'root', 'Mail.txt', 'mail.txt', 'Mail.txt', 'mail.txt',
              'doc1', 2, ${NOW}, ${NOW}, 'system')`;
      const mail = "Company Files/Mail.txt";
      assert.isTrue((yield* unzip(yield* download(from, owner))).has(mail));
      assert.isFalse((yield* unzip(yield* download(from, coOwner))).has(mail));
      const memberFile = `docs/D-1/${ATTACHMENT}.png`;
      assert.isTrue((yield* unzip(yield* download(from, owner))).has(memberFile));
      assert.isFalse((yield* unzip(yield* download(from, coOwner))).has(memberFile));
      // Nor does that doc's history: one version was filed from the owner's own mail.
      const earlier = (zip: Map<string, Buffer>) =>
        [...zip.keys()].filter((name) => name.startsWith("docs/history/D-1 "));
      assert.deepStrictEqual(earlier(yield* unzip(yield* download(from, owner))), [
        "docs/history/D-1 v1 Brand guide.md",
      ]);
      assert.deepStrictEqual(earlier(yield* unzip(yield* download(from, coOwner))), []);
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "exports company settings, mail rules, connections without secrets and file undo history",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        yield* org(from, "Invented Studio", owner);
        yield* org(into, "Other Company", ownerInto);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES (${coOwner}, ${from}, 'co', 'Meera', ${at}, 'co_owner'),
            (${member}, ${from}, 'mate', 'Zoya', ${at}, 'member')`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES ('chief', ${from}, 'Chief', 'lead', ${owner}, ${at}),
            ('ops', ${from}, 'Ops', 'lead', ${owner}, ${at})`;
        yield* sql`INSERT INTO avalon_team_agents (org_id, agent_id, set_by, set_at)
          VALUES (${from}, 'chief', ${owner}, ${NOW})`;
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
          VALUES (${from}, ${member}, 'books', '', ${owner}, ${NOW}),
            (${from}, ${member}, 'mailbox', 'conn-mail', ${owner}, ${NOW}),
            (${from}, ${member}, 'mailbox', 'conn-removed', ${owner}, ${NOW})`;
        // Owner's own agent instructions appear (unless secret-screened); Meera's stay out.
        yield* sql`INSERT INTO avalon_agent_instructions (org_id, agent_id, person_id, body, updated_at)
          VALUES (${from}, 'chief', ${owner}, 'Keep morning briefs under five bullets.', ${NOW}),
            (${from}, 'ops', ${owner}, ${"Use token ghp_INVENTED" + "I".repeat(28)}, ${NOW}),
            (${from}, 'chief', ${coOwner}, ${`Meera private instruction ${CANARY}`}, ${NOW})`;

        // 1. The time zone and reach limits, which company.json says; quiet hours, company settings,
        //    agent defaults and visual hosts, which the settings files do.
        yield* sql`UPDATE avalon_trigger_settings
          SET time_zone = 'Europe/Berlin', quiet_hours_json = '{"from":"21:30","to":"07:30"}'
          WHERE org_id = ${from}`;
        yield* sql`INSERT INTO avalon_company_settings (org_id, settings_json, rev)
          VALUES (${from}, '{"planWarnAtPercent":85,"dailyLimitWarnAtPercent":"off","milestoneLinking":"automatic","scheduledRunOwnerDailyCap":40,"extraSecret":"INVENTED-settings-extra"}', 2)`;
        yield* sql`INSERT INTO avalon_budget_limits (org_id, limits_json)
          VALUES (${from}, '{"leadUnits":500000,"workerUnits":null,"teammateUnits":100000,"extraSecret":"INVENTED-limits-extra"}')`;
        yield* sql`INSERT INTO avalon_agent_defaults (org_id, models_json, scout_model_json)
          VALUES (${from}, '{"instanceId":"claudeAgent","model":"invented-default","extraSecret":"INVENTED-models-extra"}', '{"instanceId":"claudeAgent","model":"invented-scout"}')`;
        yield* sql`INSERT INTO avalon_visual_hosts (org_id, host, added_by, created_at)
          VALUES (${from}, 'charts.invented.example', ${owner}, ${NOW}),
            (${from}, 'bad.invented.example?token=INVENTED-host-query', ${owner}, ${NOW}),
            (${from}, 'user:INVENTED-host-pass@bad.invented.example', ${owner}, ${NOW})`;
        yield* sql`INSERT INTO avalon_visual_seal (org_id, sealed_at, sealed_by)
          VALUES (${from}, ${NOW}, ${owner})`;
        yield* sql`INSERT INTO avalon_reach_limits (limit_id, org_id, one_kind, one_id, other_kind, other_id, set_by_person_id, set_at)
          VALUES ('rl1', ${from}, 'agent', 'chief', 'person', ${member}, ${owner}, ${NOW})`;

        // 2. Connections (without secrets): company MCP/mail, teammate mailbox metadata, GitHub.
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url, url_host,
            auth, auth_header, reach, state, account_label, note, send_as_json, instructions_text,
            created_at, updated_at, last_ok_at)
          VALUES (${from}, 'conn-mail', 'google', 'Billing Gmail', 'builtin', NULL, 'gmail.googleapis.com',
            'oauth', NULL, 'open', 'active', 'billing@invented.example', 'Company billing mailbox',
            '[{"address":"billing@invented.example","name":"Studio Billing","isDefault":true,"extraSecret":"INVENTED-sendas-extra"}]', NULL,
            ${NOW}, ${NOW}, ${NOW}),
          (${from}, 'conn-mcp', NULL, 'Inventory MCP', 'remote', ${`https://api.invented.example/mcp?token=${CANARY}`},
            'api.invented.example', 'key', ${`X-Secret-${CANARY}`}, 'closed', 'active', NULL, 'Stock lookup',
            NULL, ${`Outside instructions ${CANARY}`}, ${NOW}, ${NOW}, ${NOW}),
          (${from}, 'conn-secret-note', NULL, 'Leaky Note MCP', 'remote', 'https://safe.invented.example/mcp',
            'safe.invented.example', 'none', NULL, 'closed', 'active', NULL,
            ${"note with ghp_INVENTED" + "C".repeat(28)}, NULL, NULL, ${NOW}, ${NOW}, NULL),
          (${from}, 'conn-removed', NULL, ${`Removed ${CANARY}`}, 'remote', NULL, 'gone.invented.example',
            'none', NULL, 'closed', 'active', NULL, NULL, NULL, NULL, ${NOW}, ${NOW}, NULL)`;
        yield* sql`UPDATE avalon_connections SET removed_at = ${NOW} WHERE org_id = ${from} AND connection_id = 'conn-removed'`;
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url, url_host,
            auth, reach, state, account_label, note, person_id, created_at, updated_at)
          VALUES (${from}, 'conn-meera', 'google', 'Meera Mail', 'builtin', NULL, 'gmail.googleapis.com',
            'oauth', 'closed', 'active', 'meera@invented.example', ${`Private note ${CANARY}`}, ${coOwner}, ${NOW}, ${NOW})`;
        yield* sql`INSERT INTO avalon_connection_tools (org_id, connection_id, tool_name, definition_json,
            pin_digest, mode, suggested_mode, open_world, first_seen_at)
          VALUES (${from}, 'conn-mcp', 'list_items', '{"name":"list_items","inputSchema":{"type":"object","properties":{"key":{"type":"string","default":"INVENTED-tool-default"}}}}', 'dig1', 'read', 'read', 0, ${NOW})`;
        yield* sql`INSERT INTO avalon_github_watch (org_id, login, started_at, next_at, since_at, repos_json)
          VALUES (${from}, 'invented-owner', ${NOW}, ${NOW}, ${NOW},
            '[{"repo":"invented-org/app","fork":false,"branch":"main","extraSecret":"INVENTED-repo-extra"}]')`;
        yield* sql`INSERT INTO avalon_github_repo_prefs (org_id, repo, watched, mentions, updated_at)
          VALUES (${from}, 'invented-org/app', 1, 1, ${NOW})`;
        yield* sql`INSERT INTO avalon_github_branch_guards (org_id, repo, branch, state, by_avalon, checked_at)
          VALUES (${from}, 'invented-org/app', 'main', 'protected', 1, ${NOW})`;

        // 3. Mail rules & trusted billing senders.
        const matchOk = JSON.stringify({
          from: "vendor@invented.example",
          extraSecret: "INVENTED-match-extra",
        });
        const whatOk = "Log new utility bills as expenses.";
        const whatSecret = "Forward with ghp_INVENTED" + "M".repeat(28);
        yield* sql`INSERT INTO avalon_mail_rules (org_id, rule_id, connection_id, match_json, what,
            agent_id, chat_id, said_by, source_event, content_sha256, state, paused_why,
            monthly_cap, fired, created_at, updated_at)
          VALUES (${from}, 'rule-ok', 'conn-mail', ${matchOk}, ${whatOk}, 'chief', 'desk', ${owner},
            ${`ev-${CANARY}`}, ${sha256Hex(matchOk + whatOk)}, 'paused', 'person', 25, 2, ${NOW}, ${NOW}),
          (${from}, 'rule-secret', 'conn-mail', ${matchOk}, ${whatSecret}, 'chief', 'desk', ${owner},
            'ev2', ${sha256Hex(matchOk + whatSecret)}, 'on', NULL, 10, 0, ${NOW}, ${NOW}),
          (${from}, 'rule-gone', 'conn-mail', ${matchOk}, ${`Gone ${CANARY}`}, 'chief', 'desk', ${owner},
            'ev3', ${sha256Hex(matchOk + `Gone ${CANARY}`)}, 'removed', NULL, 10, 0, ${NOW}, ${NOW})`;
        yield* sql`INSERT INTO avalon_bill_senders (org_id, address, name, state, seen_count, decided_by_person_id, decided_at, created_at)
          VALUES (${from}, 'invoices@cloud.invented.example', 'Invented Cloud', 'approved', 4, ${owner}, ${NOW}, ${NOW}),
            (${from}, 'removed@cloud.invented.example', ${CANARY}, 'removed', 1, ${owner}, ${NOW}, ${NOW})`;
        // 4. Files undo / activity history: visible file change appears, another person's private mail file change stays out.
        yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id, created_by_kind, origin_key, created_at, updated_at, category)
        VALUES (${from}, 'priv-mail-doc', 'D-50', 'Meera private mail', 'person', ${coOwner}, 'person', 'test:priv-mail', ${NOW}, ${NOW}, 'reference')`;
        const meeraPrivateMail = {
          source: { kind: "mail", from: null, date: null, untrusted: true, privateTo: coOwner },
          attachmentId: ATTACHMENT,
          name: "MeeraMail.pdf",
          mimeType: "application/pdf",
          bytes: 12,
          sha256: "fixture",
          pages: null,
          recipe: null,
          inputsHash: "fixture",
          workerId: "fixture",
          number: null,
          draft: false,
        };
        yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body, title, kind,
            summary, operations_json, actor_kind, via, origin_key, file_json, created_at)
          VALUES (${from}, 'priv-mail-doc', 1, '', 'Meera private mail', 'created', '', '[]',
            'person', 'owner', 'test:priv-mail:1', ${JSON.stringify(meeraPrivateMail)}, ${NOW})`;
        yield* sql`INSERT INTO avalon_files (org_id, file_id, serial, kind, parent_id, name, name_key,
            disk_name, disk_key, record_id, doc_version, created_at, changed_at, changed_by_kind)
          VALUES (${from}, 'f-root', 1, 'folder', NULL, '', '', '', '', NULL, NULL, ${NOW}, ${NOW}, 'system'),
            (${from}, 'f-pub', 2, 'file', 'f-root', 'Roadmap.pdf', 'roadmap.pdf', 'Roadmap.pdf', 'roadmap.pdf',
              NULL, NULL, ${NOW}, ${NOW}, 'person'),
            (${from}, 'f-secret', 3, 'file', 'f-root', ${"Key ghp_INVENTED" + "F".repeat(28)}, 'key-secret',
              'key-secret', 'key-secret', NULL, NULL, ${NOW}, ${NOW}, 'person'),
            (${from}, 'f-priv', 4, 'file', 'f-root', ${`MeeraPrivate ${CANARY}`}, 'meera-private',
              'meera-private', 'meera-private', 'priv-mail-doc', 1, ${NOW}, ${NOW}, 'person')`;
        yield* sql`INSERT INTO avalon_file_changes (org_id, batch_id, file_id, op, actor_kind, actor_id,
            to_parent, to_name, undone_in, at)
          VALUES (${from}, 'batch-1', 'f-pub', 'make', 'person', ${owner}, 'f-root', 'Roadmap.pdf', 'batch-undo', ${NOW - 500}),
            (${from}, 'batch-2', 'f-secret', 'make', 'person', ${owner}, 'f-root', ${"Key ghp_INVENTED" + "F".repeat(28)}, NULL, ${NOW - 200}),
            (${from}, 'batch-3', 'f-priv', 'make', 'person', ${coOwner}, 'f-root', ${`MeeraPrivate ${CANARY}`}, NULL, ${NOW - 100})`;

        // Member is still refused.
        assert.strictEqual(
          (yield* exportZip(from, member).pipe(Effect.flip)).reason,
          "not_allowed",
        );

        const zip = yield* unzip(
          Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
        );

        // Settings
        for (const ext of ["jsonl", "txt"]) {
          const settings = zip.get("settings." + ext)!.toString();
          assert.include(settings, "21:30");
          assert.include(settings, "automatic");
          assert.include(settings, "invented-default");
          assert.include(settings, "Keep morning briefs under five bullets.");
          assert.include(settings, "charts.invented.example");
        }
        const company = zip.get("company.json")!.toString();
        for (const said of ['"time_zone": "Europe/Berlin"', '"inventory-mcp": {'])
          assert.include(company, said);
        assert.deepStrictEqual(readBack(company).kept_apart, { agents: { chief: ["mate"] } });
        assert.include(
          zip.get("MISSING.txt")!.toString(),
          "settings  1 item did not pass the secret check",
        );

        // People include active handovers (with company mailbox label, never removed mailbox or connection ID).
        const peopleRows = zip
          .get("people.jsonl")!
          .toString()
          .trimEnd()
          .split("\n")
          .map((row) => JSON.parse(row));
        const zoyaRow = peopleRows.find((row) => row.personId === member);
        assert.deepStrictEqual(zoyaRow.handovers, [
          { thing: "books", givenBy: "Owner", givenAt: "2026-11-12T06:00:00.000Z" },
          {
            thing: "mailbox",
            mailbox: "billing@invented.example",
            givenBy: "Owner",
            givenAt: "2026-11-12T06:00:00.000Z",
          },
        ]);
        assert.isUndefined(peopleRows.find((row) => row.personId === owner).handovers);
        assert.isUndefined(peopleRows.find((row) => row.personId === coOwner).handovers);
        assert.notInclude(zip.get("people.jsonl")!.toString(), "conn-mail");

        // Co-owner gets their own agent instructions and never the owner's.
        const coZip = yield* unzip(
          Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, coOwner))),
        );
        for (const ext of ["jsonl", "txt"]) {
          const coSettings = coZip.get("settings." + ext)!.toString();
          assert.include(coSettings, `Meera private instruction ${CANARY}`);
          assert.notInclude(coSettings, "Keep morning briefs under five bullets.");
        }

        // Connections
        for (const ext of ["jsonl", "txt"]) {
          const conns = zip.get("connections." + ext)!.toString();
          assert.include(conns, "Billing Gmail");
          assert.include(conns, "billing@invented.example");
          assert.include(conns, "Inventory MCP");
          assert.include(conns, "api.invented.example");
          assert.include(conns, "list_items");
          assert.include(conns, "meera@invented.example");
          assert.include(conns, "invented-owner");
          assert.include(conns, "invented-org/app");
          assert.notInclude(conns, "Leaky Note MCP");
        }
        assert.include(
          zip.get("MISSING.txt")!.toString(),
          "connections  1 item did not pass the secret check",
        );

        // Mail rules & trusted senders
        for (const ext of ["jsonl", "txt"]) {
          const mailRules = zip.get("mail-rules." + ext)!.toString();
          assert.include(mailRules, "Log new utility bills as expenses.");
          assert.include(mailRules, "paused");
          assert.include(mailRules, "invoices@cloud.invented.example");
          assert.notInclude(mailRules, "rule-secret");
          assert.notInclude(mailRules, "rule-gone");
        }
        assert.include(
          zip.get("MISSING.txt")!.toString(),
          "mail-rules  1 item did not pass the secret check",
        );

        // File undo / activity history: visible file change appears, Meera's private mail file change stays out.
        for (const ext of ["jsonl", "txt"]) {
          const fh = zip.get("file-history." + ext)!.toString();
          assert.include(fh, "Roadmap.pdf");
          assert.include(fh, "batch-undo");
        }
        assert.include(
          zip.get("MISSING.txt")!.toString(),
          "file-history  1 item did not pass the secret check",
        );

        // README names every new file and states mail rules and own services accurately.
        const readme = zip.get("README.txt")!.toString();
        for (const file of [
          "settings.txt and settings.jsonl",
          "connections.txt and connections.jsonl",
          "mail-rules.txt and mail-rules.jsonl",
          "file-history.txt and file-history.jsonl",
        ])
          assert.include(readme, file);
        assert.include(readme, "personal mailboxes, including your own, are left out");
        assert.include(readme, "teammates' own services by label and host");

        // Zero secrets, extra JSON keys, bad hosts, or private items of another person anywhere in the ZIP.
        for (const [, body] of zip) {
          const text = body.toString();
          assert.notInclude(text, CANARY);
          assert.notInclude(text, "ghp_");
          for (const planted of [
            "INVENTED-settings-extra",
            "INVENTED-limits-extra",
            "INVENTED-models-extra",
            "INVENTED-sendas-extra",
            "INVENTED-tool-default",
            "INVENTED-repo-extra",
            "INVENTED-match-extra",
            "INVENTED-host-query",
            "INVENTED-host-pass",
          ])
            assert.notInclude(text, planted);
        }
      }).pipe(Effect.provide(layer)),
  );
  it.effect("never writes to any avalon_* table, and omits own-service accounts", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* org(from, "Invented Studio", owner);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES (${coOwner}, ${from}, 'co', 'Meera', ${at}, 'co_owner')`;
      // File history exists, while the Files tree (root + starting folders) is not initialized yet.
      yield* sql`INSERT INTO avalon_file_changes (org_id, batch_id, file_id, op, actor_kind, actor_id,
            to_name, at)
          VALUES (${from}, 'orphan-batch', 'orphan-file', 'make', 'person', ${owner}, 'Orphan.txt', ${NOW})`;
      // Own key services for both owner and co-owner carry an account_label that must never export.
      yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url, url_host,
            auth, reach, state, account_label, person_id, created_at, updated_at)
          VALUES (${from}, 'own-svc-owner', 'sentry', 'Owner Sentry', 'remote',
              'https://sentry.invented.example/mcp', 'sentry.invented.example', 'key', 'closed', 'active',
              'INVENTED-owner-svc-acct', ${owner}, ${NOW}, ${NOW}),
            (${from}, 'own-svc-co', 'posthog', 'Meera PostHog', 'remote',
              'https://ph.invented.example/mcp', 'ph.invented.example', 'key', 'closed', 'active',
              'INVENTED-co-svc-acct', ${coOwner}, ${NOW}, ${NOW}),
            (${from}, 'own-mail-co', 'google', 'Meera Mail', 'builtin', NULL, 'gmail.googleapis.com',
              'oauth', 'closed', 'active', 'meera-mail@invented.example', ${coOwner}, ${NOW}, ${NOW})`;
      yield* ensureNotesSchema();
      yield* publishJobs(from, owner);
      yield* addJob(from, owner, { what: "Invented job", holder: coOwner });

      const snapshotTables = Effect.gen(function* () {
        const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_master
            WHERE type = 'table' AND name LIKE 'avalon_%' ORDER BY name`;
        const out: Record<string, { count: number; hash: string }> = {};
        for (const { name } of tables) {
          const rows = yield* sql<Record<string, unknown>>`SELECT * FROM ${sql.literal(name)}`;
          const sorted = rows.map((row) => JSON.stringify(row)).toSorted();
          out[name] = { count: rows.length, hash: sha256Hex(sorted.join("\n")) };
        }
        return out;
      });

      const before = yield* snapshotTables;
      const ownerZip = yield* unzip(
        Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
      );
      const coOwnerZip = yield* unzip(
        Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, coOwner))),
      );
      const after = yield* snapshotTables;

      // 1. Export must never mutate any avalon_* table.
      assert.deepStrictEqual(after, before);

      // 2. Own key services appear by label/host/keyed/state without account in both directions;
      //    mailbox rows still carry their account.
      for (const [zip, labelA, labelB] of [
        [ownerZip, "Owner Sentry", "Meera PostHog"],
        [coOwnerZip, "Owner Sentry", "Meera PostHog"],
      ] as const) {
        for (const ext of ["jsonl", "txt"]) {
          const conns = zip.get("connections." + ext)!.toString();
          assert.include(conns, labelA);
          assert.include(conns, labelB);
          assert.include(conns, "meera-mail@invented.example");
        }
        for (const [, body] of zip) {
          const text = body.toString();
          assert.notInclude(text, "INVENTED-owner-svc-acct");
          assert.notInclude(text, "INVENTED-co-svc-acct");
        }
      }
    }).pipe(Effect.provide(layer)),
  );
});
