// Loaded first: the chat and trigger modules import each other.
import { readBell } from "../../bell/bell.ts";
import { allTold } from "../../bell/bell.testkit.ts";
import "../../chat/AvalonChatService.ts";
// oxlint-disable effecttsgo/node-builtin-import -- isolated temp sqlite files for backup/crash tests.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonChatId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonRecordId,
  AvalonRecordKey,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { parse } from "yaml";
import * as TestClock from "effect/testing/TestClock";

import { oldScopesNamed } from "./old/oldScopes.testkit.ts";
import * as AvalonChatRepository from "../../chat/AvalonChatRepository.ts";
import { CompanyAsOf, readProfile, setProfile } from "../../work/companyProfile.ts";
import { migrateTaskCommentsForRecord } from "../../work/taskCommentCarryOver.ts";
import * as AvalonRecords from "./old/AvalonRecords.ts";
import { check } from "../check.ts";
import type { Def } from "../lang.ts";
import { numberedAt } from "../prints/numberedAt.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { makeSqlSpaceStore } from "../store/SqlSpaceStore.ts";
import { heldFiles } from "../../chat/keptFiles.ts";
import { typedSql } from "../../chat/keySent.ts";
import * as AvalonPulse from "../../pulse/AvalonPulse.ts";
import { liveHolds } from "../../pulse/holds.ts";
import { untold } from "../../pulse/told.ts";
import { sweepOrg } from "../waits/sweep.ts";
import { backupDiffers, copyDatabase, removeUnusedBackup, withBackup } from "./backup.ts";
import { movedRecord } from "./keep.ts";
import { teamCan } from "./old/teamView.ts";
import { LEDGER, oldTables, unnamed } from "./ledger.ts";
import { describeTransfer } from "./report.ts";
import { applyTransfer, MoveinError, rehearseTransfer } from "./transfer.ts";
import {
  orgId,
  ownerId,
  whose,
  at,
  NOW,
  DAY,
  person,
  foundIn,
  whatIsThere,
  asItWas,
  folder,
  seeded,
  at_,
  inUse,
  underTheOldName,
  moved,
  contentsOf,
  seedEveryday,
  seedForMistakes,
  WRONG_AFTER,
  ONLY_SEEN_IN_USE,
  STILL_NAMES_OLD_TABLES,
  REALLY_KEPT,
} from "./movein.testkit.ts";

