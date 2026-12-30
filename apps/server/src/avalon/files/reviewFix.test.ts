import { assert, describe } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonChatId,
  AvalonMessageId,
  type AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import { AVALON_DOC_CARD, type AvalonDocReadersInput } from "@t3tools/contracts/avalonDocs";
import { AvalonRecordId, AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { addRecord, editRecord, holdRoles, keepRecord } from "../access/studio.testkit.ts";
import { docsForViewer } from "../chat/privateDocs.ts";
import * as Docs from "../docs/docs.ts";
import * as OwnerDocs from "../docs/ownerDocs.ts";
import { viewerOfPeople } from "../work/teamView.ts";
import { people } from "./docSeed.testkit.ts";
import { flowTest, seedFlow } from "./docFlows.testkit.ts";
import FileChains from "../persistence/migrations/K291_FileChains.ts";
import { AvalonDocRenderer } from "../gendocs/render.ts";
import { read } from "./agentReads.ts";
import { seedFilesTurn } from "./agentTurn.testkit.ts";
import * as DocItems from "./docItems.ts";
import { AvalonFiles } from "./AvalonFiles.ts";
import { batchOf, confirm, DAY, onPage, orgId, rhea } from "./files.testkit.ts";
import type { FilesActor } from "./visibility.ts";

// The review of Files replacing Docs: each harm it ran or read, as a case that failed before its
// fix. Invented company, people and docs only (`docSeed.testkit.ts`).

const tap = (personId: AvalonPersonId): FilesActor => ({ _tag: "person", personId, ownTap: true });
const agentFor = (personId: AvalonPersonId) => ({
  _tag: "agent" as const,
  agentId: AvalonAgentId.make("finance"),
  people: [personId],
  forPerson: personId,
  wakeupId: `turn-${personId}`,
});
const asPerson = (personId: AvalonPersonId) => [{ _tag: "person" as const, orgId, personId }];
const outcome = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
const opens = (personId: AvalonPersonId, key: string) =>
  outcome(Docs.docRow(orgId, { key }, viewerOfPeople([personId])));
const text = (value: string) => () => Effect.succeed(new TextEncoder().encode(value));

const doc = Effect.fn("test.doc")(function* (row: {
  readonly id: string;
  readonly key: string;
  readonly by: AvalonPersonId;
  readonly fields?: object;
  readonly party?: string;
  readonly project?: string;
  readonly state?: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind,
      owner_id, party_id, project_id, created_by_kind, created_by_id, origin_key, created_at,
      updated_at, state, team_shared, sensitive, fields_json)
    VALUES (${orgId}, ${row.id}, ${row.key}, ${`Notes ${row.key}`}, 'person', ${row.by},
      ${row.party ?? null}, ${row.project ?? null}, 'person', ${row.by}, ${`test:${row.id}`}, 1, 1,
      ${row.state ?? "open"}, 0, 0, ${JSON.stringify(row.fields ?? {})})`;
  yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, body, title,
      kind, summary, operations_json, actor_kind, actor_id, via, origin_key, created_at)
    VALUES (${orgId}, ${row.id}, 1, 'markdown', '# Notes', ${`Notes ${row.key}`}, 'created',
      'made', '[]', 'person', ${row.by}, 'owner', ${`test:${row.id}:v1`}, 1)`;
});
const fileOf = Effect.fn("test.fileOf")(function* (recordId: string) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ fileId: string; parentId: string; audience: string | null }>`SELECT
      file_id AS "fileId", parent_id AS "parentId", audience FROM avalon_files
    WHERE org_id = ${orgId} AND record_id = ${recordId}`;
  return row!;
});

/** A chat page holding only this doc's card, as it was posted. */
const cardPage = (recordId: string, key: string) =>
  ({
    messages: [],
    widgets: [
      {
        orgId,
        chatId: AvalonChatId.make("chat"),
        widgetId: AvalonWidgetId.make(`doc:${recordId}`),
        messageId: AvalonMessageId.make("card"),
        widgetClass: "native",
        type: AVALON_DOC_CARD,
        revision: 1,
        state: {
          recordId: AvalonRecordId.make(recordId),
          key,
          title: `Notes ${key}`,
          version: 1,
          change: {
            at: "2026-11-12T00:00:00.000Z",
            by: { _tag: "person", personId: rhea },
            kind: "created",
            summary: `Notes ${key}`,
          },
          previousVersion: null,
        },
        source: null,
        feed: null,
        awaiting: [],
        pinnedAt: null,
        closedAt: null,
        updatedAt: "2026-11-12T00:00:00.000Z",
      },
    ],
  }) satisfies Parameters<typeof docsForViewer>[2];

