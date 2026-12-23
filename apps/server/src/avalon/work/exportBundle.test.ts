// Loaded first: the chat and trigger modules import each other.
import * as Chat from "../chat/AvalonChatService.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as Numbers from "../numbers/AvalonNumbers.ts";
// oxlint-disable effecttsgo/node-builtin-import -- the test writes a doc's file where the host keeps attachments.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AVALON_SCOPE_COMPANY,
  avalonPrivateScopeId,
  avalonProjectScopeId,
  AvalonRecordId,
  AVALON_EXPORT_HOLDS,
  AVALON_EXPORT_LEAVES,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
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
import { describeImport } from "../cli/importCommand.ts";
import { make as makeHandovers, switchPlaces } from "../people/AvalonHandovers.ts";
import { EXPORT_READS, exportLink, exportZip, readExportToken } from "./exportBundle.ts";
import { sha256Hex } from "../shortHash.ts";
import { newCompanyProfileJson } from "./companyProfile.ts";
import * as AvalonImport from "./AvalonImport.ts";
import * as AvalonRecords from "./AvalonRecords.ts";
import * as CreditNotes from "../gendocs/creditNotes.ts";
import * as Numbering from "../gendocs/numbering.ts";
import * as Receipts from "../gendocs/receipts.ts";
import { outlook } from "./moneyAnswers.ts";
import { moneySummary } from "./moneyViews.ts";
import { presetList } from "./registers.ts";
import { AVALON_OWNER_LEVEL } from "./teamView.ts";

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

const layer = AvalonImport.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(AvalonRecords.layer, Scheduled.layer, Numbers.layer)),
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
        undo: () => Effect.die("read only"),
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

const header = {
  format: "avalon-import",
  version: 1,
  batch: "oldbooks",
  lists: [
    { list: "invoices", template: "invoices" },
    {
      list: "leave",
      name: "Leave",
      fields: [
        { label: "Covering", type: "person" },
        { label: "Visiting", type: "link", link: "clients" },
        { label: "Reason", type: "choice", choices: ["sick", "holiday"] },
      ],
      categories: ["half day"],
    },
  ],
};
const rows = [
  { client: { source: "c1", name: "Invented Acme", gstin: "29AAAAA0000A1Z5", terms: "30 days" } },
  { client: { source: "c2", name: "Invented Paper Co", kind: "vendor", state: "dropped" } },
  { project: { source: "p1", name: "Website", client: "c1", target: "2026-12-01" } },
  {
    entry: {
      source: "ct1",
      list: "contacts",
      title: "Invented Asha",
      client: "c1",
      fields: { role: "Finance", email: "asha@invented.example", phone: "+91 00000 00000" },
    },
  },
  {
    entry: {
      source: "t1",
      list: "work",
      title: "Send the welcome pack",
      state: "done",
      client: "c1",
      due: "2026-04-08",
      createdAt: "2026-04-05",
      closedAt: "2026-04-09",
    },
  },
  {
    entry: {
      source: "t2",
      list: "work",
      title: "Renew the domain",
      project: "p1",
      notes: "Two years this time.",
    },
  },
  {
    entry: {
      source: "i1",
      list: "invoices",
      title: "April retainer",
      state: "waiting",
      client: "c1",
      date: "2026-04-30",
      amount: "61234.50",
      number: "INV/2026-27/004",
      fields: { tax: { amount: "1100", currency: "INR" } },
      payments: [{ source: "pay1", amount: "1234.50", paidOn: "2026-05-20", note: "part" }],
    },
  },
  {
    entry: {
      source: "l1",
      list: "leave",
      title: "Off for the wedding",
      category: "half day",
      date: "2026-06-02",
      fields: { covering: "owner", visiting: "c1", reason: "holiday" },
    },
  },
];
const books = Stream.fromIterable([header, ...rows].map((one) => JSON.stringify(one)));
// Later books add a way to pay to the Expenses template, and an expense paid that way.
const cheque = [
  {
    ...header,
    batch: "cheques",
    lists: [
      { list: "expenses", template: "expenses" },
      { list: "expenses", fields: [{ label: "Paid with", type: "choice", choices: ["cheque"] }] },
    ],
  },
  {
    entry: {
      source: "e1",
      list: "expenses",
      title: "Printer paper",
      state: "done",
      date: "2026-05-04",
      amount: "-0.05",
      fields: { vendor: "Invented Paper Co", paidWith: "cheque" },
    },
  },
];
const chequeBooks = Stream.fromIterable(cheque.map((one) => JSON.stringify(one)));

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