describe("Space movein one-time transfer", () => {
  it("lets nothing but the move read an old table", () => {
    const server = NodePath.join(import.meta.dirname, "../../..");
    // The old lists' search index is stale too; the docs' own is not.
    const old = Object.entries(LEDGER).flatMap(([table, { is }]) =>
      is === "moves" || is === "ended" || table.startsWith("avalon_search") ? [table] : [],
    );
    const naming = NodeFS.readdirSync(server, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.(test|testkit)\.|\/testkit\//.test(file))
      .filter((file) => !/\/(movein|compare|migrations)\//.test(file))
      .flatMap((file) => {
        const words = new Set(
          NodeFS.readFileSync(NodePath.join(server, file), "utf8").match(/\bavalon_\w+/g),
        );
        const named = old.filter((table) => words.has(table)).toSorted();
        return named.length === 0 ? [] : [[file, named] as const];
      });
    assert.deepStrictEqual(Object.fromEntries(naming), STILL_NAMES_OLD_TABLES);
  });

  it.effect("knows every table and column there is, and won't move past one it doesn't", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* seeded(yield* folder);
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(unnamed(yield* oldTables()), []);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE avalon_forgotten (org_id TEXT, what TEXT)`;
        yield* sql`ALTER TABLE avalon_records ADD COLUMN mood TEXT`;
        yield* sql`ALTER TABLE avalon_waiting ADD COLUMN record_id TEXT`;
        const strange = unnamed(yield* oldTables());
        assert.deepStrictEqual(strange, [
          "The table avalon_forgotten has no verdict.",
          "avalon_records.mood has no verdict.",
          "avalon_waiting.record_id looks like it names a record; say what it holds.",
        ]);
        const refused = yield* rehearseTransfer({ whose, dbPath }).pipe(Effect.flip);
        for (const line of strange) assert.include(String(refused), line);
      }).pipe(at_(dbPath));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "moves what a company did with the app all year, with every figure as its screens said",
    () =>
      Effect.gen(function* () {
        const dir = yield* folder;
        const { dbPath } = yield* seeded(dir, seedEveryday);
        const move = { whose, dbPath };
        const passed = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
        assert.deepStrictEqual(passed.verification.mismatches, []);
        const said = (topic: string) =>
          passed.leftOut.find((one) => one.topic === topic)?.names ?? [];
        // Two of the lines came with the company the test starts from.
        assert.include(passed.counts, { accounts: 4, statements: 6, bank_lines: 10 });
        assert.deepStrictEqual(said("bank_twice"), ["CHQ 000123 on 2026-12-10, in save-2.csv"]);
        assert.deepStrictEqual(said("sees_less"), []);
        assert.deepStrictEqual(said("changes_less"), []);
        assert.deepStrictEqual(said("changes_more"), [
          "Dev: take one out of its project, on 1 entry in Invoices",
          "Dev: take one out of its project, on 1 entry in Work",
          "Zoya: take one out of its project, on 1 entry in Work",
        ]);

        // Both readings of the old lists can't see a formula that is wrong, or a role that gives more.
        const quiet: Array<string> = [];
        for (const [name, mistake] of Object.entries(WRONG_AFTER)) {
          const noticed = yield* rehearseTransfer({ ...move, mistake }).pipe(
            Effect.map((result) => moved(result).verification.mismatches.join("\n")),
            at_(dbPath),
          );
          if (!noticed.includes(name)) quiet.push(`${name}: ${noticed}`);
        }
        assert.deepStrictEqual(quiet, []);

        const backupPath = NodePath.join(dir, "backup.sqlite");
        yield* applyTransfer({ ...move, agreed: passed.code, backupPath }).pipe(at_(dbPath));
        yield* Effect.gen(function* () {
          const cash = yield* foundIn("bank_lines", "what", "CASH COUNTER 12");
          assert.strictEqual(cash?.cells.direction, "in");
          const linked = yield* foundIn("explanations", "line", cash?.id ?? "");
          assert.isUndefined(linked);
          const paid = yield* foundIn("bank_lines", "what", "NEFT KAVERI FOODS INV 007");
          const answer = yield* foundIn("explanations", "line", paid!.id);
          const payment = yield* foundIn("payments", "how", "money received");
          assert.strictEqual(answer?.cells.money_in, payment!.id);
          assert.strictEqual(payment!.cells.amount, 4_000_000);
          // The old lists are closed: nothing can be added there that no Space would have.
          const late = yield* (yield* AvalonRecords.AvalonRecords)
            .create(
              orgId,
              { actor: person(ownerId), via: "owner" },
              { title: "Added too late", owner: person(ownerId), originKey: "late" },
            )
            .pipe(Effect.flip);
          assert.include(String(late.cause ?? late), "Work is unavailable");
        }).pipe(at_(dbPath));
      }).pipe(Effect.scoped),
  );

  it.effect.each(Object.entries(REALLY_KEPT).map(([name, kept]) => ({ name, kept })))(
    "moves $name",
    ({ kept }) =>
      Effect.gen(function* () {
        const dir = yield* folder;
        const { dbPath } = yield* seeded(dir);
        yield* kept.seed.pipe(at_(dbPath));
        yield* SqlClient.SqlClient.use(() => oldScopesNamed(orgId)).pipe(at_(dbPath));
        const move = { whose, dbPath };
        const passed = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
        assert.deepStrictEqual(passed.verification.mismatches, []);
        kept.says?.(passed);
        const backupPath = NodePath.join(dir, "backup.sqlite");
        yield* applyTransfer({ ...move, agreed: passed.code, backupPath }).pipe(at_(dbPath));
        yield* kept.there.pipe(at_(dbPath));
      }).pipe(Effect.scoped),
  );

  it.effect("names an invoice marked paid by hand, and moves it as still owed", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* seeded(yield* folder);
      yield* SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_records SET state = 'done' WHERE title = 'Quiet retainer'`,
      ).pipe(at_(dbPath));
      const passed = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      assert.deepStrictEqual(passed.verification.mismatches, []);
      const said = passed.leftOut.find((one) => one.topic === "paid_short");
      assert.match(said?.names.join() ?? "", /^Quiet retainer \(INV-\d+\)$/);
      // A yes to that one is no yes to another: each adds to what clients owe.
      yield* SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_records SET state = 'done' WHERE title = 'Packaging design'`,
      ).pipe(at_(dbPath));
      const more = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      assert.deepStrictEqual(more.verification.mismatches, []);
      assert.notStrictEqual(more.code, passed.code);
    }).pipe(Effect.scoped),
  );

  it.effect("names whose files somebody can't open any more, and stops if anybody gains one", () =>
    Effect.gen(function* () {
      const { dbPath, rows } = yield* seeded(yield* folder);
      const { clientRow, projRow, taskRow } = rows;
      let serial = 0;
      const file = (id: string, parent: string | null, more: object = {}) =>
        SqlClient.SqlClient.use((sql) => {
          serial += 1;
          const name = parent === null ? "" : id;
          return sql`INSERT INTO avalon_files ${sql.insert({
            org_id: orgId,
            file_id: id,
            serial,
            kind: "folder",
            parent_id: parent,
            name,
            name_key: name,
            disk_name: name,
            disk_key: name,
            created_at: NOW,
            changed_at: NOW,
            changed_by_kind: "system",
            ...more,
          })}`;
        });
      const doc = (id: string) =>
        SqlClient.SqlClient.use(
          (sql) => sql`INSERT INTO avalon_docs (org_id, record_id, key, title, owner_kind, owner_id,
              project_id, created_by_kind, origin_key, created_at, updated_at)
            VALUES (${orgId}, ${id}, ${id}, ${id}, 'person', ${ownerId}, ${projRow.recordId},
              'person', ${`hand:${id}`}, ${NOW}, ${NOW})`,
        );
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [row] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
          WHERE title = 'Quiet Harbour'`;
        yield* file("root", null);
        yield* file("Company", "root", { role: "company" });
        yield* file("handbook.pdf", "Company", { kind: "file" });
        yield* file("Kaveri", "root", { role: `client:${clientRow.recordId}` });
        yield* file("contract.pdf", "Kaveri", { kind: "file" });
        yield* file("Site", "Kaveri", { role: `project:${projRow.recordId}` });
        yield* file("Drafts", "Site");
        yield* file("menu.pdf", "Drafts", { kind: "file" });
        yield* file("binned.pdf", "Site", { kind: "file", trashed_at: NOW });
        yield* file("Task", "Site", { role: `task:${taskRow.recordId}` });
        yield* file("sketch.pdf", "Task", { kind: "file" });
        yield* doc("rec_filed");
        yield* file("brief.md", "Site", { kind: "file", record_id: "rec_filed", doc_version: 1 });
        yield* doc("rec_unfiled");
        yield* file("Quiet", "root", { role: `client:${row!.id}` });
        yield* file("secret.pdf", "Quiet", { kind: "file" });
      }).pipe(at_(dbPath));

      const passed = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      assert.deepStrictEqual(passed.verification.mismatches, []);
      const said = passed.leftOut.find((one) => one.topic === "files_less");
      assert.deepStrictEqual(said?.names, [
        "Arjun: 1 file in the folder of Kaveri Foods (C-1)",
        "Arjun: 3 files in the folder of Kaveri website (P-1)",
        "Dev: 1 file in the folder of Kaveri Foods (C-1)",
      ]);

      // The private client's folder kept what is in it from everyone; now the nearest folder says.
      yield* file("Moved", "Quiet", { role: `project:${projRow.recordId}~Moved` }).pipe(
        Effect.andThen(file("quiet.pdf", "Moved", { kind: "file" })),
        at_(dbPath),
      );
      const gained = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      assert.deepStrictEqual(gained.verification.mismatches, [
        "Dev can't open 1 file in the folder of Kaveri website (P-1) today and would: quiet.pdf",
        "Zoya can't open 1 file in the folder of Kaveri website (P-1) today and would: quiet.pdf",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("moves a payment from abroad that reached the bank with paise in it", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* seeded(yield* folder);
      yield* seedForMistakes.pipe(at_(dbPath));
      yield* SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_record_payments SET received_minor = 3350055, rate = '83.751375'
          WHERE payment_id = 'pay_usd'`,
      ).pipe(at_(dbPath));
      const passed = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      assert.deepStrictEqual(passed.verification.mismatches, []);
    }).pipe(Effect.scoped),
  );

  it.effect("says what to put right first when tax was held on an invoice that is void", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* seeded(yield* folder);
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_records SET state = 'dropped' WHERE title = 'Quiet retainer'`;
        yield* sql`INSERT INTO avalon_record_payments (org_id, payment_id, record_id, amount_minor,
            currency, paid_on, note, origin_key, created_at, created_by_kind, created_by_id, withheld)
          SELECT org_id, 'pay_held', record_id, 5000, 'INR', '2026-12-10', '', 'hand:held',
            ${NOW - DAY}, 'person', 'dev', 1 FROM avalon_records WHERE title = 'Quiet retainer'`;
      }).pipe(at_(dbPath));
      const stuck = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
      const said = describeTransfer(stuck, dbPath);
      assert.match(said, /on 2026-12-10, on Quiet retainer \(INV-2\)\. Put them right/);
      // The tax figure differs for the same reason, so the owner isn't told it is hopeless.
      assert.include(said, "Tax withheld");
      assert.include(said, "Do that, then rehearse again");
      assert.notInclude(said, "Nothing you change in the app puts this right");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "brings a place over by its one name, and names the places and numbers it can't read",
    () =>
      Effect.gen(function* () {
        const { dbPath } = yield* seeded(yield* folder);
        const say = (title: string, fields: object) =>
          SqlClient.SqlClient.use(
            (sql) => sql`UPDATE avalon_records
            SET fields_json = json_patch(fields_json, ${JSON.stringify(fields)})
            WHERE title = ${title}`,
          );
        yield* Effect.all([
          say("Kaveri Foods", { placeOfSupply: "ka" }),
          say("Quiet Harbour", { placeOfSupply: "Karnatka", gstin: "29ABC" }),
          say("Packaging design", { billToPlace: " karnataka " }),
          say("Quiet retainer", { billToPlace: "MH" }),
        ]).pipe(at_(dbPath));
        const passed = moved(yield* rehearseTransfer({ whose, dbPath }).pipe(at_(dbPath)));
        assert.deepStrictEqual(passed.verification.mismatches, []);
        const named = (topic: string) =>
          passed.leftOut
            .filter((one) => one.topic === topic)
            .flatMap((one) => one.names.map((name) => name.replace(/ \(.*/, "")));
        assert.deepStrictEqual(named("place_unknown"), ["Quiet Harbour", "Quiet retainer"]);
        assert.deepStrictEqual(named("tax_number_odd"), ["Quiet Harbour"]);
      }).pipe(Effect.scoped),
  );

  it.effect("stops when an owner would be stuck, or a page would say something else", () =>
    Effect.gen(function* () {
      const { dbPath } = yield* seeded(yield* folder);
      yield* seedForMistakes.pipe(at_(dbPath));
      const move = { whose, dbPath };
      const quiet: Array<string> = [];
      for (const [says, mistake] of Object.entries(ONLY_SEEN_IN_USE)) {
        const result = moved(yield* rehearseTransfer({ ...move, mistake }).pipe(at_(dbPath)));
        const noticed = result.verification.mismatches.join("\n");
        if (!noticed.includes(says)) quiet.push(`${says}: ${noticed}`);
      }
      assert.deepStrictEqual(quiet, []);

      const passed = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
      const said = (topic: string) =>
        passed.leftOut.find((one) => one.topic === topic)?.names ?? [];
      assert.deepStrictEqual(said("lines_priced"), ["Priced later (INV-92)"]);
      assert.include(said("tax_worked_out"), "Packaging design (INV-1)");
      assert.deepStrictEqual(
        said("asks_first").map((one) => one.replace(/:.*/, "")),
        ["Lowered after it was paid (INV-73)", "More walk-ins (G-70)"],
      );

      // More of the same between the rehearsal and the move is no news; something of a new kind is.
      const again = Effect.gen(function* () {
        return moved(yield* rehearseTransfer(move).pipe(at_(dbPath))).code;
      });
      const change = (line: string) =>
        SqlClient.SqlClient.use((sql) => sql.unsafe(line)).pipe(at_(dbPath));
      yield* change("UPDATE avalon_records SET amount_minor = 20000000 WHERE key = 'INV-1'");
      assert.strictEqual(yield* again, passed.code);
      yield* change(`UPDATE avalon_records SET repeat_json = '{"rule":{"every":"days","days":3}}'
        WHERE key = 'W-1'`);
      assert.notStrictEqual(yield* again, passed.code);

      // What is published before the move would be in its way, so nothing can be.
      const body = "# Plans\nspace: plans\n";
      const early = yield* Effect.gen(function* () {
        const store = yield* makeSqlSpaceStore({
          moment: () => Effect.succeed("2026-12-22T12:00"),
        });
        const ask = {
          sources: [{ space: "plans", version: 1, body }],
          over: 0,
          checkId: "c",
          by: "o",
        };
        return yield* store.publish(orgId, ask);
      }).pipe(at_(dbPath));
      assert.match(JSON.stringify(early), /haven't moved to Spaces yet/);

      // A name the app goes by with an old id in it, in a place nobody told the move of.
      yield* change("ALTER TABLE avalon_chats ADD COLUMN filed_as TEXT");
      yield* change("UPDATE avalon_chats SET filed_as = 'recipe:brief:' || task_record_id");
      const strange = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
      assert.include(
        strange.verification.mismatches.join(),
        "avalon_chats.filed_as goes by an old",
      );
      assert.include(describeTransfer(strange, dbPath), "the move itself needs a fix");

      yield* change("UPDATE avalon_records SET scope_id = NULL WHERE key = 'W-1'");
      const unscoped = yield* rehearseTransfer(move).pipe(Effect.flip, at_(dbPath));
      assert.include(String(unscoped), "Restart it");
    }).pipe(Effect.scoped),
  );

  it.effect("backs up, moves everything or nothing, and is safe to run twice", () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const { dbPath, rows } = yield* seeded(dir);
      yield* SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_records SET source_chat_id = 'chat-task-1',
          source_message_id = 'msg-1' WHERE key = 'W-1'`,
      ).pipe(at_(dbPath));
      // As the version before this one leaves it: the move brings it up to date by itself.
      const latest = SqlClient.SqlClient.use(
        (sql) => sql<{ n: number }>`SELECT MAX(migration_id) AS n FROM avalon_sql_migrations`,
      ).pipe(Effect.map(([row]) => row!.n));
      const newest = yield* latest.pipe(at_(dbPath));
      yield* SqlClient.SqlClient.use((sql) =>
        sql`DROP INDEX idx_avalon_scopes_ref`.pipe(
          Effect.andThen(sql`DELETE FROM avalon_sql_migrations WHERE migration_id >= 321`),
        ),
      ).pipe(at_(dbPath));
      const before = contentsOf(dbPath);
      const move = { whose, dbPath };

      const passed = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
      const { code } = passed;
      assert.deepStrictEqual(passed.verification.mismatches, []);
      assert.deepStrictEqual(
        passed.leftOut.map((one) => one.what),
        [
          "Things that said which chat they came from",
          "Invoices and quotes with an amount and no word about the tax in it",
          "Budgets for every month",
          "Kinds of old change the history can't say in full",
          "What someone can change after the move and can't today",
          "Invoices, quotes, credit notes and receipts that go by another name",
        ],
      );
      assert.deepStrictEqual(passed.ownSpaces, ["vehicles"]);
      const list = describeTransfer(passed, dbPath);
      assert.include(list, `--apply --agreed ${code}`);
      assert.match(list, /^Nothing is lost: /);
      const parts = [
        "nothing you must do first",
        "Money, the same before and after:",
        "These change and need nothing from you:",
        "people are without it for about a minute",
        "In detail:",
        "Checked:",
        "By hand:",
      ].map((part) => list.indexOf(part));
      assert.notInclude(parts, -1);
      assert.deepStrictEqual(
        parts,
        parts.toSorted((a, b) => a - b),
      );
      assert.deepStrictEqual(contentsOf(dbPath), before);
      assert.deepStrictEqual(
        NodeFS.readdirSync(dir).filter((name) => name.includes("rehearsal")),
        [],
      );

      const unasked = yield* applyTransfer(move).pipe(Effect.flip, at_(dbPath));
      assert.include(String(unasked), "--agreed");
      const stopped = yield* applyTransfer({
        ...move,
        agreed: code,
        backupPath: NodePath.join(dir, "stopped.sqlite"),
        beforeCommit: Effect.fail(new MoveinError({ message: "Stopped" })),
      }).pipe(Effect.flip, at_(dbPath));
      assert.include(String(stopped), "Stopped");
      assert.deepStrictEqual(contentsOf(dbPath), before);
      assert.isFalse(NodeFS.existsSync(NodePath.join(dir, "stopped.sqlite")));

      const backupPath = NodePath.join(dir, "backup.sqlite");
      const done = moved(
        yield* applyTransfer({ ...move, agreed: code, backupPath }).pipe(at_(dbPath)),
      );
      assert.deepStrictEqual(done.verification.mismatches, []);
      // Whatever fails after the move is saved, its only way back stays.
      removeUnusedBackup(dbPath, backupPath);
      assert.deepStrictEqual(contentsOf(backupPath), before);
      assert.strictEqual(yield* latest.pipe(at_(backupPath)), 320);
      assert.strictEqual(yield* latest.pipe(at_(dbPath)), newest);
      assert.strictEqual(NodeFS.statSync(backupPath).mode & 0o777, 0o600);

      yield* Effect.gen(function* () {
        const there = yield* whatIsThere;
        assert.deepStrictEqual(
          { ...there, wanted: undefined },
          { ...asItWas(there), wanted: undefined },
        );
        assert.strictEqual(yield* movedRecord(orgId, rows.invRow.recordId), there.wanted.invoice);
        const sql = yield* SqlClient.SqlClient;
        // They went out before anything was kept of the company: its next change alters none of them.
        const now = yield* readProfile(orgId);
        yield* setProfile(
          orgId,
          { _tag: "person", personId: ownerId },
          { address: "Moved away" },
          undefined,
        );
        const store = yield* spaceStore();
        const out = yield* store.list(
          orgId,
          { id: ownerId, owner: true, roles: [] },
          { kind: "invoices", size: 200 },
        );
        const issued = out!.rows.filter((row) => row.stage !== "draft");
        assert.isNotEmpty(issued);
        for (const { id } of issued) {
          const asOf = yield* numberedAt(store, orgId, id);
          assert.isDefined(asOf, id);
          const then = yield* readProfile(orgId).pipe(Effect.provideService(CompanyAsOf, asOf));
          assert.deepStrictEqual([id, then.address], [id, now.address]);
        }
        const made = yield* sql<{ body: string }>`SELECT body FROM avalon_engine_versions
          WHERE space IN ('plans', 'vehicles')`;
        // The owner can't change a Space the checker finds a fault in.
        assert.deepStrictEqual(
          made.flatMap((one) => check(parse(one.body) as Def).found.map((found) => found.why)),
          [],
        );
        // A chat cleared later must not take the files with it once the old tables are gone.
        yield* sql`PRAGMA defer_foreign_keys = ON`;
        yield* sql`DELETE FROM avalon_records`;
        yield* sql`DELETE FROM avalon_record_comment_files`;
        const files = ["att_inv_007", "att_rcpt_figma", "att_note", "att_nobody"];
        assert.deepStrictEqual([...(yield* heldFiles(orgId, files))].toSorted(), [
          "att_inv_007",
          "att_note",
          "att_rcpt_figma",
        ]);
        // What Zoya's coding agent wrote is never taken for what Zoya typed.
        const chatId = AvalonChatId.make("chat-task-1");
        yield* migrateTaskCommentsForRecord(orgId, there.wanted.task!, chatId);
        assert.deepStrictEqual(
          yield* sql`SELECT body, ${sql.literal(typedSql("m"))} AS typed FROM avalon_messages m
            WHERE author_person_id = 'zoya' AND chat_id = ${chatId}`,
          [{ body: "Client liked the second one", typed: 0 }],
        );
      }).pipe(
        (work) =>
          SqlClient.SqlClient.use((sql) =>
            sql.withTransaction(work.pipe(Effect.andThen(Effect.fail("undo" as const)))),
          ),
        Effect.catch((error) => (error === "undo" ? Effect.void : Effect.die(error))),
        at_(dbPath),
      );

      // Work that was finished or late before the move is told to nobody after it, and what comes
      // due later is told once.
      assert.isAbove(done.lateAlready, 0);
      const DAY = 86_400_000;
      const later = Date.UTC(2026, 11, 27, 6);
      yield* Effect.gen(function* () {
        const quiet = { reminded: 0, doneNotified: 0 };
        for (const day of [0, 1, 2])
          assert.deepStrictEqual(yield* sweepOrg(orgId, NOW + day * DAY), quiet);
        const late = (yield* AvalonPulse.read({ orgId, at: NOW, viewer: { _tag: "owner" } })).facts;
        assert.isNotEmpty(late);
        const check = { orgId, personId: ownerId, facts: late, at: NOW, zone: "Asia/Kolkata" };
        assert.deepStrictEqual(yield* untold(check), []);
        yield* AvalonPulse.tick(orgId, NOW);
        assert.deepStrictEqual(yield* sweepOrg(orgId, later), { reminded: 1, doneNotified: 0 });
        assert.deepStrictEqual(yield* sweepOrg(orgId, later + 60_000), quiet);
        assert.deepStrictEqual(yield* allTold, [
          `${ownerId}: Private board note · Private board note (Tasks) is due tomorrow.`,
        ]);
        // What someone put off stays put off, on the record it became.
        const [held] = yield* liveHolds(orgId, NOW);
        assert.include(held, { title: "INV/26-27/008", forPersonId: ownerId });
        assert.match(held!.recordId, /^invoices:\d+$/);
      }).pipe(inUse(dbPath));

      const after = contentsOf(dbPath);
      const second = yield* applyTransfer(move).pipe(at_(dbPath));
      assert.strictEqual(second.status, "already_done");
      assert.deepStrictEqual(contentsOf(dbPath), after);
      assert.include(describeTransfer(second, dbPath), "still exactly what was moved");
      const write = SqlClient.SqlClient.use(
        (sql) => sql`UPDATE avalon_records SET notes = 'late words' WHERE key = 'W-1'`,
      );
      const refused = yield* write.pipe(
        Effect.flip,
        Effect.map((error) => String(error.reason.cause)),
        at_(dbPath),
      );
      assert.include(refused, "These lists are Spaces now");
      // The chat an old record came from can still be cleared.
      yield* AvalonChatRepository.AvalonChatRepository.use((chats) =>
        chats.clearChat({
          orgId,
          chatId: AvalonChatId.make("chat-task-1"),
          clearedAt: at,
          clearedAtMs: NOW,
        }),
      ).pipe(
        Effect.provide(
          AvalonChatRepository.layer.pipe(
            Layer.provideMerge(NodeSqliteClient.layer({ filename: dbPath })),
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const closed = yield* sql<{ name: string }>`SELECT name FROM sqlite_schema
          WHERE type = 'trigger' AND sql LIKE '%These lists are Spaces now%'`;
        assert.lengthOf(closed, 4);
        for (const { name } of closed) yield* sql.unsafe(`DROP TRIGGER "${name}"`);
        yield* write;
      }).pipe(at_(dbPath));
      const third = yield* applyTransfer(move).pipe(at_(dbPath));
      assert.include(describeTransfer(third, dbPath), "Something wrote to the old tables");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "moves a company still under the app's old name, and rehearses it without a change",
    () =>
      Effect.gen(function* () {
        const dir = yield* folder;
        const { dbPath } = yield* seeded(dir);
        yield* underTheOldName.pipe(at_(dbPath));
        const before = contentsOf(dbPath);
        // Asked too early, this finds no company: the tables have today's names only once it is renamed.
        const asked = SqlClient.SqlClient.use(
          (sql) => sql<{ org_id: string }>`SELECT org_id FROM avalon_orgs`,
        ).pipe(Effect.map(([org]) => ({ orgId: AvalonOrgId.make(org!.org_id), by: ownerId })));
        const move = { whose: asked, dbPath };
        const passed = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
        assert.deepStrictEqual(passed.verification.mismatches, []);
        assert.deepStrictEqual(contentsOf(dbPath), before);
        const backupPath = NodePath.join(dir, "backup.sqlite");
        yield* applyTransfer({ ...move, agreed: passed.code, backupPath }).pipe(at_(dbPath));
        assert.deepStrictEqual(contentsOf(backupPath), before);
        assert.strictEqual((yield* applyTransfer(move).pipe(at_(dbPath))).status, "already_done");
      }).pipe(Effect.scoped),
  );

  it.effect("tells nobody again what the old app told them is due, and tells what it didn't", () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const { dbPath } = yield* seeded(dir);
      const due = Date.parse("2026-12-22T18:29:59.999Z");
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_records SET due_at = ${due}, owner_kind = 'person',
            owner_id = ${ownerId}, state = 'open'
          WHERE title IN ('Design the menu page', 'Private board note')`;
        yield* sql`INSERT INTO avalon_pulse_told (org_id, person_id, fact_key, event_id, sig, told_at)
          SELECT org_id, ${ownerId}, 'task_due_soon:' || key || ':due=' || due_at, 'old-check-in',
            '|open|due:2026-12-22', ${NOW - 3_600_000}
          FROM avalon_records WHERE title = 'Design the menu page'`;
      }).pipe(at_(dbPath));
      const move = { whose, dbPath };
      const { code } = moved(yield* rehearseTransfer(move).pipe(at_(dbPath)));
      const backupPath = NodePath.join(dir, "backup.sqlite");
      yield* applyTransfer({ ...move, agreed: code, backupPath }).pipe(at_(dbPath));
      yield* Effect.gen(function* () {
        const { facts } = yield* AvalonPulse.read({ orgId, at: NOW, viewer: { _tag: "owner" } });
        const check = { orgId, personId: ownerId, facts, at: NOW, zone: "Asia/Kolkata" };
        const news = (yield* untold(check)).map((fact) => fact.subject.title);
        assert.include(news, "Private board note");
        assert.notInclude(news, "Design the menu page");
        yield* sweepOrg(orgId, NOW);
        const said = (yield* readBell(orgId, ownerId)).items.map((one) => one.title);
        assert.include(said, "Private board note");
        assert.notInclude(said, "Design the menu page");
      }).pipe(inUse(dbPath));
    }).pipe(Effect.scoped),
  );

  it.effect("copies the database whole while a busy server goes on writing to it", () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const { dbPath } = yield* seeded(dir);
      const server = new NodeSqlite.DatabaseSync(dbPath);
      server.exec(`PRAGMA journal_mode = WAL; CREATE TABLE busy (words);
        INSERT INTO busy SELECT randomblob(1000000) FROM json_each('[${Array(40).fill(1)}]')`);
      let writes = 0;
      const write = Effect.sync(() => {
        server.exec("INSERT INTO busy VALUES ('one more')");
        writes += 1;
      });
      // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- the copy runs outside Effect, on the real clock.
      const pause = TestClock.withLive(Effect.sleep("1 millis"));
      // Enough to say the copy never ends, without writing for ever.
      const writing = yield* Effect.forkChild(
        write.pipe(Effect.andThen(pause), Effect.repeat({ times: 1_999 })),
      );
      yield* copyDatabase(dbPath, NodePath.join(dir, "copy.sqlite"));
      yield* Fiber.interrupt(writing);
      server.close();
      assert.isBelow(writes, 2_000);
    }).pipe(Effect.scoped),
  );

  it.effect("reads what a teammate may do on more records than one statement takes ids", () =>
    Effect.gen(function* () {
      const { dbPath, rows } = yield* seeded(yield* folder);
      const one = (recordId: string) => ({
        recordId: AvalonRecordId.make(recordId),
        key: AvalonRecordKey.make("W-1"),
        state: "open" as const,
        states: ["done" as const],
        owner: person("zoya"),
      });
      const many = [
        ...Array.from({ length: 33_000 }, (_, n) => one(`rec_nobody_${n}`)),
        one(rows.taskRow.recordId),
      ];
      const cans = yield* teamCan(orgId, AvalonPersonId.make("zoya"), many, true).pipe(at_(dbPath));
      assert.deepStrictEqual(cans.get(AvalonRecordId.make(rows.taskRow.recordId))?.states, [
        "done",
      ]);
      assert.deepStrictEqual(cans.get(AvalonRecordId.make("rec_nobody_7"))?.states, []);
    }).pipe(Effect.scoped),
  );

  it.effect("notices a backup that isn't the database as it is now", () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const { dbPath } = yield* seeded(dir);
      const copy = yield* copyDatabase(dbPath, NodePath.join(dir, "copy.sqlite"));
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        assert.deepStrictEqual((yield* withBackup(copy, backupDiffers())).wrong, []);
        yield* sql`UPDATE avalon_records SET amount_minor = amount_minor + 1 WHERE key = 'INV-1'`;
        const { wrong } = yield* withBackup(copy, backupDiffers());
        assert.strictEqual(wrong.length, 1);
        assert.include(wrong[0], "avalon_records");
      }).pipe(at_(dbPath));
    }).pipe(Effect.scoped),
  );
});