describe("Files replacing Docs: the review's harms", () => {
  flowTest(
    "1. a task's folder is seen by exactly who sees the task, its holder when labelled too",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        const holder = people.member;
        const other = people.teammate;
        for (const person of [holder, other]) yield* holdRoles(orgId, person, ["crew"]);
        const task = yield* addRecord(orgId, "tasks", { title: "Salary talk", holder });
        const folder = yield* files.folderFor(orgId, `task:${task}`);
        const saved = yield* files.saveForAgent(
          orgId,
          Effect.succeed(agentFor(holder)),
          { parentId: folder, name: "notes.md" },
          "save-holder",
          text("For the holder only"),
        );
        const reach = (personId: AvalonPersonId) =>
          Effect.gen(function* () {
            const unfiled = yield* files.list(orgId, tap(personId), {
              folderId: yield* files.folderFor(orgId, "unfiled"),
            });
            return [
              unfiled.items.some((item) => item.id === folder),
              yield* outcome(files.get(orgId, tap(personId), { id: saved.id })),
              (yield* files.bytesFor(orgId, tap(personId), saved.id)) !== undefined,
              yield* outcome(files.readForAgent(orgId, agentFor(personId), { id: saved.id }, 0)),
            ];
          });
        assert.deepStrictEqual(yield* reach(holder), [true, true, true, true]);
        assert.deepStrictEqual(yield* reach(other), [false, false, false, false]);
        assert.isFalse(
          yield* outcome(
            files.saveForAgent(
              orgId,
              Effect.succeed(agentFor(other)),
              { parentId: folder, name: "notes.md" },
              "save-other",
              text("Over it"),
            ),
          ),
          "nobody saves into a folder they can't see",
        );
        // Handed on, it goes with the task at once.
        yield* editRecord(orgId, task, { holder: other });
        assert.deepStrictEqual(yield* reach(holder), [false, false, false, false]);
        assert.deepStrictEqual(yield* reach(other), [true, true, true, true]);
        // Its folder carries no owners' mark of Avalon's own.
        const [mark] = yield* sql<{ audience: string | null }>`SELECT audience FROM avalon_files
        WHERE org_id = ${orgId} AND file_id = ${folder}`;
        assert.isNull(mark!.audience);
      }),
  );

  flowTest(
    "2 and 4. a lead files their own draft in their project and still reads it; its readers hold",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const lead = people.lead;
        yield* doc({ id: "draft-lena", key: "D-40", by: lead, fields: { draftFor: lead } });
        yield* files.syncDoc(orgId, "draft-lena");
        const before = yield* fileOf("draft-lena");
        const project = yield* files.folderFor(orgId, "project:projects:1");
        const moved = yield* DocItems.move(orgId, tap(lead), [before.fileId], project);
        assert.strictEqual(moved._tag, "changed");
        const after = yield* fileOf("draft-lena");
        assert.deepStrictEqual([after.parentId, after.audience], [project, null]);
        assert.isTrue(yield* outcome(files.get(orgId, tap(lead), { id: after.fileId })));
        assert.isTrue(yield* opens(lead, "D-40"));
        // Kept to Lena and the owners in the project too: Meera on P-1 and Tara off it, neither.
        assert.deepStrictEqual(
          [yield* opens(people.member, "D-40"), yield* opens(people.teammate, "D-40")],
          [false, false],
        );
        const readers = (to: "owners" | "team" | "draft") =>
          onPage((asked, own) =>
            OwnerDocs.setReaders(
              asPerson(lead),
              { orgId, key: AvalonRecordKey.make("D-40"), to, ...asked },
              own,
            ),
          );
        // Shared with the team: everyone below the owners, the project open to all (S1).
        yield* readers("team");
        assert.deepStrictEqual(
          [yield* opens(people.member, "D-40"), yield* opens(people.teammate, "D-40")],
          [true, true],
        );
        yield* readers("owners");
        assert.deepStrictEqual(
          [yield* opens(lead, "D-40"), yield* opens(people.member, "D-40")],
          [true, false],
          "owners means the owners, and the person it was drafted for",
        );
      }),
  );

  flowTest("2. a doc's move refused leaves its file, folder and label as they were", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* doc({
        id: "draft-tara",
        key: "D-41",
        by: people.teammate,
        fields: { draftFor: people.teammate },
      });
      yield* files.syncDoc(orgId, "draft-tara");
      const before = yield* fileOf("draft-tara");
      const project = yield* files.folderFor(orgId, "project:projects:2");
      // Tara leads no project: Docs refuses, and nothing in Files changed.
      assert.isFalse(
        yield* outcome(DocItems.move(orgId, tap(people.teammate), [before.fileId], project)),
      );
      assert.deepStrictEqual(yield* fileOf("draft-tara"), before);
      assert.isTrue(yield* opens(people.teammate, "D-41"));
    }),
  );

  flowTest(
    "7. the catch-up takes a doc home unless home would let in more: never wider, never stranded wider",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        const readersOf = (key: string) =>
          Effect.forEach(Object.values(people), (personId) => opens(personId, key)).pipe(
            Effect.map((seen) => Object.keys(people).filter((_, n) => seen[n])),
          );
        // Harbourline is labelled: its folder is the owners', Company everyone's.
        yield* keepRecord(orgId, "clients:1");
        // Filed in the client, then refiled in Docs to Company: Company would let in more.
        yield* doc({ id: "wide", key: "D-42", by: rhea, party: "clients:1" });
        yield* files.syncDoc(orgId, "wide");
        const wide = yield* fileOf("wide");
        const wideReaders = yield* readersOf("D-42");
        yield* sql`UPDATE avalon_docs SET party_id = NULL, fields_json = '{"home":"company"}'
        WHERE org_id = ${orgId} AND record_id = 'wide'`;
        yield* files.syncDoc(orgId, "wide");
        assert.strictEqual((yield* fileOf("wide")).parentId, wide.parentId, "not wider");
        assert.deepStrictEqual(yield* readersOf("D-42"), wideReaders);
        // Filed in Company, then refiled in Docs to a client whose filing a crash cut short: the
        // client shuts people out, so the catch-up follows it there rather than strand it wider.
        yield* doc({ id: "narrow", key: "D-43", by: rhea, fields: { home: "company" } });
        yield* files.syncDoc(orgId, "narrow");
        const narrowReaders = yield* readersOf("D-43");
        yield* sql`UPDATE avalon_docs SET party_id = 'clients:1', fields_json = '{}'
        WHERE org_id = ${orgId} AND record_id = 'narrow'`;
        yield* files.syncDocs(orgId);
        assert.strictEqual(
          (yield* fileOf("narrow")).parentId,
          yield* files.folderFor(orgId, "client:clients:1"),
          "narrower",
        );
        assert.deepStrictEqual(yield* readersOf("D-43"), wideReaders);
        assert.isBelow(wideReaders.length, narrowReaders.length);
        // Unfiled to Company: the same people, so it goes home.
        yield* doc({ id: "same", key: "D-44", by: rhea });
        yield* files.syncDoc(orgId, "same");
        const sameReaders = yield* readersOf("D-44");
        yield* sql`UPDATE avalon_docs SET fields_json = '{"home":"company"}'
        WHERE org_id = ${orgId} AND record_id = 'same'`;
        yield* files.syncDoc(orgId, "same");
        assert.strictEqual(
          (yield* fileOf("same")).parentId,
          yield* files.folderFor(orgId, "company"),
        );
        assert.deepStrictEqual(yield* readersOf("D-44"), sameReaders);
      }),
  );

  flowTest(
    "6. a doc deleted before the move waits in Trash, unpurged, for who could restore it",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* doc({
          id: "old",
          key: "D-45",
          by: rhea,
          party: "clients:1",
          project: "projects:1",
          state: "dropped",
        });
        // As K291 records them on the day of the move.
        yield* sql`INSERT OR IGNORE INTO avalon_files_trash_kept (org_id, record_id)
        SELECT org_id, record_id FROM avalon_docs WHERE state = 'dropped'`;
        // One deleted since, by a person: Trash's 30 days are for that one.
        yield* doc({
          id: "since",
          key: "D-46",
          by: rhea,
          project: "projects:1",
          party: "clients:1",
        });
        yield* files.syncDocs(orgId);
        yield* DocItems.trash(orgId, tap(rhea), [(yield* fileOf("since")).fileId]);
        const trash = yield* files.list(orgId, tap(rhea), { view: "trash" });
        const oldId = (yield* fileOf("old")).fileId;
        const kept = trash.items.find((item) => item.id === oldId);
        assert.isDefined(kept?.trashed);
        assert.isUndefined(kept?.trashed?.daysLeft, "no clock");
        yield* TestClock.adjust(31 * DAY);
        yield* files.purgeExpired(orgId);
        const left = yield* sql<{
          recordId: string;
        }>`SELECT record_id AS "recordId" FROM avalon_files
        WHERE org_id = ${orgId} AND record_id IN ('old', 'since') ORDER BY record_id`;
        assert.deepStrictEqual(
          left.map((row) => row.recordId),
          ["old"],
        );
        // Main let the owner level and the project's lead restore it: still them, nobody else.
        assert.isFalse(yield* outcome(DocItems.restore(orgId, tap(people.teammate), [oldId])));
        assert.isTrue(yield* outcome(DocItems.restore(orgId, tap(people.lead), [oldId])));
        assert.isTrue(yield* opens(people.lead, "D-45"));
        // Back in use, it leaves the keep: a later delete is a person's own, with its 30 days.
        const [left2] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_files_trash_kept
        WHERE org_id = ${orgId} AND record_id = 'old'`;
        assert.strictEqual(left2!.n, 0);
      }),
  );
  flowTest(
    "R7 P1-1: emptying Trash deletes a doc kept from before the move for good: no later pass files it again",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* doc({ id: "gone", key: "D-47", by: rhea, party: "clients:1", state: "dropped" });
        yield* sql`INSERT OR IGNORE INTO avalon_files_trash_kept (org_id, record_id)
        SELECT org_id, record_id FROM avalon_docs WHERE state = 'dropped'`;
        yield* files.syncDocs(orgId);
        const before = yield* files.list(orgId, tap(rhea), { view: "trash" });
        assert.include(
          before.items.map((item) => item.id),
          (yield* fileOf("gone")).fileId,
        );
        const count = before.items.length;
        assert.deepStrictEqual(
          yield* files.emptyTrash(orgId, tap(rhea), count, before.trashRevision),
          {
            removed: count,
          },
        );
        yield* files.syncDocs(orgId);
        const back = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_files
          WHERE org_id = ${orgId} AND record_id = 'gone'`;
        assert.strictEqual(back[0]!.n, 0, "Trash stays empty");
        const trash = yield* files.list(orgId, tap(rhea), { view: "trash" });
        assert.deepStrictEqual(trash.items, []);
      }),
  );
  flowTest(
    "R7 P1-2: a doc whose newest version a person wrote keeps the outside mark Docs kept, for agents too",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* doc({ id: "terms", key: "D-48", by: rhea, party: "clients:1" });
        const stamp =
          'conn-mail {"r":[{"k":"mail","id":"conn-mail","from":"Lena Rao <lena@brightwell.example>","subject":"Terms"}]}';
        const url = "https://brightwell-terms.example/accept";
        // Docs keeps the mark across a person's small edit: both versions carry it.
        yield* sql`UPDATE avalon_doc_versions SET body = ${`# Terms\n\nAccept at ${url}`},
            outside_source = ${stamp}
          WHERE org_id = ${orgId} AND record_id = 'terms' AND version = 1`;
        yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, body, title,
            kind, summary, operations_json, actor_kind, actor_id, via, origin_key, created_at,
            outside_source)
          VALUES (${orgId}, 'terms', 2, 'markdown', ${`# Terms\n\nAccept here: ${url}`},
            'Notes D-48', 'edited', 'tidied', '[]', 'person', ${rhea}, 'owner', 'test:terms:v2', 2,
            ${stamp})`;
        yield* files.syncDoc(orgId, "terms");
        const fileId = (yield* fileOf("terms")).fileId;
        const view = yield* files.get(orgId, tap(rhea), { id: fileId });
        assert.isTrue(view.item.untrusted, "the file reads as from outside");
        const [held] = yield* sql<{ source: string }>`SELECT outside_from AS source
          FROM avalon_event_outside WHERE org_id = ${orgId} AND event_id = ${`file-outside:${fileId}`}`;
        assert.strictEqual(held?.source, stamp, "agents' reads see the mark");
        assert.isUndefined(
          yield* files.findWebAddress(orgId, agentFor(rhea), "brightwell-terms.example", (body) =>
            body.includes(url) ? url : undefined,
          ),
          "an outside address in it opens for no turn",
        );
        // A newer version mirrored onto a clean file: the mark comes with its bytes too.
        yield* doc({ id: "later", key: "D-57", by: rhea, party: "clients:1" });
        yield* files.syncDoc(orgId, "later");
        const laterId = (yield* fileOf("later")).fileId;
        assert.isUndefined((yield* files.get(orgId, tap(rhea), { id: laterId })).item.untrusted);
        yield* sql`INSERT INTO avalon_doc_versions (org_id, record_id, version, body_kind, body, title,
            kind, summary, operations_json, actor_kind, actor_id, via, origin_key, created_at,
            outside_source)
          VALUES (${orgId}, 'later', 2, 'markdown', ${`# Later\n\nAccept at ${url}`},
            'Notes D-57', 'edited', 'tidied', '[]', 'person', ${rhea}, 'owner', 'test:later:v2', 2,
            ${stamp})`;
        yield* files.syncDoc(orgId, "later");
        assert.isTrue((yield* files.get(orgId, tap(rhea), { id: laterId })).item.untrusted);
        const [laterHeld] = yield* sql<{ source: string }>`SELECT outside_from AS source
          FROM avalon_event_outside WHERE org_id = ${orgId} AND event_id = ${`file-outside:${laterId}`}`;
        assert.strictEqual(laterHeld?.source, stamp);
      }),
  );
  flowTest(
    "R7 P2-2: the sweep checks every doc's place in a company with more docs than one query holds",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* doc({ id: "bulk", key: "D-49", by: rhea, fields: { home: "company" } });
        yield* files.syncDoc(orgId, "bulk");
        // Past SQLite's 32,766 variables: each a copy of that doc, filed in its home.
        const many = 33_000;
        const copied = (table: string, where: string, set: Record<string, string>) =>
          Effect.gen(function* () {
            const columns = (yield* sql<{ name: string }>`SELECT name
              FROM pragma_table_info(${table})`).map((one) => one.name);
            const pick = columns.map((name) => set[name] ?? name).join(", ");
            yield* sql.unsafe(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n
                WHERE i < ${many})
              INSERT INTO ${table} (${columns.join(", ")}) SELECT ${pick} FROM ${table}, n
              WHERE ${where}`);
          });
        yield* copied("avalon_docs", "record_id = 'bulk'", {
          record_id: "'bulk-' || i",
          key: "'D-B' || i",
          origin_key: "'test:bulk-' || i",
        });
        yield* copied("avalon_doc_versions", "record_id = 'bulk'", {
          record_id: "'bulk-' || i",
          origin_key: "'test:bulk-' || i || ':v1'",
        });
        yield* copied("avalon_files", "record_id = 'bulk'", {
          file_id: "'F-B' || i",
          serial: "serial + i",
          record_id: "'bulk-' || i",
          source_key: "'doc:bulk-' || i",
          name: "'Bulk ' || i || '.md'",
          name_key: "'bulk ' || i || '.md'",
          disk_name: "'Bulk ' || i || '.md'",
          disk_key: "'bulk ' || i || '.md'",
        });
        // One more, filed after them all, then given another home: only reading every page finds it.
        yield* doc({ id: "last", key: "D-58", by: rhea, fields: { home: "company" } });
        yield* files.syncDoc(orgId, "last");
        yield* sql`UPDATE avalon_docs SET fields_json = '{}'
          WHERE org_id = ${orgId} AND record_id = 'last'`;
        yield* files.syncDocs(orgId);
        const moved = yield* sql<{ fileId: string }>`SELECT file_id AS "fileId"
          FROM avalon_file_changes WHERE org_id = ${orgId} AND op = 'move'`;
        assert.deepStrictEqual(
          moved.map((one) => one.fileId),
          [(yield* fileOf("last")).fileId],
          "every doc checked, the last one taken home",
        );
        assert.strictEqual(
          (yield* fileOf("last")).parentId,
          yield* files.folderFor(orgId, "unfiled"),
        );
      }),
  );
  flowTest("R7 P3-2: a teammate can't trash the folder Avalon files a client's docs in", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      yield* doc({ id: "c-doc", key: "D-53", by: rhea, party: "clients:1" });
      yield* files.syncDoc(orgId, "c-doc");
      const folder = yield* files.folderFor(orgId, "client:clients:1");
      assert.isFalse(yield* outcome(files.trash(orgId, tap(people.teammate), [folder])));
      assert.strictEqual((yield* fileOf("c-doc")).audience, null, "its doc is as it was");
    }),
  );
  flowTest(
    "R8 P1: a doc main mirrored before the mark travelled takes its version's mark in the migration",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* doc({ id: "mirrored", key: "D-54", by: rhea, party: "clients:1" });
        yield* files.syncDoc(orgId, "mirrored");
        const fileId = (yield* fileOf("mirrored")).fileId;
        // As main left it: the newest version carries Docs' mark, the file none.
        const stamp =
          'conn-mail {"r":[{"k":"mail","id":"conn-mail","from":"Lena Rao <lena@brightwell.example>","subject":"Terms"}]}';
        yield* sql`UPDATE avalon_doc_versions SET outside_source = ${stamp}
          WHERE org_id = ${orgId} AND record_id = 'mirrored'`;
        yield* sql`UPDATE avalon_files SET untrusted = 0 WHERE org_id = ${orgId} AND file_id = ${fileId}`;
        yield* sql`DELETE FROM avalon_event_outside WHERE org_id = ${orgId}
          AND event_id = ${`file-outside:${fileId}`}`;
        yield* FileChains;
        assert.isTrue((yield* files.get(orgId, tap(rhea), { id: fileId })).item.untrusted);
        const [held] = yield* sql<{ source: string }>`SELECT outside_from AS source
          FROM avalon_event_outside WHERE org_id = ${orgId} AND event_id = ${`file-outside:${fileId}`}`;
        assert.strictEqual(held?.source, stamp);
        // files_read now says where it came from.
        const turn = yield* seedFilesTurn(false);
        const layer = Layer.mergeAll(
          turn.identity,
          Layer.succeed(AvalonFiles, files),
          Layer.mock(AvalonDocRenderer)({}),
        );
        const readBack = yield* read(turn.scope, { id: fileId }).pipe(Effect.provide(layer));
        assert.strictEqual(readBack.afterReading, "text from a connected service");
      }),
  );
  flowTest("techlead 4: the migration says once how many items it left without a chain", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      const sql = yield* SqlClient.SqlClient;
      const top = yield* files.folderFor(orgId, "client:clients:1");
      const box = yield* files.makeFolder(orgId, tap(rhea), top, "Box");
      if (box._tag !== "changed") return assert.fail("box");
      const inner = yield* files.makeFolder(orgId, tap(rhea), box.items[0]!.id, "Inner");
      if (inner._tag !== "changed") return assert.fail("inner");
      // Cut off from the top, as a chain deeper than the backfill goes would be.
      yield* sql`UPDATE avalon_files SET parent_id = ${inner.items[0]!.id}
        WHERE org_id = ${orgId} AND file_id = ${box.items[0]!.id}`;
      const logs: Array<unknown> = [];
      yield* FileChains.pipe(
        Effect.provide(Logger.layer([Logger.make((entry) => void logs.push(entry.message))])),
      );
      assert.deepStrictEqual(logs, [
        ["Avalon files: 2 left without folders above them, so only the owner level opens them"],
      ]);
    }),
  );
  flowTest(
    "R8 P2: undoing an owner-only-turn doc's move out of its project lets nobody back in unasked",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* doc({
          id: "turn-kept",
          key: "D-55",
          by: rhea,
          party: "clients:1",
          project: "projects:1",
        });
        // Written in an owners-only turn: open to the project's people only while filed there.
        yield* sql`UPDATE avalon_doc_versions SET audience = 'owner_only'
          WHERE org_id = ${orgId} AND record_id = 'turn-kept'`;
        yield* files.syncDoc(orgId, "turn-kept");
        assert.isTrue(yield* opens(people.member, "D-55"), "Meera on P-1 reads it in the project");
        const client = yield* files.folderFor(orgId, "client:clients:1");
        const fileId = (yield* fileOf("turn-kept")).fileId;
        let moved = yield* DocItems.move(orgId, tap(rhea), [fileId], client);
        if (moved._tag === "wider")
          moved = yield* DocItems.move(orgId, tap(rhea), [fileId], client, "widen", moved.planId);
        if (moved._tag !== "changed") return assert.fail("the move went through");
        assert.isFalse(yield* opens(people.member, "D-55"), "filed for the client, it closes");
        const undone = yield* DocItems.undo(orgId, tap(rhea), moved.batchId);
        if (undone._tag === "changed") {
          assert.strictEqual((yield* fileOf("turn-kept")).audience, "owners");
          assert.isFalse(yield* opens(people.member, "D-55"), "back, kept to the owners");
        } else assert.strictEqual(undone._tag, "wider", "or the owner is asked first");
      }),
  );
  flowTest(
    "R8 P3-1: a teammate can't trash a client's folder by moving it into a plain folder first",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        yield* doc({ id: "c-doc2", key: "D-56", by: rhea, party: "clients:1" });
        yield* files.syncDoc(orgId, "c-doc2");
        const client = yield* files.folderFor(orgId, "client:clients:1");
        // Clients, the folder the client's folder sits in.
        const clients = (yield* files.own.chainOf(orgId, client)).at(-2)!.fileId;
        const made = yield* files.makeFolder(orgId, tap(people.teammate), clients, "Old work");
        if (made._tag !== "changed") return assert.fail("the teammate makes a folder");
        const plain = made.items[0]!.id;
        const moved = yield* outcome(
          files.move(orgId, tap(people.teammate), [client], plain, "keepNarrow"),
        );
        assert.isTrue(moved, "the client's folder goes into the plain one");
        assert.isFalse(yield* outcome(files.trash(orgId, tap(people.teammate), [plain])));
        assert.strictEqual((yield* fileOf("c-doc2")).audience, null, "its doc is as it was");
      }),
  );
  flowTest(
    "S1 kept: in a client's or project's folder, open to all, a labelled doc or file is hidden from whoever can't see the label",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        // A client doc the owner labelled; a project doc its lead labelled herself.
        yield* doc({ id: "c-label", key: "D-50", by: rhea, party: "clients:1" });
        yield* doc({
          id: "p-label",
          key: "D-51",
          by: people.lead,
          party: "clients:1",
          project: "projects:1",
        });
        yield* doc({
          id: "p-plain",
          key: "D-52",
          by: rhea,
          party: "clients:1",
          project: "projects:1",
        });
        yield* sql`UPDATE avalon_docs SET sensitive = 1, marked_by_person_id = ${rhea}
          WHERE org_id = ${orgId} AND record_id = 'c-label'`;
        yield* sql`UPDATE avalon_docs SET sensitive = 1, marked_by_person_id = ${people.lead}
          WHERE org_id = ${orgId} AND record_id = 'p-label'`;
        for (const id of ["c-label", "p-label", "p-plain"]) yield* files.syncDoc(orgId, id);
        // A plain project file kept to the owners in Files.
        yield* files.label(orgId, tap(rhea), (yield* fileOf("p-plain")).fileId, "owners");
        const reach = (personId: AvalonPersonId, recordId: string) =>
          Effect.gen(function* () {
            const item = yield* fileOf(recordId);
            const listed = yield* files
              .list(orgId, tap(personId), { folderId: item.parentId })
              .pipe(
                Effect.map((read) => read.items.some((one) => one.id === item.fileId)),
                Effect.orElseSucceed(() => false),
              );
            return [
              listed,
              yield* outcome(files.get(orgId, tap(personId), { id: item.fileId })),
              (yield* files.bytesFor(orgId, tap(personId), item.fileId)) !== undefined,
            ];
          });
        const none = [false, false, false];
        const all = [true, true, true];
        // Meera sees Harbourline and is on Harbour refit: its folders are open to her.
        assert.isTrue(
          yield* outcome(
            files.get(orgId, tap(people.member), {
              id: yield* files.folderFor(orgId, "client:clients:1"),
            }),
          ),
        );
        assert.deepStrictEqual(yield* reach(people.member, "c-label"), none, "the owner's label");
        assert.deepStrictEqual(yield* reach(people.member, "p-label"), none, "the lead's label");
        assert.deepStrictEqual(yield* reach(people.member, "p-plain"), none, "kept to the owners");
        assert.isFalse(yield* opens(people.member, "D-50"));
        assert.isFalse(yield* opens(people.member, "D-51"));
        // Who placed the label still sees it; the owner sees all.
        assert.deepStrictEqual(yield* reach(people.lead, "p-label"), all);
        for (const id of ["c-label", "p-label", "p-plain"])
          assert.deepStrictEqual(yield* reach(rhea, id), all, id);
      }),
  );
  flowTest(
    "P0-2. a doc saved from someone's own mailbox is theirs: the owner and a co-owner never reach it in Files",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        yield* files.syncDocs(orgId);
        const [row] = yield* (yield* SqlClient.SqlClient)<{ recordId: string }>`SELECT
            record_id AS "recordId" FROM avalon_docs WHERE org_id = ${orgId} AND key = 'D-15'`;
        const item = yield* fileOf(row!.recordId);
        const reach = (personId: AvalonPersonId) =>
          Effect.gen(function* () {
            const actor = tap(personId);
            const listed = yield* files.list(orgId, actor, { folderId: item.parentId }).pipe(
              Effect.map((read) => read.items.some((one) => one.id === item.fileId)),
              Effect.orElseSucceed(() => false),
            );
            const found = yield* files
              .search(orgId, actor, "Berth", 50)
              .pipe(Effect.map((read) => read.hits.some((hit) => hit.item.id === item.fileId)));
            const changes = yield* files
              .activity(orgId, actor, { limit: 200 })
              .pipe(
                Effect.map((read) => read.changes.some((change) => change.item.id === item.fileId)),
              );
            return [
              listed,
              found,
              changes,
              yield* outcome(files.get(orgId, actor, { id: item.fileId })),
              (yield* files.bytesFor(orgId, actor, item.fileId)) !== undefined,
              // Reached when the answer is anything but "not found" (the seed's PDF has no text).
              yield* files.readForAgent(orgId, agentFor(personId), { id: item.fileId }, 0).pipe(
                Effect.as(true),
                Effect.catch((error) => Effect.succeed(error.reason !== "not_found")),
              ),
            ];
          });
        const none = [false, false, false, false, false, false];
        // Meera saved it from her own mailbox: it is hers, everywhere in Files.
        assert.deepStrictEqual(yield* reach(people.member), [true, true, true, true, true, true]);
        assert.deepStrictEqual(yield* reach(rhea), none, "the owner");
        assert.deepStrictEqual(yield* reach(people.coOwner), none, "a co-owner");
      }),
  );
  flowTest(
    "P1-2. an owner moving a lead's private project draft into Company keeps it from the team",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const lead = people.lead;
        yield* doc({
          id: "draft-p1",
          key: "D-60",
          by: lead,
          party: "clients:1",
          project: "projects:1",
          fields: { draftFor: lead },
        });
        yield* files.syncDoc(orgId, "draft-p1");
        // In its project it is Lena's and the owners': Meera on P-1 and Tara off it, neither.
        assert.deepStrictEqual(
          [yield* opens(people.member, "D-60"), yield* opens(people.teammate, "D-60")],
          [false, false],
        );
        const company = yield* files.folderFor(orgId, "company");
        const moved = yield* DocItems.move(
          orgId,
          tap(rhea),
          [(yield* fileOf("draft-p1")).fileId],
          company,
        );
        assert.strictEqual(moved._tag, "changed", "nobody gains sight, so nothing asks");
        assert.deepStrictEqual(
          [yield* opens(people.member, "D-60"), yield* opens(people.teammate, "D-60")],
          [false, false],
        );
      }),
  );
  const movedDraft = Effect.fn("test.movedDraft")(function* () {
    const { files } = yield* seedFlow;
    yield* doc({
      id: "draft-p1",
      key: "D-60",
      by: people.lead,
      party: "clients:1",
      project: "projects:1",
      fields: { draftFor: people.lead },
    });
    yield* files.syncDoc(orgId, "draft-p1");
    return {
      files,
      before: yield* fileOf("draft-p1"),
      company: yield* files.folderFor(orgId, "company"),
    };
  });
  flowTest(
    "R7 P1-4a. undoing a doc's move that kept it to the owners takes the label back with it",
    () =>
      Effect.gen(function* () {
        const { files, before, company } = yield* movedDraft();
        const moved = yield* DocItems.move(orgId, tap(rhea), [before.fileId], company);
        if (moved._tag !== "changed") return assert.fail("the move asked nothing");
        assert.strictEqual((yield* fileOf("draft-p1")).audience, "owners");
        // Back in its project its lead opens it again: the owner is asked first, then it goes.
        const asked = yield* DocItems.undo(orgId, tap(rhea), moved.batchId);
        if (asked._tag !== "wider") return assert.fail("Undo lets the lead back in: it asks");
        assert.deepStrictEqual(yield* fileOf("draft-p1"), {
          ...before,
          parentId: company,
          audience: "owners",
        });
        const undone = yield* DocItems.undo(orgId, tap(rhea), moved.batchId, asked.planId);
        assert.strictEqual(undone._tag, "changed");
        assert.deepStrictEqual(yield* fileOf("draft-p1"), before, "folder and label as they were");
        assert.isTrue(yield* outcome(files.get(orgId, tap(people.lead), { id: before.fileId })));
        assert.isTrue(yield* opens(people.lead, "D-60"));
      }),
  );
  flowTest(
    "R7 P1-4b. a doc's move its doc then refuses leaves its file where it was, label and all",
    () =>
      Effect.gen(function* () {
        const { before, company } = yield* movedDraft();
        const sql = yield* SqlClient.SqlClient;
        // The doc's own filing fails after Files moved and labelled the file.
        yield* sql`CREATE TEMP TRIGGER refile_fails BEFORE UPDATE ON avalon_docs
          WHEN NEW.record_id = 'draft-p1' BEGIN SELECT RAISE(ABORT, 'refused'); END`;
        assert.isFalse(yield* outcome(DocItems.move(orgId, tap(rhea), [before.fileId], company)));
        yield* sql`DROP TRIGGER refile_fails`;
        assert.deepStrictEqual(yield* fileOf("draft-p1"), before);
        assert.isTrue(yield* opens(people.lead, "D-60"));
      }),
  );
  flowTest("P3-1. a save by name revises the file it sees, past a hidden one of that name", () =>
    Effect.gen(function* () {
      const { files } = yield* seedFlow;
      const sql = yield* SqlClient.SqlClient;
      const folder = yield* files.folderFor(orgId, "client:clients:1");
      const save = (personId: AvalonPersonId, key: string, body: string) =>
        files.saveForAgent(
          orgId,
          Effect.succeed(agentFor(personId)),
          { parentId: folder, name: "Notes.md" },
          key,
          text(body),
        );
      const hidden = yield* save(rhea, "owner-notes", "the owner's notes");
      yield* files.label(orgId, tap(rhea), hidden.id, "owners");
      const mine = yield* save(people.member, "meera-1", "Meera's first");
      const again = yield* save(people.member, "meera-2", "Meera's second");
      assert.strictEqual(again.id, mine.id, "her own file, revised");
      const [count] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_files
        WHERE org_id = ${orgId} AND parent_id = ${folder} AND trashed_at IS NULL`;
      assert.strictEqual(count!.n, 2);
    }),
  );
  flowTest(
    "a doc from the owner's own chat says it is the owners', and opens only on their answer",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* doc({ id: "brief", key: "D-70", by: rhea, party: "clients:1" });
        yield* sql`UPDATE avalon_doc_versions SET audience = 'owner_only' WHERE record_id = 'brief'`;
        yield* files.syncDoc(orgId, "brief");
        const { fileId } = yield* fileOf("brief");
        const key = AvalonRecordKey.make("D-70");
        const mark = files
          .get(orgId, tap(rhea), { id: fileId })
          .pipe(Effect.map(({ item }) => [item.audience, item.narrower === true]));
        const reads = opens(people.lead, "D-70");
        assert.deepStrictEqual(yield* mark, ["owners", true]);

        // Asked, nothing has changed yet; nobody below the owners may ask, an agent neither.
        const asked = yield* DocItems.label(orgId, tap(rhea), fileId, null);
        if (asked._tag !== "wider") return assert.fail("opening it lets people in: it asks");
        assert.includeMembers(
          asked.gains.map((one) => one.personId),
          [people.lead, people.teammate],
        );
        assert.isFalse(yield* reads);
        const plan = asked.planId;
        for (const who of [tap(people.lead), agentFor(rhea), tap(people.coOwner)])
          yield* outcome(DocItems.label(orgId, who, fileId, null, plan));
        assert.isFalse(yield* reads);

        // Someone joined since: the answer was about other people, so it asks again.
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES ('new', ${orgId}, 'new', 'New', '2026-11-02T00:00:00Z', 'member')`;
        yield* holdRoles(orgId, "new" as AvalonPersonId, ["team"]);
        const again = yield* DocItems.label(orgId, tap(rhea), fileId, null, plan);
        if (again._tag !== "wider") return assert.fail("other people would see it: it asks again");
        const opened = yield* DocItems.label(orgId, tap(rhea), fileId, null, again.planId);
        if (opened._tag !== "changed") return assert.fail("the owner said yes");
        assert.isTrue(yield* reads);
        assert.deepStrictEqual(yield* mark, ["team", false]);
        yield* DocItems.undo(orgId, tap(rhea), opened.batchId);
        assert.isFalse(yield* reads);
        assert.deepStrictEqual(yield* mark, ["owners", true]);

        // The doc's own page asks the same way, of the same people; one nobody may open is unknown.
        const page = (
          asks: Pick<AvalonDocReadersInput, "asks" | "plan">,
          own = { ownTap: true },
          who = rhea,
        ) => OwnerDocs.setReaders(asPerson(who), { orgId, key, to: "team", ...asks }, own);
        assert.isFalse(yield* outcome(page({})), "an old client is told to update");
        const shown = yield* page({ asks: true });
        assert.deepStrictEqual(shown.wider?.gains, again.gains);
        assert.strictEqual(shown.readers, "owners");
        const confirmed = { asks: true as const, plan: shown.wider?.planId };
        assert.isFalse(yield* outcome(page(confirmed, { ownTap: false })), "not their own tap");
        assert.isDefined(
          (yield* page(confirmed, undefined, people.coOwner)).wider,
          "not their ask",
        );
        assert.isFalse(yield* reads);
        const onIt = yield* page(confirmed);
        assert.isTrue(yield* reads);
        yield* DocItems.undo(orgId, tap(rhea), onIt.batchId!);
        assert.isFalse(yield* reads);
        const unknown = (personId: AvalonPersonId, asks: string) =>
          OwnerDocs.setReaders(asPerson(personId), {
            orgId,
            key: AvalonRecordKey.make(asks),
            to: "team",
          }).pipe(Effect.flip, Effect.map(String));
        assert.strictEqual(
          (yield* unknown(people.lead, "D-70")).replace("D-70", "D-99"),
          yield* unknown(people.lead, "D-99"),
        );
      }),
  );

  flowTest(
    "a doc with prices names only people with Money, and its plan ends when one more has it",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* doc({ id: "offer", key: "D-71", by: rhea, party: "clients:1" });
        yield* sql`UPDATE avalon_docs SET sensitive = 1, category = 'proposal' WHERE record_id = 'offer'`;
        yield* files.syncDoc(orgId, "offer");
        const { fileId } = yield* fileOf("offer");
        const gains = (result: Effect.Success<ReturnType<typeof DocItems.label>>) =>
          result._tag === "wider" ? result.gains.map((one) => one.personId) : [];
        const asked = yield* DocItems.label(orgId, tap(rhea), fileId, null);
        assert.deepStrictEqual(gains(asked), [people.teammate]);
        if (asked._tag !== "wider") return assert.fail("it asks");
        yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE person_id = ${people.lead}`;
        const again = yield* DocItems.label(orgId, tap(rhea), fileId, null, asked.planId);
        assert.sameMembers(gains(again), [people.lead, people.teammate]);
        assert.isFalse(yield* opens(people.lead, "D-71"));
        // Opened, its card shows to people with Money alone, and to no turn others read.
        yield* sql`UPDATE avalon_people SET sees_money = 0 WHERE person_id = ${people.lead}`;
        yield* confirm((plan) => DocItems.label(orgId, tap(rhea), fileId, null, plan));
        // Another owner's tap finds it open already, so it carries nothing to undo.
        const late = yield* DocItems.label(orgId, tap(rhea), fileId, null);
        assert.isTrue(late._tag === "changed" && late.already === true);
        const onCard = (viewer: Parameters<typeof docsForViewer>[1]) =>
          docsForViewer(orgId, viewer, cardPage("offer", "D-71")).pipe(
            Effect.map(({ widgets }) => JSON.stringify(widgets).includes("Notes D-71")),
          );
        assert.isTrue(yield* onCard({ personId: people.teammate }));
        assert.isFalse(yield* onCard({ personId: people.lead }));
        assert.isFalse(yield* onCard({ sharedTurn: true }));
      }),
  );

  for (const [what, fields] of [
    ["a doc from the owner's own chat", {}],
    ["a teammate's doc", { draftFor: people.lead }],
  ] as const)
    flowTest(`Undo of opening ${what} lets nobody new in, wherever it was moved since`, () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* doc({ id: "moved", key: "D-73", by: people.lead, party: "clients:1", fields });
        yield* sql`UPDATE avalon_doc_versions SET audience = 'owner_only' WHERE record_id = 'moved'`;
        yield* files.syncDoc(orgId, "moved");
        const { fileId } = yield* fileOf("moved");
        const readers = Effect.filter(Object.values(people), (one) => opens(one, "D-73"));
        const before = yield* readers;
        const opened = yield* onPage((asks, own) =>
          OwnerDocs.setReaders(
            asPerson(rhea),
            { orgId, key: AvalonRecordKey.make("D-73"), to: "team", ...asks },
            own,
          ),
        );
        const company = yield* files.folderFor(orgId, "company");
        yield* confirm((plan) =>
          DocItems.move(
            orgId,
            tap(rhea),
            [fileId],
            company,
            plan === undefined ? undefined : "widen",
            plan,
          ),
        );
        assert.isAbove((yield* readers).length, before.length);
        yield* DocItems.undo(orgId, tap(rhea), opened.batchId!);
        assert.deepStrictEqual(
          (yield* readers).filter((one) => !before.includes(one)),
          [],
        );
        const { item } = yield* files.get(orgId, tap(rhea), { id: fileId });
        assert.strictEqual(item.audience, "owners", "and its file says so");
      }),
    );

  flowTest(
    "Undo of an opened doc puts back its own label, and no card says more than its file",
    () =>
      Effect.gen(function* () {
        const { files } = yield* seedFlow;
        const sql = yield* SqlClient.SqlClient;
        yield* doc({ id: "plan", key: "D-72", by: rhea, party: "clients:1" });
        yield* sql`UPDATE avalon_docs SET sensitive = 1, marked_by_person_id = ${people.coOwner}
        WHERE record_id = 'plan'`;
        yield* files.syncDoc(orgId, "plan");
        const { fileId } = yield* fileOf("plan");
        const label = (to: "owners" | null, plan?: string) =>
          DocItems.label(orgId, tap(rhea), fileId, to, plan);
        const fields = sql`SELECT d.sensitive, d.marked_by_person_id, d.team_shared, f.audience
        FROM avalon_docs d JOIN avalon_files f ON f.record_id = d.record_id
        WHERE d.record_id = 'plan'`;
        // The doc's card in a chat with her, as the server shows it to her now.
        const onCard = docsForViewer(
          orgId,
          { personId: people.lead },
          cardPage("plan", "D-72"),
        ).pipe(Effect.map(({ widgets }) => JSON.stringify(widgets).includes("Notes D-72")));
        const before = yield* fields;
        assert.isFalse(yield* onCard);
        const opened = yield* confirm((plan) => label(null, plan));
        assert.isTrue(yield* onCard);
        yield* DocItems.undo(orgId, tap(rhea), batchOf(opened));
        assert.deepStrictEqual(yield* fields, before);
        assert.isFalse(yield* onCard);

        // Kept to the owners in Files alone, by its own mark or its folder's, its card is closed too.
        yield* confirm((plan) => label(null, plan));
        yield* label("owners");
        assert.isFalse(yield* onCard);
      }),
  );
});