/** What an org holds, as `avalon import` makes it again: owners and dates aside. */
const holdings = (orgId: AvalonOrgId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const records = yield* sql<{
      registerId: string;
      title: string;
      state: string;
      category: string | null;
      amountMinor: number | null;
      dueAt: number | null;
      dateAt: number | null;
      sensitive: number;
      notes: string;
      fieldsJson: string;
      party: string | null;
      project: string | null;
      createdAt: number;
      confirmed: number;
    }>`SELECT r.register_id AS "registerId", r.title, r.state, r.category, r.confirmed,
        r.amount_minor AS "amountMinor", r.due_at AS "dueAt", r.date_at AS "dateAt",
        r.sensitive, r.notes, r.fields_json AS "fieldsJson", p.title AS party,
        j.title AS project, r.created_at AS "createdAt"
      FROM avalon_records r LEFT JOIN avalon_records p ON p.org_id = r.org_id AND p.record_id = r.party_id
        LEFT JOIN avalon_records j ON j.org_id = r.org_id AND j.record_id = r.project_id
      WHERE r.org_id = ${orgId} AND r.register_id <> 'docs' ORDER BY r.register_id, r.title`;
    const payments = yield* sql`SELECT r.title, p.amount_minor AS "amountMinor", p.paid_on AS
        "paidOn", p.note FROM avalon_record_payments p JOIN avalon_records r ON r.org_id = p.org_id
        AND r.record_id = p.record_id WHERE p.org_id = ${orgId} ORDER BY r.title`;
    const numbers = yield* sql`SELECT number FROM avalon_issued_numbers WHERE org_id = ${orgId}`;
    const lists = yield* sql`SELECT register_id AS id, name, definition_json AS definition
      FROM avalon_registers WHERE org_id = ${orgId} AND built_in = 0 ORDER BY register_id`;
    return { records, payments, numbers, lists };
  });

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

      // History counts too: an entry's changes are written twice, a doc's earlier versions once.
      yield* sql`DELETE FROM avalon_files WHERE file_id LIKE 'id-%'`;
      yield* sql`UPDATE avalon_people SET avatar_attachment_id = NULL WHERE person_id = ${owner}`;
      yield* sql`UPDATE avalon_files SET bytes = ${margin - 3000} WHERE file_id = 'big'`;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES (${from}, 'work', 'Tasks', 'T', 1, ${NOW}), (${from}, 'docs', 'Docs', 'D', 1, ${NOW})
        ON CONFLICT DO NOTHING`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id, created_by_kind, origin_key, created_at, updated_at)
        VALUES (${from}, 'task1', 'work', 'T-1', 'Invented task', 'person', ${owner}, 'person',
          'test:task1', ${NOW}, ${NOW})`;
      yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id, created_by_kind, origin_key, created_at, updated_at)
        VALUES (${from}, 'doc1', 'D-1', 'Invented doc', 'person', ${owner}, 'person', 'test:doc1', ${NOW}, ${NOW})`;
      yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body, title, kind,
          summary, operations_json, actor_kind, via, origin_key, created_at)
        VALUES (${from}, 'doc1', 1, 'Now.', 'Invented doc', 'created', '', '[]', 'person', 'owner',
          'test:v1', ${NOW})`;
      yield* allowed;
      const changes = JSON.stringify([{ field: "notes", from: null, to: "y".repeat(2000) }]);
      yield* sql`INSERT INTO avalon_record_changes (org_id, record_id, rev, at, actor_kind, actor_id,
          via, kind, fields_json)
        VALUES (${from}, 'task1', 1, ${NOW}, 'person', ${owner}, 'owner', 'updated', ${changes})`;
      yield* refused;
      yield* sql`DELETE FROM avalon_record_changes WHERE org_id = ${from}`;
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
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES (${from}, 'docs', 'Docs', 'D', 1, ${NOW}) ON CONFLICT DO NOTHING`;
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
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
          created_at) VALUES (${from}, 'docs', 'Docs', 'D', 1, ${NOW})`;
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
  it.effect("exports the viewer’s Space layout, not a colleague’s private copy", () =>
    Effect.gen(function* () {
      yield* org(from, "Invented Studio", owner);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${coOwner}, ${from}, 'co', 'Meera', ${at}, 'co_owner')`;
      for (const [person, name] of [
        [owner, "Daily desk"],
        [coOwner, CANARY],
      ] as const) {
        const space = person === owner ? "mine-inventedprivate01" : "mine-inventedprivate02";
        const body = {
          version: 1,
          name,
          pages: [{ id: "home", title: "Daily layout", blocks: [] }],
        };
        yield* sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, set_at)
          VALUES (${from}, ${space}, ${person}, 1, ${JSON.stringify(body)}, ${"person:" + person},'rpc',1)`;
      }
      const zip = yield* unzip(
        Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
      );
      for (const format of ["jsonl", "txt"]) {
        const data = zip.get("spaces." + format)!.toString();
        assert.include(data, "Daily layout");
        assert.notInclude(data, CANARY);
      }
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
    "exports tracked numbers with every correction, budgets and links only between visible company entries",
    () =>
      Effect.gen(function* () {
        yield* org(from, "Invented Studio", owner);
        yield* org(into, "Other studio", ownerInto);
        const sql = yield* SqlClient.SqlClient;
        for (const [company, reader, label] of [
          [from, owner, "Daily sales"],
          [into, ownerInto, CANARY],
        ] as const) {
          yield* sql`INSERT INTO avalon_registers(org_id,register_id,name,key_prefix,built_in,created_at)
          VALUES (${company},'goals','Goals','G',1,${NOW})`;
          for (const key of ["G-1", "G-2"]) {
            yield* sql`INSERT INTO avalon_records(org_id,record_id,key,title,register_id,owner_kind,owner_id,created_by_kind,origin_key,fields_json,created_at,updated_at,confirmed)
            VALUES (${company},${key},${key},${label + key},'goals','person',${reader},'system',${key},'{"measure":"manual","unit":"orders"}',${NOW},${NOW},1)`;
          }
          yield* sql`INSERT INTO avalon_number_values(org_id,record_id,as_of,seq,value,person_id,recorder_name,created_at,write_key)
          VALUES (${company},'G-1','2026-11-11',1,'12.34567',${reader},${label},${NOW},${CANARY}),
            (${company},'G-1','2026-11-11',2,'56.78901',${reader},${label},${NOW},null)`;
          yield* sql`INSERT INTO avalon_money_budgets (org_id,budget_id,category,currency,limit_minor,set_by_kind,set_by_id,set_at)
          VALUES (${company},'budget',${label + " costs"},'INR',25000,'person',${reader},${NOW})`;
          yield* sql`INSERT INTO avalon_record_links(org_id,record_id,kind,target,relation,created_at)
          VALUES (${company},'G-1','record','G-2','blocks',${NOW}), (${company},'G-1','record',${CANARY},'relates',${NOW}),
            (${company},'G-1','url',${CANARY},'source',${NOW})`;
          yield* scopesNamed(company);
        }
        yield* sql`WITH RECURSIVE days(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM days WHERE n<99)
          INSERT INTO avalon_number_values (org_id,record_id,as_of,seq,value,person_id,recorder_name,created_at,source)
          SELECT ${from},'G-1', date('2026-01-01','+' || n || ' days'),1,cast(n as text),${owner},'Owner',${NOW},
            CASE WHEN n=50 THEN ${"ghp_" + "Y".repeat(36)} ELSE 'Observed' END FROM days`;
        const zip = yield* unzip(
          Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
        );
        for (const ext of ["jsonl", "txt"]) {
          const numbers = zip.get("numbers." + ext)!.toString();
          assert.include(numbers, "Daily salesG-1");
          assert.strictEqual(numbers.split("Observed").length - 1, 99);
          assert.notInclude(numbers, "ghp_");
          assert.include(numbers, "12.34567");
          assert.include(numbers, "56.78901");
          assert.include(zip.get("budgets." + ext)!.toString(), "Daily sales costs");
          const links = zip.get("links." + ext)!.toString();
          assert.include(links, "G-1");
          assert.include(links, "blocks");
          assert.include(links, "G-2");
          assert.notInclude(links, "relates");
        }
        for (const [, body] of zip) assert.notInclude(body.toString(), CANARY);
      }).pipe(Effect.provide(layer)),
  );
  it.effect.each(["not_allowed", "unavailable"] as const)(
    "keeps later links only after a refusal and later numbers after one history fails (%s)",
    (reason) =>
      Effect.gen(function* () {
        yield* org(from, "Invented Studio", owner);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_registers(org_id,register_id,name,key_prefix,built_in,created_at)
          VALUES (${from},'goals','Goals','G',1,${NOW})`;
        for (const key of ["G-1", "G-2", "G-3"]) {
          yield* sql`INSERT INTO avalon_records(org_id,record_id,key,title,register_id,owner_kind,owner_id,created_by_kind,origin_key,fields_json,created_at,updated_at,confirmed)
            VALUES (${from},${key},${key},${key},'goals','person',${owner},'system',${key},'{"measure":"manual"}',${NOW},${NOW},1)`;
          yield* sql`INSERT INTO avalon_number_values(org_id,record_id,as_of,seq,value,person_id,recorder_name,created_at)
            VALUES (${from},${key},'2026-11-11',1,'10',${owner},${"Recorder " + key},${NOW})`;
        }
        yield* scopesNamed(from);
        yield* sql`INSERT INTO avalon_record_links(org_id,record_id,kind,target,relation,created_at)
          VALUES (${from},'G-1','record','G-2','blocks',${NOW}),
            (${from},'G-2','record','G-3','relates',${NOW}),
            (${from},'G-3','record','G-1','parent',${NOW})`;
        const zip = yield* Effect.gen(function* () {
          return yield* unzip(
            Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
          );
        }).pipe(
          Effect.updateService(AvalonRecords.AvalonRecords, (records) => ({
            ...records,
            getById: (org, id) =>
              id === "G-2"
                ? Effect.fail(new AvalonChatError({ reason, message: CANARY }))
                : records.getById(org, id),
          })),
          Effect.updateService(Numbers.AvalonNumbers, (numbers) => ({
            ...numbers,
            values: (viewer, key, first, last) =>
              key === "G-1"
                ? Effect.fail(new AvalonChatError({ reason: "unavailable", message: CANARY }))
                : numbers.values(viewer, key, first, last),
          })),
        );
        const missing = zip.get("MISSING.txt")?.toString() ?? "";
        for (const ext of ["jsonl", "txt"]) {
          const links = zip.get("links." + ext)!.toString();
          assert.notInclude(links, "G-2");
          assert.strictEqual(links.includes("parent"), reason === "not_allowed");
          assert.strictEqual(missing.includes("links." + ext), reason === "unavailable");
          const numbers = zip.get("numbers." + ext)!.toString();
          assert.notInclude(numbers, "Recorder G-1");
          assert.include(numbers, "Recorder G-3");
        }
        assert.include(missing, "G-1");
        assert.notInclude(missing, CANARY);
      }).pipe(Effect.provide(layer)),
  );
  it.effect("exports only statement cards this person can read, without review credentials", () =>
    Effect.gen(function* () {
      yield* org(from, "Invented Studio", owner);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${coOwner}, ${from}, 'co', 'Meera', ${at}, 'co_owner')`;
      for (const [id, reader, label] of [
        ["one", owner, "Desk costs"],
        ["two", coOwner, CANARY],
      ] as const) {
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES (${id}, ${from}, 'direct', ${id}, 1, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, joined_seq)
          VALUES (${id}, ${from}, ${id}, 'person', ${reader}, 'owner', ${at}, 1)`;
        yield* sql`INSERT INTO avalon_messages (org_id, chat_id, message_id, seq, author_kind, author_person_id,
          author_member_id, author_role, kind, body, mentions_json, status, created_at,widget_id)
          VALUES (${from}, ${id}, ${id}, 1, 'human', ${reader}, ${id}, 'owner', 'text', 'Review', '[]', 'posted', ${at}, ${id})`;
        const card = {
          statementId: id,
          hash: CANARY,
          title: label,
          text: "Review",
          summary: ["December"],
          balance: "adds_up",
          matched: [],
          choose: [],
          unmatched: [
            {
              row: 0,
              date: "2026-12-01",
              text: label + " rent",
              amount: "₹120",
              direction: "debit",
              suggestion: "expense",
            },
          ],
          counts: { matched: 0, choose: 0, unmatched: 2 },
          recorded: 0,
          categories: [],
          status: "open",
        };
        yield* sql`INSERT INTO avalon_widgets (widget_id,org_id,chat_id,message_id,widget_class,type,revision,state_json,awaiting_json,updated_at)
          VALUES (${id},${from},${id},${id},'native','statement_review',1,${JSON.stringify(card)},'[]',${at})`;
      }
      const zip = yield* unzip(
        Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
      );
      for (const ext of ["jsonl", "txt"]) {
        const content = zip.get("statements." + ext)!.toString();
        assert.include(content, "Desk costs rent");
        assert.include(content, "₹120");
        assert.notInclude(content, CANARY);
      }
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
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,created_at)
        VALUES (${from}, 'docs', 'Docs', 'D', 1, ${NOW})`;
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
        assert.include(JSON.parse(zip.get("company.jsonl")!.toString()), {
          name: "Invented Trading",
        });
        assert.notInclude(zip.get("company.txt")!.toString(), "Invented Studio");
        assert.include(zip.get("README.txt")!.toString(), "for Invented Trading");
        for (const ext of ["jsonl", "txt"]) {
          const agents = zip.get("agents." + ext)!.toString();
          assert.include(agents, "Ada");
          assert.include(agents, "Keep explanations short.");
          assert.include(agents, "Help the studio.");
          assert.notInclude(agents, "Unsafe agent");
          assert.notInclude(agents, "Hidden agent");
          const company = zip.get("company." + ext)!.toString();
          assert.include(company, "Invented Trading");
          assert.include(company, "18 Example Road");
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
  it.effect("exports social posts with their state and account, without the service's ids", () =>
    Effect.gen(function* () {
      yield* org(from, "Invented Studio", owner);
      yield* org(into, "Another company", ownerInto);
      const sql = yield* SqlClient.SqlClient;
      const accounts = JSON.stringify([
        {
          accountId: `acct-${CANARY}`,
          platform: "instagram",
          name: "Studio",
          handle: "@studio",
          problem: null,
        },
      ]);
      yield* sql`INSERT INTO avalon_social_groups (org_id, group_id, party_id, service, profile_id,
          profile_name, accounts_json, created_at)
        VALUES (${from}, 'g1', NULL, 'social', ${`profile-${CANARY}`}, 'Studio', ${accounts}, ${NOW})`;
      // A client's own accounts, labelled with the client's name.
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES (${from}, 'clients', 'Clients', 'C', 1, ${NOW}) ON CONFLICT DO NOTHING`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind,
          owner_id, created_by_kind, origin_key, created_at, updated_at)
        VALUES (${from}, 'client1', 'clients', 'C-1', 'Invented Bakery', 'person', ${owner}, 'person',
          'test:client1', ${NOW}, ${NOW})`;
      yield* sql`INSERT INTO avalon_social_groups (org_id, group_id, party_id, service, profile_id,
          profile_name, accounts_json, created_at)
        VALUES (${from}, 'g2', 'client1', 'social', 'profile-bakery', 'Bakery', '[]', ${NOW})`;
      const post = (
        id: string,
        company: AvalonOrgId,
        state: string,
        caption: string,
        atMs: number,
        group = "g1",
      ) =>
        sql`INSERT INTO avalon_social_posts (org_id, post_id, kind, group_id, account_id, where_text,
            caption, at_ms, state, card_id, digest, service_post_id, url, agent_id, created_at, updated_at)
          VALUES (${company}, ${id}, 'post', ${group}, ${`acct-${CANARY}`}, 'Instagram @studio', ${caption},
            ${atMs}, ${state}, ${`card-${CANARY}`}, ${`digest-${CANARY}`}, ${`svc-${CANARY}`},
            ${state === "posted" ? "https://social.invented.example/p/1" : null}, 'agent-1', ${NOW}, ${NOW})`;
      yield* post("p1", from, "posted", "Spring sale is on.", NOW - 1000);
      yield* post("p2", from, "scheduled", "New prints on Friday.", NOW + 1000);
      yield* post("p3", from, "draft", "Behind the scenes.", NOW + 2000);
      yield* post("p4", into, "posted", "Other company", NOW);
      yield* post("p5", from, "draft", "Fresh bread daily.", NOW + 3000, "g2");
      // A key in a caption drops that post from both files.
      yield* post("p6", from, "draft", "login ghp_INVENTED" + "X".repeat(28), NOW + 4000);
      const zip = yield* unzip(
        Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
      );
      const rows = zip
        .get("social-posts.jsonl")!
        .toString()
        .trimEnd()
        .split("\n")
        .map((row) => JSON.parse(row));
      assert.deepStrictEqual(
        rows.map(({ state, caption, account, where }) => [state, caption, account, where]),
        [
          ["posted", "Spring sale is on.", "Our own", "Instagram @studio"],
          ["scheduled", "New prints on Friday.", "Our own", "Instagram @studio"],
          ["draft", "Behind the scenes.", "Our own", "Instagram @studio"],
          ["draft", "Fresh bread daily.", "Invented Bakery", "Instagram @studio"],
        ],
      );
      assert.include(zip.get("social-posts.txt")!.toString(), "Fresh bread daily.");
      assert.include(zip.get("MISSING.txt")!.toString(), "social-posts");
      assert.strictEqual(rows[0].url, "https://social.invented.example/p/1");
      for (const row of rows)
        assert.sameMembers(Object.keys(row), [
          "kind",
          "state",
          "account",
          "where",
          "at",
          "caption",
          "media",
          "confirmedAt",
          "url",
          "reason",
          "createdAt",
        ]);
      assert.include(zip.get("social-posts.txt")!.toString(), "Spring sale is on.");
      for (const [, body] of zip) {
        assert.notInclude(body.toString(), CANARY);
        assert.notInclude(body.toString(), "Other company");
        assert.notInclude(body.toString(), "ghp_");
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
  it.effect("is what avalon import makes the company again from, and holds no secret", () =>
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
      yield* sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, set_at)
        VALUES (${from}, 'private', ${member}, 1, ${JSON.stringify({ title: CANARY })}, ${member}, 'person', ${NOW})`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, direct_key, last_seq, created_at)
        VALUES ('private', ${from}, 'direct', ${CANARY}, ${CANARY}, 0, ${at})`;
      const imports = yield* AvalonImport.AvalonImport;
      const seeded = yield* imports.apply(from, owner, books);
      assert.deepStrictEqual(seeded.problems, []);
      yield* sql`UPDATE avalon_records SET fields_json = json_set(fields_json, '$.accountsForTax', 'true')
        WHERE org_id = ${from} AND register_id = 'clients' AND title = 'Invented Acme'`;
      const extended = yield* imports.apply(from, owner, chequeBooks);
      assert.deepStrictEqual(extended.problems, []);
      // A file without the suggestion field imports as it always did: kept.
      assert.deepStrictEqual(
        yield* sql`SELECT DISTINCT confirmed FROM avalon_records WHERE org_id = ${from}`,
        [{ confirmed: 1 }],
      );
      // An agent's suggestion nobody kept, with a payment recorded before: it comes back as one.
      yield* sql`UPDATE avalon_records SET confirmed = 0 WHERE org_id = ${from} AND record_id IN
        (SELECT record_id FROM avalon_record_payments WHERE org_id = ${from})`;

      // A doc with a picture in it, kept as the host keeps both.
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in,
          created_at) VALUES (${from}, 'docs', 'Docs', 'D', 1, ${NOW})`;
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

      // What was said on an entry and the contact logged with a client; a removed comment stays out.
      const [task] = yield* sql<{ id: string; key: string }>`SELECT record_id AS id, key
        FROM avalon_records WHERE org_id = ${from} AND register_id = 'work' ORDER BY key LIMIT 1`;
      const steps = [
        { title: "Proofread", done: true },
        { title: "Pack", done: false },
      ];
      yield* sql`UPDATE avalon_records SET steps_json = ${JSON.stringify(steps)}, urgent = 1
        WHERE org_id = ${from} AND record_id = ${task!.id}`;
      const [client] = yield* sql<{ id: string; key: string }>`SELECT record_id AS id, key
        FROM avalon_records WHERE org_id = ${from} AND register_id = 'clients' ORDER BY key LIMIT 1`;
      yield* sql`INSERT INTO avalon_record_comments (org_id, comment_id, record_id, seq, author_kind,
          author_id, body, files_json, request_hash, created_at, removed_at)
        VALUES (${from}, 'cm1', ${task!.id}, 1, 'person', ${owner}, 'Invented: sent it over', '[]',
          'h1', ${NOW}, NULL), (${from}, 'cm2', ${task!.id}, 2, 'agent', 'agent-1',
          'Invented: taken back', '[]', 'h2', ${NOW}, ${NOW})`;
      yield* sql`INSERT INTO avalon_client_touches (org_id, touch_id, party_id, at, kind, person_id,
          note, logged_by_kind, logged_by_id, origin_key, created_at)
        VALUES (${from}, 'tch1', ${client!.id}, ${NOW}, 'call', ${owner}, 'Invented: renewal',
          'person', ${owner}, 'test:tch1', ${NOW})`;
      const [ownerName] = yield* sql<{ name: string }>`SELECT display_name AS name
        FROM avalon_people WHERE org_id = ${from} AND person_id = ${owner}`;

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

      const download = (personId: AvalonPersonId) =>
        exportZip(from, personId).pipe(
          Effect.flatMap(
            Stream.runFold(
              () => [] as Array<Uint8Array>,
              (parts, part) => {
                parts.push(part);
                return parts;
              },
            ),
          ),
          Effect.map((parts) => Buffer.concat(parts)),
        );
      // Who leads a project and who is on it; an agent no longer here isn't named.
      const [project] = yield* sql<{ key: string; fields: string }>`SELECT key,
          fields_json AS fields FROM avalon_records WHERE org_id = ${from} AND title = 'Website'`;
      yield* sql`UPDATE avalon_records SET owner_kind = 'person', owner_id = ${coOwner},
          fields_json = json_set(fields_json, '$.members', json_array(${`person:${member}`}, 'agent:gone'))
        WHERE org_id = ${from} AND title = 'Website'`;
      // Who gave the task, who else is on it, how it repeats, and two changes made to it.
      const [held] = yield* sql<{ fields: string }>`SELECT fields_json AS fields FROM avalon_records
        WHERE org_id = ${from} AND record_id = ${task!.id}`;
      yield* sql`UPDATE avalon_records SET assigned_by_person_id = ${coOwner},
          repeat_json = ${JSON.stringify({ rule: { every: "month" }, dueDay: 8 })},
          fields_json = json_set(fields_json, '$.alsoOn', json_array(${`person:${member}`}))
        WHERE org_id = ${from} AND record_id = ${task!.id}`;
      const change = (rev: number, field: string, to: string) =>
        sql`INSERT INTO avalon_record_changes (org_id, record_id, rev, at, actor_kind, actor_id, via,
            kind, fields_json)
          VALUES (${from}, ${task!.id}, ${rev}, ${NOW}, 'person', ${coOwner}, 'owner', 'updated',
            ${JSON.stringify([{ field, from: "open", to }])})`;
      yield* change(90, "state", "done");
      yield* change(91, "notes", "login ghp_INVENTED" + "X".repeat(28));
      // A promise's source message: a task's page leaves it out, and so does the export.
      yield* change(92, "from", "message:INVENTED-source");
      // A doc's changes stay out of the entry history: docs/history/ has its own gated reads.
      const [doc] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_docs
        WHERE org_id = ${from} AND key = 'D-1'`;
      yield* sql`INSERT INTO avalon_doc_changes (org_id, record_id, rev, at, actor_kind, actor_id, via,
          kind, fields_json)
        VALUES (${from}, ${doc!.id}, 92, ${NOW}, 'person', ${coOwner}, 'owner', 'updated',
          ${JSON.stringify([{ field: "title", from: "Brand guide", to: "Renamed guide" }])})`;
      const bytes = yield* download(coOwner);
      // Import doesn't make people's places again, so compare without them.
      yield* sql`UPDATE avalon_records SET fields_json = ${project!.fields}
        WHERE org_id = ${from} AND title = 'Website'`;
      yield* sql`UPDATE avalon_records SET fields_json = ${held!.fields}
        WHERE org_id = ${from} AND record_id = ${task!.id}`;
      const zip = yield* unzip(bytes);
      assert.deepStrictEqual(JSON.parse(zip.get("project-members.jsonl")!.toString()), {
        project: project!.key,
        name: "Website",
        state: "open",
        lead: "Meera",
        members: ["Zoya"],
      });
      assert.include(zip.get("project-members.txt")!.toString(), "Lead: Meera\nOn it: Zoya");
      const assigned = zip
        .get("assignments.jsonl")!
        .toString()
        .trimEnd()
        .split("\n")
        .map((row) => JSON.parse(row))
        .find((row) => row.entry === task!.key);
      assert.deepInclude(assigned, {
        holder: ownerName!.name,
        givenBy: "Meera",
        alsoOn: ["Zoya"],
        repeat: { rule: { every: "month" }, dueDay: 8 },
      });
      assert.deepInclude(JSON.parse(zip.get("number-series.jsonl")!.toString()), {
        list: "invoices",
        lastNumber: "INV/2026-27/004",
      });
      assert.include(
        zip.get("entry-history.jsonl")!.toString(),
        JSON.stringify({ field: "state", from: "open", to: "done" }),
      );
      assert.include(
        zip.get("entry-history.txt")!.toString(),
        `${task!.key} updated by Meera (owner)`,
      );
      assert.include(zip.get("entry-history.txt")!.toString(), "state: open → done");
      assert.notInclude(zip.get("entry-history.jsonl")!.toString(), "INVENTED-source");
      assert.notInclude(zip.get("entry-history.txt")!.toString(), "INVENTED-source");
      assert.notInclude(zip.get("entry-history.txt")!.toString(), "Renamed guide");
      assert.strictEqual(
        zip.get("docs/history/D-1 v1 Brand guide.md")!.toString().split("\n").at(-2),
        "Old words.",
      );
      for (const file of [
        "assignments.jsonl",
        "number-series.jsonl",
        "entry-history.jsonl",
        "docs/history/",
      ])
        assert.include(zip.get("README.txt")!.toString(), file);
      for (const [, body] of zip) assert.notInclude(body.toString(), "ghp_");
      assert.deepStrictEqual(
        [...zip.keys()],
        [
          "README.txt",
          "avalon-flow.jsonl",
          "comments.jsonl",
          "contacts.jsonl",
          "people.jsonl",
          "chats.jsonl",
          "chats.txt",
          "memory.jsonl",
          "spaces.jsonl",
          "spaces.txt",
          "schedules.jsonl",
          "schedules.txt",
          "numbers.jsonl",
          "numbers.txt",
          "budgets.jsonl",
          "budgets.txt",
          "links.jsonl",
          "links.txt",
          "statements.jsonl",
          "statements.txt",
          "agents.jsonl",
          "agents.txt",
          "company.jsonl",
          "company.txt",
          "social-posts.jsonl",
          "social-posts.txt",
          "project-members.jsonl",
          "project-members.txt",
          "assignments.jsonl",
          "assignments.txt",
          "number-series.jsonl",
          "number-series.txt",
          "entry-history.jsonl",
          "entry-history.txt",
          "settings.jsonl",
          "settings.txt",
          "connections.jsonl",
          "connections.txt",
          "mail-rules.jsonl",
          "mail-rules.txt",
          "promises.jsonl",
          "promises.txt",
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
          "entry-history  1 item did not pass the secret check\n" +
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
      const said = "2026-11-12T06:00:00.000Z";
      assert.deepStrictEqual(JSON.parse(zip.get("comments.jsonl")!.toString()), {
        entry: task!.key,
        at: said,
        by: ownerName!.name,
        text: "Invented: sent it over",
      });
      assert.deepStrictEqual(JSON.parse(zip.get("contacts.jsonl")!.toString()), {
        client: client!.key,
        at: said,
        kind: "call",
        who: ownerName!.name,
        note: "Invented: renewal",
      });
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
      // Each section the zip holds is named in its README and in the app's short form.
      const shortForm = NodeFS.readFileSync(
        NodePath.resolve(
          import.meta.dirname,
          "../../../../../packages/client-runtime/src/avalon/avalonCompanyProfile.ts",
        ),
        "utf8",
      );
      for (const [file, said] of [
        ["memory.jsonl", "company memory"],
        ["social-posts.jsonl", "social posts"],
        ["project-members.jsonl", "who is on each project"],
      ] as const) {
        assert.include(zip.get("README.txt")!.toString(), file);
        assert.include(file === "project-members.jsonl" ? AVALON_EXPORT_HOLDS : shortForm, said);
      }
      assert.include(shortForm, "standing rules");
      // No rules saved here, so no file and no line for one.
      assert.notInclude(zip.get("README.txt")!.toString(), "standing-rules.md");

      // Nothing kept outside the company's records leaves: no token, key, session or invite.
      assert.notInclude(bytes.toString("latin1"), CANARY);
      for (const [, body] of zip) assert.notInclude(body.toString(), CANARY);
      assert.deepStrictEqual(EXPORT_READS, [
        "avalon_orgs",
        "avalon_registers",
        "avalon_records",
        "avalon_docs",
        "avalon_doc_sequences",
        "avalon_doc_links",
        "avalon_doc_changes",
        "avalon_doc_comments",
        "avalon_doc_comment_files",
        "avalon_doc_looks",
        "avalon_record_payments",
        "avalon_issued_numbers",
        "avalon_doc_versions",
        "avalon_doc_files",
        "avalon_record_comments",
        "avalon_client_touches",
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
        "avalon_number_values",
        "avalon_money_budgets",
        "avalon_record_links",
        "avalon_widgets",
        "avalon_space_shapes",
        "avalon_schedules",
        "avalon_scheduled_memory",
        "avalon_social_groups",
        "avalon_social_posts",
        "avalon_number_series",
        "avalon_record_changes",
        "avalon_trigger_settings",
        "avalon_company_settings",
        "avalon_company_shell",
        "avalon_space_bars",
        "avalon_space_editors",
        "avalon_budget_limits",
        "avalon_agent_defaults",
        "avalon_agent_instructions",
        "avalon_team_agents",
        "avalon_visual_hosts",
        "avalon_visual_seal",
        "avalon_recipe_defaults",
        "avalon_reach_limits",
        "avalon_connections",
        "avalon_connection_tools",
        "avalon_github_watch",
        "avalon_github_repo_prefs",
        "avalon_github_branch_guards",
        "avalon_mail_rules",
        "avalon_bill_senders",
        "avalon_bank_senders",
        "avalon_chat_promises",
        "avalon_file_changes",
      ]);

      // Restore is avalon import, into a company that has nothing yet.
      const lines = zip.get("avalon-flow.jsonl")!.toString().trimEnd().split("\n");
      assert.isTrue(lines.some((line) => line.includes('"amount":"-0.05"')));
      assert.deepInclude(
        JSON.parse(lines.find((line) => line.includes('"title":"Send the welcome pack"'))!).entry,
        { steps, urgent: true },
      );
      const restored = yield* imports.apply(into, ownerInto, Stream.fromIterable(lines));
      assert.deepStrictEqual(restored.problems, []);
      assert.deepStrictEqual(
        [restored.clients, restored.projects, restored.entries, restored.payments].map(
          (one) => one.create,
        ),
        [2, 1, 6, 1],
      );

      const before = yield* holdings(from);
      const after = yield* holdings(into);
      assert.deepStrictEqual(after.payments, before.payments);
      assert.deepStrictEqual(after.numbers, before.numbers);
      assert.deepStrictEqual(after.lists, before.lists);
      assert.strictEqual(after.records.length, before.records.length);
      // Field by field, every record but who holds it.
      const sample = (rows: typeof before.records, orgOwner: string) =>
        rows.map(({ fieldsJson, ...row }) => ({
          ...row,
          fields: JSON.parse(fieldsJson.replaceAll(orgOwner, "OWNER")),
        }));
      const withoutLinks = (rows: ReturnType<typeof sample>) =>
        rows.map(({ fields, ...row }) => ({ ...row, fields: { ...fields, visiting: undefined } }));
      assert.deepStrictEqual(
        withoutLinks(sample(after.records, ownerInto)),
        withoutLinks(sample(before.records, owner)),
      );
      // The added way to pay comes back on the list, and the expense paid that way with it.
      const paidWith = (orgId: AvalonOrgId) =>
        sql<{ choices: string; paid: string }>`SELECT
            (SELECT f.value ->> '$.choices' FROM avalon_registers g, json_each(g.definition_json, '$.fields') f
              WHERE g.org_id = ${orgId} AND g.register_id = 'expenses'
                AND f.value ->> '$.key' = 'paidWith') AS choices,
            json_extract(r.fields_json, '$.paidWith') AS paid
          FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'expenses'`;
      assert.deepStrictEqual(yield* paidWith(into), [
        { choices: '["card","upi","bank","cash","cheque"]', paid: "cheque" },
      ]);
      // A link points at the same client again, by its new record.
      const leave = (yield* sql<{ client: string }>`SELECT c.title AS client FROM avalon_records r
        JOIN avalon_records c ON c.org_id = r.org_id
          AND c.record_id = json_extract(r.fields_json, '$.visiting')
        WHERE r.org_id = ${into} AND r.register_id = 'leave'`)[0];
      assert.strictEqual(leave?.client, "Invented Acme");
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
      assert.isTrue((yield* unzip(yield* download(owner))).has(mail));
      assert.isFalse((yield* unzip(yield* download(coOwner))).has(mail));
      const memberFile = `docs/D-1/${ATTACHMENT}.png`;
      assert.isTrue((yield* unzip(yield* download(owner))).has(memberFile));
      assert.isFalse((yield* unzip(yield* download(coOwner))).has(memberFile));
      // Nor does that doc's history: one version was filed from the owner's own mail.
      const earlier = (zip: Map<string, Buffer>) =>
        [...zip.keys()].filter((name) => name.startsWith("docs/history/D-1 "));
      assert.deepStrictEqual(earlier(yield* unzip(yield* download(owner))), [
        "docs/history/D-1 v1 Brand guide.md",
      ]);
      assert.deepStrictEqual(earlier(yield* unzip(yield* download(coOwner))), []);
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "exports company settings, mail rules, connections without secrets, promises, Space history and file undo history",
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

        // 1. Company settings: clock/quiet hours, company settings, shell sections, bar pins,
        //    budget limits, agent defaults, visual hosts, doc defaults, reach limits.
        yield* sql`UPDATE avalon_trigger_settings
          SET time_zone = 'Europe/Berlin', quiet_hours_json = '{"from":"21:30","to":"07:30"}'
          WHERE org_id = ${from}`;
        yield* sql`INSERT INTO avalon_company_settings (org_id, settings_json, rev)
          VALUES (${from}, '{"planWarnAtPercent":85,"dailyLimitWarnAtPercent":"off","milestoneLinking":"automatic","scheduledRunOwnerDailyCap":40,"extraSecret":"INVENTED-settings-extra"}', 2)`;
        yield* sql`INSERT INTO avalon_company_shell (org_id, shell_json, rev, set_by, set_at)
          VALUES (${from}, '[{"id":"clients","on":true,"name":"Customers","noun":"Customer","extraSecret":"INVENTED-shell-extra"},{"id":"deals","on":false}]', 1, ${owner}, ${NOW})`;
        // Team bar pins and owner's own personal bar pins appear; Meera's personal bar pins stay out.
        yield* sql`INSERT INTO avalon_space_bars (org_id, audience, rev, tabs_json)
          VALUES (${from}, 'team', 1, '["tasks","clients"]'),
            (${from}, ${`person:${owner}`}, 1, '["money"]'),
            (${from}, ${`person:${coOwner}`}, 1, '["space:mine-meeraprivate01"]')`;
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
        yield* sql`INSERT INTO avalon_recipe_defaults (org_id, list, recipe, set_by_person_id, set_at)
          VALUES (${from}, 'invoices', 'clean-invoice', ${owner}, ${NOW}),
            (${from}, 'quotes', ${"ghp_INVENTED" + "Q".repeat(28)}, ${owner}, ${NOW})`;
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

        // 3. Mail rules & trusted billing/bank senders.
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
        yield* sql`INSERT INTO avalon_bank_senders (org_id, address, bank_key, bank_name, accounts_json, state, decided_by_person_id, decided_at, created_at)
          VALUES (${from}, 'alerts@bank.invented.example', 'invented-bank', 'Invented Bank', '["4821"]', 'approved', ${owner}, ${NOW}, ${NOW})`;

        // 4. Promises: obligation entry (in avalon-flow.jsonl) + chat promises (owner's own only).
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
          VALUES (${from}, 'work', 'Tasks', 'T', 1, ${NOW}), (${from}, 'docs', 'Docs', 'D', 1, ${NOW})
          ON CONFLICT DO NOTHING`;
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, state, category,
            owner_kind, owner_id, created_by_kind, origin_key, created_at, updated_at)
          VALUES (${from}, 'ob1', 'work', 'T-99', 'File quarterly return', 'open', 'obligation',
            'person', ${owner}, 'person', 'test:ob1', ${NOW}, ${NOW})`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('chat-shared', ${from}, 'team_group', NULL, 3, ${at})`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at, joined_seq)
          VALUES ('m-owner', ${from}, 'chat-shared', 'person', ${owner}, 'owner', ${at}, 1),
            ('m-co', ${from}, 'chat-shared', 'person', ${coOwner}, 'member', ${at}, 1)`;
        yield* sql`INSERT INTO avalon_messages (org_id, chat_id, message_id, seq, author_kind, author_person_id,
            author_member_id, author_role, kind, body, mentions_json, status, created_at)
          VALUES (${from}, 'chat-shared', 'pmsg-1', 1, 'human', ${owner}, 'm-owner', 'owner', 'text',
              'I will send the updated timeline.', '[]', 'posted', ${at}),
            (${from}, 'chat-shared', 'pmsg-2', 2, 'human', ${owner}, 'm-owner', 'owner', 'text',
              'I will share the secret token.', '[]', 'posted', ${at}),
            (${from}, 'chat-shared', 'pmsg-3', 3, 'human', ${coOwner}, 'm-co', 'member', 'text',
              'Meera private promise text', '[]', 'posted', ${at})`;
        yield* sql`INSERT INTO avalon_chat_promises (org_id, person_id, message_id, position, title, state)
          VALUES (${from}, ${owner}, 'pmsg-1', 0, 'Send the updated timeline', 'open'),
            (${from}, ${owner}, 'pmsg-1', 1, 'Book studio shoot', 'done'),
            (${from}, ${owner}, 'pmsg-2', 0, ${"Rotate ghp_INVENTED" + "P".repeat(28)}, 'open'),
            (${from}, ${coOwner}, 'pmsg-3', 0, ${`Meera private promise ${CANARY}`}, 'open')`;

        // 5. Space editors & layout undo history.
        const teamSpace = "team-ops01";
        const teamBody = {
          version: 1,
          name: "Operations",
          pages: [{ id: "home", title: "Home", blocks: [] }],
        };
        yield* sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, why, set_at)
          VALUES (${from}, ${teamSpace}, '', 1, ${JSON.stringify(teamBody)}, ${`person:${owner}`}, 'rpc', 'Initial layout', ${NOW - 2000}),
            (${from}, ${teamSpace}, '', 2, ${JSON.stringify(teamBody)}, ${`person:${coOwner}`}, 'rpc', 'Meera edit', ${NOW - 1000}),
            (${from}, ${teamSpace}, '', 3, ${JSON.stringify(teamBody)}, 'agent:chief', 'turn:w1', 'Added ops list', ${NOW})`;
        yield* sql`INSERT INTO avalon_space_editors (org_id, space_id, person_id)
          VALUES (${from}, ${teamSpace}, ${member})`;

        // 6. Files undo / activity history: visible file change appears, another person's private mail file change stays out.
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
          assert.include(settings, "Europe/Berlin");
          assert.include(settings, "21:30");
          assert.include(settings, "automatic");
          assert.include(settings, "Customers");
          assert.include(settings, "tasks");
          assert.include(settings, "money");
          assert.notInclude(settings, "meeraprivate01");
          assert.include(settings, "500000");
          assert.include(settings, "invented-default");
          assert.include(settings, "Keep morning briefs under five bullets.");
          assert.include(settings, "charts.invented.example");
          assert.include(settings, "clean-invoice");
          assert.include(settings, "Zoya");
        }
        assert.include(
          zip.get("MISSING.txt")!.toString(),
          "settings  2 items did not pass the secret check",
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
          assert.include(mailRules, "alerts@bank.invented.example");
          assert.include(mailRules, "4821");
          assert.notInclude(mailRules, "rule-secret");
          assert.notInclude(mailRules, "rule-gone");
        }
        assert.include(
          zip.get("MISSING.txt")!.toString(),
          "mail-rules  1 item did not pass the secret check",
        );

        // Promises: obligation in avalon-flow.jsonl, owner's chat promises in promises.*, not Meera's.
        assert.include(zip.get("avalon-flow.jsonl")!.toString(), "File quarterly return");
        for (const ext of ["jsonl", "txt"]) {
          const promises = zip.get("promises." + ext)!.toString();
          assert.include(promises, "Send the updated timeline");
          assert.include(promises, "Book studio shoot");
        }
        assert.include(
          zip.get("MISSING.txt")!.toString(),
          "promises  1 item did not pass the secret check",
        );

        // Space editors & layout history.
        for (const ext of ["jsonl", "txt"]) {
          const spaces = zip.get("spaces." + ext)!.toString();
          assert.include(spaces, "Meera");
          assert.include(spaces, "Zoya");
        }
        const opsRow = zip
          .get("spaces.jsonl")!
          .toString()
          .trimEnd()
          .split("\n")
          .map((row) => JSON.parse(row))
          .find((row) => row.id === teamSpace);
        assert.deepStrictEqual(
          opsRow.teamHistory.map((note: { rev: number; by: string }) => [note.rev, note.by]),
          [
            [3, "Chief"],
            [2, "Meera"],
            [1, "Owner"],
          ],
        );
        assert.notInclude(zip.get("spaces.txt")!.toString(), "by you");
        assert.include(zip.get("spaces.txt")!.toString(), "by Meera");
        assert.include(zip.get("spaces.txt")!.toString(), "by Owner");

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

        // README names every new file and states mail rules, own services, and bank endings accurately.
        const readme = zip.get("README.txt")!.toString();
        for (const file of [
          "settings.txt and settings.jsonl",
          "connections.txt and connections.jsonl",
          "mail-rules.txt and mail-rules.jsonl",
          "promises.txt and promises.jsonl",
          "file-history.txt and file-history.jsonl",
        ])
          assert.include(readme, file);
        assert.include(readme, "personal mailboxes, including your own, are left out");
        assert.include(readme, "teammates' own services by label and host");
        assert.include(readme, "four-digit bank alert endings appear in mail-rules.*");

        // Zero secrets, extra JSON keys, bad hosts, or private items of another person anywhere in the ZIP.
        for (const [, body] of zip) {
          const text = body.toString();
          assert.notInclude(text, CANARY);
          assert.notInclude(text, "ghp_");
          for (const planted of [
            "INVENTED-settings-extra",
            "INVENTED-shell-extra",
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
  it.effect(
    "never writes to any avalon_* table, omits own-service accounts, and survives unknown bar pins",
    () =>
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
        // Unknown bar pins alongside valid pins must not break settings.* or spaces.*.
        yield* sql`INSERT INTO avalon_space_bars (org_id, audience, rev, tabs_json)
          VALUES (${from}, 'team', 1, '["tasks","retired-unknown-pin","clients"]'),
            (${from}, ${`person:${owner}`}, 1, '["bogus-pin","money"]')`;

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

        // 5. Unknown bar pins are skipped and reported in MISSING.txt without failing settings.* or spaces.*.
        for (const ext of ["jsonl", "txt"]) {
          const settings = ownerZip.get("settings." + ext)!.toString();
          assert.include(settings, "tasks");
          assert.include(settings, "clients");
          assert.include(settings, "money");
          assert.notInclude(settings, "retired-unknown-pin");
          assert.notInclude(settings, "bogus-pin");
          assert.isAbove(ownerZip.get("spaces." + ext)!.toString().length, 0);
        }
        assert.include(ownerZip.get("MISSING.txt")!.toString(), "settings/bar");
        assert.include(ownerZip.get("MISSING.txt")!.toString(), "2 unreadable bar pins");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "round-trips prospects, client source/tags/nickname, multi-value contacts, and legacy v1 bundles (P1-07)",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        yield* org(from, "Invented Studio", owner);
        yield* org(into, "Restored Studio", ownerInto);
        const sql = yield* SqlClient.SqlClient;
        const records = yield* AvalonRecords.AvalonRecords;
        const importer = yield* AvalonImport.AvalonImport;
        const me = { _tag: "person" as const, personId: owner };
        const writer = { actor: me, via: "import" as const };

        const prospect = yield* records.create(from, writer, {
          list: "clients",
          originKey: "test:prospect",
          title: "Invented Kestrel",
          owner: me,
          category: "prospect",
          fields: {
            source: "Spring fair",
            tags: ["referral", "example"],
            nickname: "Kestrel",
          },
        });
        yield* records.create(from, writer, {
          list: "contacts",
          originKey: "test:contact",
          title: "Invented Sam",
          owner: me,
          partyId: prospect.row.recordId,
          fields: {
            role: "Operations",
            emails: ["sam@example.test", "sam2@example.test"],
            phones: ["+47 900 00 001", "+47 900 00 002"],
            tags: ["vip", "billing"],
          },
        });

        const zip = yield* unzip(
          Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
        );
        const jsonl = zip.get("avalon-flow.jsonl")!.toString();
        const exportedLines = jsonl
          .trim()
          .split("\n")
          .map((raw) => JSON.parse(raw) as Record<string, unknown>);
        const contactLine = exportedLines.find(
          (row) =>
            typeof row.entry === "object" &&
            row.entry !== null &&
            (row.entry as { list?: string }).list === "contacts",
        )?.entry as {
          fields?: Record<string, unknown>;
          fieldLists?: Record<string, ReadonlyArray<string>>;
        };
        // Scalar values stay in `fields` (so older readers still decode the contact),
        // while arrays ride in the optional sibling `fieldLists`.
        assert.deepStrictEqual(contactLine.fields, {
          role: "Operations",
          email: "sam@example.test",
          phone: "+47 900 00 001",
        });
        assert.deepStrictEqual(contactLine.fieldLists, {
          emails: ["sam@example.test", "sam2@example.test"],
          phones: ["+47 900 00 001", "+47 900 00 002"],
          tags: ["vip", "billing"],
        });

        const restored = yield* importer.apply(
          into,
          ownerInto,
          Stream.fromIterable(jsonl.split("\n")),
        );
        assert.deepStrictEqual(restored.problems, []);

        const after = yield* sql<{
          registerId: string;
          title: string;
          category: string | null;
          fieldsJson: string;
        }>`SELECT register_id AS "registerId", title, category, fields_json AS "fieldsJson"
          FROM avalon_records WHERE org_id = ${into} ORDER BY register_id, title`;
        const byTitle = new Map(
          after.map((row) => [
            row.title,
            {
              category: row.category,
              fields: JSON.parse(row.fieldsJson) as Record<string, unknown>,
            },
          ]),
        );
        assert.deepStrictEqual(byTitle.get("Invented Kestrel"), {
          category: "prospect",
          fields: {
            source: "Spring fair",
            tags: ["referral", "example"],
            nickname: "Kestrel",
          },
        });
        assert.deepStrictEqual(byTitle.get("Invented Sam"), {
          category: null,
          fields: {
            role: "Operations",
            email: "sam@example.test",
            emails: ["sam@example.test", "sam2@example.test"],
            phone: "+47 900 00 001",
            phones: ["+47 900 00 001", "+47 900 00 002"],
            tags: ["vip", "billing"],
          },
        });

        // Legacy v1 bundle (no cameFrom/tags/nickname/fieldLists, single email/phone)
        // still imports identically with zero problems, and an older reader stripping `fieldLists`
        // still imports the scalar contact cleanly.
        const legacyOrg = AvalonOrgId.make("org-legacy-v1");
        const legacyOwner = AvalonPersonId.make("owner-legacy-v1");
        yield* org(legacyOrg, "Legacy Restore", legacyOwner);
        const strippedLines = exportedLines.map((row) => {
          if (typeof row.entry === "object" && row.entry !== null && "fieldLists" in row.entry) {
            const { fieldLists: _ignored, ...olderEntry } = row.entry as Record<string, unknown>;
            return JSON.stringify({ entry: olderEntry });
          }
          return JSON.stringify(row);
        });
        const olderReader = yield* importer.apply(
          legacyOrg,
          legacyOwner,
          Stream.fromIterable(strippedLines),
        );
        assert.deepStrictEqual(olderReader.problems, []);
        assert.strictEqual(olderReader.clients.create, 1);
        assert.strictEqual(olderReader.entries.create, 1);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "carries unified handovers via AvalonHandovers.give and same-owner instructions, reports counts, and rolls back on plan (P1-49)",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        yield* org(from, "Invented Studio", owner);
        const sql = yield* SqlClient.SqlClient;
        const importer = yield* AvalonImport.AvalonImport;
        const otherMember = AvalonPersonId.make("member-other");
        const goneMember = AvalonPersonId.make("member-gone");

        // Source org: owner handle 'rhea', co-owner Meera, teammates Zoya (@mate), Dev (@other), Tara (@gone).
        yield* sql`UPDATE avalon_people SET handle = 'rhea', display_name = 'Rhea' WHERE org_id = ${from} AND person_id = ${owner}`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_money, sees_clients)
          VALUES (${coOwner}, ${from}, 'co', 'Meera', ${at}, 'co_owner', 0, 0),
            (${member}, ${from}, 'mate', 'Zoya', ${at}, 'member', 1, 1),
            (${otherMember}, ${from}, 'other', 'Dev', ${at}, 'member', 0, 1),
            (${goneMember}, ${from}, 'gone', 'Tara', ${at}, 'member', 1, 0)`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES ('chief-src', ${from}, 'Chief', 'lead', ${owner}, ${at}),
            ('fin-src', ${from}, 'Finance', 'lead', ${owner}, ${at}),
            ('ops-src', ${from}, 'Ops', 'lead', ${owner}, ${at}),
            ('extra-src', ${from}, 'Growth', 'lead', ${owner}, ${at})`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('chat-chief-src', ${from}, 'direct', ${`${owner}:chief-src`}, 0, ${at}),
            ('chat-fin-src', ${from}, 'direct', ${`${owner}:fin-src`}, 0, ${at}),
            ('chat-extra-src', ${from}, 'direct', ${`${owner}:extra-src`}, 0, ${at})`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, domain, charter, level_since, models_json, worker_projects_json, owner_chat_id)
          VALUES ('chief-src', ${from}, 'Chief', 'chief-of-staff', 'Run the day.', 0, '{}', '[]', 'chat-chief-src'),
            ('fin-src', ${from}, 'Finance', 'finance', 'Books.', 0, '{}', '[]', 'chat-fin-src'),
            ('extra-src', ${from}, 'Growth', 'growth', 'Sales.', 0, '{}', '[]', 'chat-extra-src')`;
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url, url_host,
            auth, reach, state, account_label, created_at, updated_at, removed_at)
          VALUES (${from}, 'conn-mail-src', 'google', 'Billing Gmail', 'builtin', NULL, 'gmail.googleapis.com',
              'oauth', 'open', 'active', 'billing@invented.example', ${NOW}, ${NOW}, NULL),
            (${from}, 'conn-removed-src', 'google', 'Old Gmail', 'builtin', NULL, 'gmail.googleapis.com',
              'oauth', 'open', 'active', 'old@invented.example', ${NOW}, ${NOW}, ${NOW})`;
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
          VALUES (${from}, ${member}, 'books', '', ${owner}, ${NOW}),
            (${from}, ${member}, 'mailbox', 'conn-mail-src', ${owner}, ${NOW}),
            (${from}, ${member}, 'mailbox', 'conn-removed-src', ${owner}, ${NOW})`;
        const secretToken = "ghp_INVENTED" + "I".repeat(28);
        yield* sql`INSERT INTO avalon_agent_instructions (org_id, agent_id, person_id, body, updated_at)
          VALUES (${from}, 'chief-src', ${owner}, 'Keep morning briefs under five bullets.', ${NOW}),
            (${from}, 'fin-src', ${owner}, 'List overdue invoices first.', ${NOW}),
            (${from}, 'extra-src', ${owner}, 'Keep outreach short.', ${NOW}),
            (${from}, 'ops-src', ${owner}, ${`Use token ${secretToken}`}, ${NOW}),
            (${from}, 'chief-src', ${coOwner}, ${`Meera private instruction ${CANARY}`}, ${NOW})`;

        const zip = yield* unzip(
          Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
        );
        const jsonl = zip.get("avalon-flow.jsonl")!.toString();
        assert.notInclude(jsonl, CANARY);
        assert.notInclude(jsonl, secretToken);
        assert.notInclude(jsonl, "old@invented.example");

        // Same owner handle 'rhea'; @mate Zoya already holds clients; @other is differently named
        // ('Arjun'); @gone is absent; Finance has a different existing instruction; Growth is absent.
        const targetOrg = AvalonOrgId.make("org-p149-target");
        const targetOwner = AvalonPersonId.make("owner-p149");
        const targetZoya = AvalonPersonId.make("zoya-p149");
        const targetArjun = AvalonPersonId.make("arjun-p149");
        yield* org(targetOrg, "Target Studio", targetOwner);
        yield* sql`UPDATE avalon_people SET handle = 'rhea', display_name = 'Rhea' WHERE org_id = ${targetOrg} AND person_id = ${targetOwner}`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_money, sees_clients)
          VALUES (${targetZoya}, ${targetOrg}, 'mate', 'Zoya', ${at}, 'member', 0, 1),
            (${targetArjun}, ${targetOrg}, 'other', 'Arjun', ${at}, 'member', 0, 0)`;
        yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url, url_host,
            auth, reach, state, account_label, created_at, updated_at, removed_at)
          VALUES (${targetOrg}, 'conn-mail-new', 'google', 'Billing Gmail', 'builtin', NULL, 'gmail.googleapis.com',
              'oauth', 'open', 'active', 'billing@invented.example', ${NOW}, ${NOW}, NULL)`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES ('chief-new', ${targetOrg}, 'Chief', 'lead', ${targetOwner}, ${at}),
            ('fin-new', ${targetOrg}, 'Finance', 'lead', ${targetOwner}, ${at})`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('chat-chief-new', ${targetOrg}, 'direct', ${`${targetOwner}:chief-new`}, 0, ${at}),
            ('chat-fin-new', ${targetOrg}, 'direct', ${`${targetOwner}:fin-new`}, 0, ${at})`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, domain, charter, level_since, models_json, worker_projects_json, owner_chat_id)
          VALUES ('chief-new', ${targetOrg}, 'Chief', 'chief-of-staff', 'Run the day.', 0, '{}', '[]', 'chat-chief-new'),
            ('fin-new', ${targetOrg}, 'Finance', 'finance', 'Books.', 0, '{}', '[]', 'chat-fin-new')`;
        yield* sql`INSERT INTO avalon_agent_instructions (org_id, agent_id, person_id, body, updated_at)
          VALUES (${targetOrg}, 'fin-new', ${targetOwner}, 'Existing finance rule.', ${NOW})`;

        // 1. plan (check) reports counts and persists NOTHING (handovers, flags, scopes, ops, instructions).
        const planned = yield* importer.plan(
          targetOrg,
          targetOwner,
          Stream.fromIterable(jsonl.split("\n")),
        );
        assert.deepStrictEqual(planned.problems, []);
        assert.deepStrictEqual(planned.handovers, { granted: 3, alreadyHeld: 1, leftOut: 2 });
        assert.deepStrictEqual(planned.instructions, { written: 1, alreadySet: 1, leftOut: 1 });
        assert.include(
          describeImport(planned),
          "Handovers: 3 to grant, 1 already held, 2 left out (undo does not take access back).",
        );
        assert.include(
          describeImport(planned),
          "Agent instructions: 1 to write, 1 already set, 1 left out (undo does not clear instructions).",
        );
        assert.lengthOf(yield* sql`SELECT * FROM avalon_handovers WHERE org_id = ${targetOrg}`, 0);
        assert.lengthOf(yield* sql`SELECT * FROM avalon_operations WHERE org_id = ${targetOrg}`, 0);
        assert.deepStrictEqual(
          yield* sql<{ seesMoney: number }>`SELECT sees_money AS "seesMoney" FROM avalon_people
            WHERE org_id = ${targetOrg} AND person_id = ${targetZoya}`,
          [{ seesMoney: 0 }],
        );
        assert.lengthOf(
          yield* sql`SELECT * FROM avalon_agent_instructions WHERE org_id = ${targetOrg} AND agent_id = 'chief-new'`,
          0,
        );

        // 2. apply grants through AvalonHandovers.give (syncing finance scope + operation audit rows),
        //    leaves differently-named @other (Arjun) ungranted, and keeps Finance's existing instruction.
        const applied = yield* importer.apply(
          targetOrg,
          targetOwner,
          Stream.fromIterable(jsonl.split("\n")),
        );
        assert.deepStrictEqual(applied.problems, []);
        assert.deepStrictEqual(applied.handovers, { granted: 3, alreadyHeld: 1, leftOut: 2 });
        assert.deepStrictEqual(applied.instructions, { written: 1, alreadySet: 1, leftOut: 1 });
        assert.include(
          describeImport(applied),
          "Handovers: 3 granted, 1 already held, 2 left out (undo does not take access back).",
        );
        assert.include(
          describeImport(applied),
          "Agent instructions: 1 written, 1 already set, 1 left out (undo does not clear instructions).",
        );
        assert.deepStrictEqual(
          yield* sql<{ personId: string; seesMoney: number; seesClients: number }>`
            SELECT person_id AS "personId", sees_money AS "seesMoney", sees_clients AS "seesClients"
            FROM avalon_people WHERE org_id = ${targetOrg} AND person_id IN (${targetZoya}, ${targetArjun})
            ORDER BY person_id`,
          [
            { personId: targetArjun, seesMoney: 0, seesClients: 0 },
            { personId: targetZoya, seesMoney: 1, seesClients: 1 },
          ],
        );
        assert.deepStrictEqual(
          yield* sql<{ personId: string; thing: string; scope: string; givenBy: string }>`
            SELECT person_id AS "personId", thing, scope, given_by AS "givenBy"
            FROM avalon_handovers WHERE org_id = ${targetOrg} ORDER BY thing, scope`,
          [
            { personId: targetZoya, thing: "books", scope: "", givenBy: targetOwner },
            {
              personId: targetZoya,
              thing: "mailbox",
              scope: "conn-mail-new",
              givenBy: targetOwner,
            },
          ],
        );
        // Product give path synced finance scope membership and wrote operation audit rows.
        const financeScope = yield* sql<{ personId: string }>`SELECT m.person_id AS "personId"
          FROM avalon_scope_members m
          WHERE m.org_id = ${targetOrg} AND m.scope_id = 'dept:finance'
            AND m.person_id = ${targetZoya}`;
        assert.lengthOf(financeScope, 1);
        const opsRows = yield* sql<{ operation: string; via: string; target: string | null }>`
          SELECT operation, via, target FROM avalon_operations
          WHERE org_id = ${targetOrg} AND operation = 'handovers.give' ORDER BY op_id`;
        assert.lengthOf(opsRows, 3);
        for (const op of opsRows) {
          assert.strictEqual(op.via, "import");
          assert.strictEqual(op.target, targetZoya);
        }
        assert.deepStrictEqual(
          yield* sql<{ agentId: string; body: string }>`SELECT agent_id AS "agentId", body
            FROM avalon_agent_instructions WHERE org_id = ${targetOrg} ORDER BY agent_id`,
          [
            { agentId: "chief-new", body: "Keep morning briefs under five bullets." },
            { agentId: "fin-new", body: "Existing finance rule." },
          ],
        );

        // 3. Different importing owner handle: instructions are left out, never written to another owner.
        const otherOwnerOrg = AvalonOrgId.make("org-p149-other-owner");
        const otherOwner = AvalonPersonId.make("owner-other-p149");
        yield* org(otherOwnerOrg, "Other Owner Studio", otherOwner);
        yield* sql`UPDATE avalon_people SET handle = 'someone-else', display_name = 'Alex'
          WHERE org_id = ${otherOwnerOrg} AND person_id = ${otherOwner}`;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES ('chief-other', ${otherOwnerOrg}, 'Chief', 'lead', ${otherOwner}, ${at})`;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('chat-chief-other', ${otherOwnerOrg}, 'direct', ${`${otherOwner}:chief-other`}, 0, ${at})`;
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, domain, charter, level_since, models_json, worker_projects_json, owner_chat_id)
          VALUES ('chief-other', ${otherOwnerOrg}, 'Chief', 'chief-of-staff', 'Run the day.', 0, '{}', '[]', 'chat-chief-other')`;
        const otherOwnerRes = yield* importer.apply(
          otherOwnerOrg,
          otherOwner,
          Stream.fromIterable(jsonl.split("\n")),
        );
        assert.deepStrictEqual(otherOwnerRes.instructions, {
          written: 0,
          alreadySet: 0,
          leftOut: 3,
        });
        assert.lengthOf(
          yield* sql`SELECT * FROM avalon_agent_instructions WHERE org_id = ${otherOwnerOrg}`,
          0,
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("brings every payment back as it was: cash, tax withheld, rate and credit note", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      yield* org(from, "Invented Studio", owner);
      yield* org(into, "Invented Studio Again", ownerInto);
      const sql = yield* SqlClient.SqlClient;
      const imports = yield* AvalonImport.AvalonImport;
      const records = yield* AvalonRecords.AvalonRecords;
      const notes = yield* CreditNotes.CreditNotes;
      const writer = { actor: { _tag: "person" as const, personId: owner }, via: "owner" as const };
      const inr = (rupees: number) => ({ minor: rupees * 100, currency: "INR" });
      const usd = (dollars: number) => ({ minor: dollars * 100, currency: "USD" });

      const { row: client } = yield* records.create(from, writer, {
        list: "clients",
        title: "Invented Acme",
        owner: writer.actor,
        originKey: "acme",
      });
      yield* presetList(from, "invoices", NOW);
      const invoice = Effect.fnUntraced(function* (key: string, amount: ReturnType<typeof inr>) {
        const { row } = yield* records.create(from, writer, {
          list: "invoices",
          title: `Invented ${key}`,
          owner: writer.actor,
          partyId: client.recordId,
          amount,
          originKey: key,
        });
        yield* Numbering.issue(from, writer, row.key);
        return row.key;
      });
      const taxed = yield* invoice("taxed", inr(100_000));
      const abroad = yield* invoice("abroad", usd(2_000));
      const credited = yield* invoice("credited", inr(50_000));
      const pay = (key: string, originKey: string, payment: Partial<AvalonRecords.PaymentInput>) =>
        records.pay(from, writer, key, {
          amount: inr(0),
          paidOn: "2026-11-05",
          originKey,
          ...payment,
        });
      yield* pay(taxed, "cash", { amount: inr(90_000) });
      yield* pay(taxed, "tds", { amount: inr(10_000), withheld: true });
      yield* pay(abroad, "wire", { amount: usd(1_000), received: inr(83_000), rate: "83.000000" });
      const { row: note } = yield* notes.draft(from, writer, {
        invoice: credited,
        amount: inr(20_000),
        reason: "Scope reduced",
        originKey: "scope",
      });
      yield* notes.issue(from, writer, note.key);
      const advance = (originKey: string, rupees: number, against?: string) =>
        Receipts.recordReceipt({
          orgId: from,
          writer,
          advance: {
            client: client.key,
            amount: inr(rupees),
            receivedOn: "2026-11-06",
            originKey,
          },
          against,
          extras: {},
        });
      yield* advance("kept", 5_000);
      yield* advance("used", 4_000, credited);

      const figures = Effect.fnUntraced(function* (orgId: AvalonOrgId) {
        const { owed, received, receivedThisFinancialYear, about, series, ...rest } =
          yield* moneySummary(orgId, NOW, AVALON_OWNER_LEVEL);
        const { tdsDeducted, tdsDeductedThisFinancialYear, spent } = rest;
        return {
          owed: owed.total,
          received,
          receivedThisFinancialYear,
          tdsDeducted,
          tdsDeductedThisFinancialYear,
          spent,
          about,
          series,
          runway: (yield* outlook(orgId, NOW)).runway,
        };
      });
      const before = yield* figures(from);
      assert.deepInclude(before, {
        owed: [inr(26_000), usd(1_000)],
        receivedThisFinancialYear: [inr(99_000), usd(1_000)],
        tdsDeductedThisFinancialYear: [inr(10_000)],
      });
      const zip = yield* unzip(
        Buffer.concat(yield* Stream.runCollect(yield* exportZip(from, owner))),
      );
      const lines = zip.get("avalon-flow.jsonl")!.toString().trimEnd().split("\n");
      const load = Effect.suspend(() => imports.apply(into, ownerInto, Stream.fromIterable(lines)));
      assert.deepStrictEqual((yield* load).problems, []);
      assert.deepStrictEqual(yield* figures(into), before);
      // What a receipt or credit note stands on is named by the keys it has there.
      const stands = (orgId: AvalonOrgId) => sql`SELECT r.title, i.title AS invoice,
          n.number, json_extract(r.fields_json, '$.number') AS shown, e.title AS paid
        FROM avalon_records r
        LEFT JOIN avalon_records i ON i.org_id = r.org_id
          AND i.key = json_extract(r.fields_json, '$.invoice')
        LEFT JOIN avalon_issued_numbers n ON n.org_id = r.org_id AND n.record_id = r.record_id
        LEFT JOIN avalon_record_payments p ON p.org_id = r.org_id
          AND p.payment_id = json_extract(r.fields_json, '$.payment')
        LEFT JOIN avalon_records e ON e.org_id = p.org_id AND e.record_id = p.record_id
        WHERE r.org_id = ${orgId} AND r.register_id IN ('receipts', 'credit_notes')
        ORDER BY n.number`;
      assert.lengthOf(yield* stands(from), 3);
      assert.deepStrictEqual(yield* stands(into), yield* stands(from));
      const again = yield* load;
      assert.deepStrictEqual([again.problems, again.payments.create], [[], 0]);
      assert.deepStrictEqual(yield* figures(into), before);

      // The credit is still the note's: voiding the note there gives the invoice its balance back.
      const [there] = yield* sql<{ key: string }>`SELECT key FROM avalon_records
        WHERE org_id = ${into} AND register_id = 'credit_notes'`;
      const undone = { apply: false, includeChanged: false };
      assert.deepStrictEqual(
        (yield* imports.undo(into, ownerInto, "avalon-export", undone)).kept,
        [],
      );
      yield* notes.voidEntry(
        into,
        { actor: { _tag: "person", personId: ownerInto }, via: "owner" },
        there!.key,
      );
      assert.deepStrictEqual((yield* figures(into)).owed, [inr(46_000), usd(1_000)]);
    }).pipe(Effect.provide(CreditNotes.layer.pipe(Layer.provideMerge(layer)))),
  );

  it.effect(
    "fails loudly on handover take-back or Money removal when chat services are absent",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_orgs VALUES (${from}, 'Invented Studio', ${at})`;
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access, sees_money)
          VALUES (${owner}, ${from}, 'rhea', 'Rhea', ${at}, 'owner', 1),
            (${member}, ${from}, 'mate', 'Zoya', ${at}, 'member', 1)`;
        yield* sql`INSERT INTO avalon_handovers (org_id, person_id, thing, scope, given_by, given_at)
          VALUES (${from}, ${member}, 'books', '', ${owner}, ${NOW})`;

        const handovers = yield* makeHandovers;

        const takeBackExit = yield* Effect.exit(
          handovers.takeBack(
            { orgId: from, personId: owner, via: "rpc" },
            { orgId: from, personId: member, thing: "money" },
          ),
        );
        if (!Exit.isFailure(takeBackExit))
          assert.fail("expected takeBack to fail without chat services");
        assert.include(String(Cause.squash(takeBackExit.cause)), "AvalonChatRepository");

        const switchExit = yield* Effect.exit(switchPlaces(from, member, { money: false }));
        if (!Exit.isFailure(switchExit))
          assert.fail("expected switchPlaces to fail without chat services");
        assert.include(String(Cause.squash(switchExit.cause)), "AvalonChatRepository");

        // Neither call mutated sees_money or avalon_handovers.
        assert.deepStrictEqual(
          yield* sql<{ seesMoney: number }>`SELECT sees_money AS "seesMoney" FROM avalon_people
            WHERE org_id = ${from} AND person_id = ${member}`,
          [{ seesMoney: 1 }],
        );
        assert.lengthOf(
          yield* sql`SELECT * FROM avalon_handovers WHERE org_id = ${from} AND person_id = ${member}`,
          1,
        );
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            AvalonPersistence.layer,
            Layer.succeed(AvalonRefreshObserver, { touch: () => Effect.void }),
          ).pipe(
            Layer.provideMerge(makeMigratedSqliteLayer()),
            Layer.provideMerge(NodeServices.layer),
            Layer.provideMerge(NodeCrypto.layer),
          ),
        ),
      ),
  );
});
