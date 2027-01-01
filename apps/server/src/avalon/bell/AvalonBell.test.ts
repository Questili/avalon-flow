import { assert, describe, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as Scheduler from "../../scheduling/Scheduler.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { runAvalonMigrations } from "../persistence/AvalonMigrations.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { AvalonPushSender, type AvalonPushNotification } from "../push/AvalonPushSender.ts";
import type { AvalonPushSettled } from "../push/AvalonPushTopics.ts";
import { ensureNotesSchema } from "../spaceEngine/notes/store.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { readBell, tell, unreadBell, type News } from "./bell.ts";
import * as AvalonBell from "./AvalonBell.ts";

const orgId = AvalonOrgId.make("org_01");
const rhea = AvalonPersonId.make("h_rhea");
const zoya = AvalonPersonId.make("h_zoya");
const NIGHT = Date.parse("2026-12-22T22:30:00Z");
const MORNING = Date.parse("2026-12-23T08:00:00Z");

const JOBS = `
space: jobs
name: Jobs
kinds:
  jobs:
    title: item
    fields:
      item: { type: text, need: true }
      holder: { type: person, start: me }
      due: { type: date }
      finished: { type: choice, of: ["yes", "no"], start: "'no'" }
    done: "finished = 'yes'"
    waits: { on: holder, by: due }
roles:
  crew: { jobs: { see: "holder = me", show: [item, holder, due, finished], do: [edit] } }
`;

/** A company whose people are quiet from nine to eight, and what its bell rang, moved and took back. */
const company = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${orgId}, 'Co', '2026-12-01')`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'UTC', '08:00', '18:00', '03:00', 0, 1, '09:00',
      '{"from":"21:00","to":"08:00"}')`;
  for (const [id, access] of [
    [rhea, "owner"],
    [zoya, null],
  ] as const)
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${id}, ${orgId}, ${id}, ${id}, '2026-12-01', ${access})`;
  yield* sql`UPDATE avalon_people SET quiet_hours_json = '{"from":"21:00","to":"08:00"}'`;
  const rang: Array<AvalonPushNotification> = [];
  const settled: Array<AvalonPushSettled> = [];
  const moved: Array<string> = [];
  const moves = yield* Queue.unbounded<string>();
  const observer = yield* AvalonRefreshObserver;
  // Building it again is a restart: only what the database holds is left.
  const start = Layer.build(
    AvalonBell.layer.pipe(
      Layer.provide(
        Layer.succeed(AvalonPushSender, {
          status: "ready",
          statusFor: () => "ready",
          drainWithdrawals: Effect.void,
          drainHolds: Effect.void,
          noteDecision: () => Effect.void,
          drainDecisions: Effect.void,
          lostDecisions: Effect.succeed(0),
          recover: Effect.void,
          reconcile: () => Effect.succeed({ remove: [], unknown: [], badge: 0 }),
          notify: (one) =>
            Effect.sync(() => rang.push(one)).pipe(
              Effect.andThen(
                Effect.forkChild(
                  Effect.succeed({ status: "ready", sent: 1, suppressed: 0, failed: 0 } as const),
                ),
              ),
            ),
          settle: (_, what) => Effect.sync(() => settled.push(what)),
        }),
      ),
      // The tests tick it themselves.
      Layer.provide(Layer.succeed(Scheduler.Scheduler, { register: () => Effect.void })),
      Layer.provide(
        Layer.succeed(AvalonRefreshObserver, {
          ...observer,
          touch: (_, topic) =>
            Effect.sync(() => {
              moved.push(topic);
              Queue.offerUnsafe(moves, topic);
            }),
        }),
      ),
    ),
  ).pipe(Effect.map((built) => Context.get(built, AvalonBell.AvalonBell)));
  const say = (...news: ReadonlyArray<News>) => tell({ orgId, personId: zoya, news });
  const lines = readBell(orgId, zoya).pipe(
    Effect.map(({ items }) => items.map((one) => `${one.title} · ${one.line}`)),
  );
  return { sql, bell: yield* start, start, rang, settled, moved, moves, say, lines };
});

const note = (id: string, loud?: News["loud"]): News => ({
  id,
  title: id,
  line: "Said",
  ...(loud === undefined ? {} : { loud }),
});

describe("AvalonBell", () => {
  it.effect("keeps the night's news for one push, but a security notice rings at once", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NIGHT);
      const { bell, start, rang, say, lines } = yield* company;
      yield* say(note("one"), note("two"));
      yield* say(note("quiet", "silent"));
      yield* bell.tick;
      assert.deepStrictEqual(rang, []);
      // The rows are there at once; only the push waits.
      assert.deepStrictEqual(yield* lines, ["quiet · Said", "two · Said", "one · Said"]);

      yield* say(note("sign-in", "urgent"));
      yield* bell.tick;
      const urgent = { _tag: "bell", orgId, personId: zoya, ring: 4 } as const;
      assert.deepStrictEqual(rang, [urgent]);

      yield* TestClock.setTime(MORNING);
      // The host was started again meanwhile, and a teller tried its write again.
      const restarted = yield* start;
      yield* say(note("one"), note("sign-in", "urgent"));
      yield* restarted.tick;
      yield* restarted.tick;
      assert.deepStrictEqual(rang, [urgent, { ...urgent, ring: 2 }]);
      assert.lengthOf(yield* lines, 4);
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );

  it.effect("what was read rings nobody, takes its push back, and a newer one stays unread", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(NIGHT);
      const { bell, rang, settled, moved, say } = yield* company;
      yield* say(note("one"), note("two"));
      const [two] = (yield* readBell(orgId, zoya)).items;
      yield* say(note("three"));
      yield* bell.markRead(orgId, zoya, two!.seq);
      assert.deepStrictEqual(moved, ["bell"]);
      assert.deepStrictEqual(settled, [{ kinds: ["b"], personId: zoya }]);
      const { items, unread } = yield* readBell(orgId, zoya);
      assert.deepStrictEqual([unread, items.map((one) => one.unread)], [1, [true, false, false]]);
      yield* TestClock.setTime(MORNING);
      yield* bell.tick;
      assert.deepStrictEqual(rang, [{ _tag: "bell", orgId, personId: zoya, ring: 3 }]);
      // Reading it again, or someone else's reading, moves nothing.
      yield* bell.markRead(orgId, zoya, two!.seq);
      yield* bell.markRead(orgId, rhea, 9);
      // Its reading, and the bell's own first look.
      assert.lengthOf(moved, 2);
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );

  it.effect("a late paper known only by its number also says whom it is for", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(MORNING);
      yield* company;
      const store = yield* spaceStore();
      const body = `
space: papers
name: Papers
kinds:
  clients: { title: name, fields: { name: { type: text, need: true } } }
  warehouses: { title: name, fields: { name: { type: text, need: true } } }
  contacts:
    title: name
    fields:
      name: { type: text, need: true }
      client: { type: link, to: clients }
      emails: { type: text, many: true, as: email }
    takes: { received_mail: { from: emails, about: client } }
  bills:
    title: number
    asks: [client]
    fields:
      number: { type: serial, pattern: "B/{000}" }
      warehouse: { type: link, to: warehouses, need: true }
      client: { type: link, to: clients }
      holder: { type: person, start: me }
      due: { type: date }
      paid: { type: choice, of: ["yes", "no"], start: "'no'" }
    done: "paid = 'yes'"
    waits: { on: holder, by: due }
`;
      const sources = [{ space: "papers", version: 1, body }];
      const published = yield* store.publish(orgId, {
        sources,
        over: 0,
        checkId: "check-1",
        by: rhea,
      });
      assert.isTrue(published.ok, JSON.stringify(published));
      const who = yield* store.who(orgId, { id: rhea, owner: true });
      const out = yield* store.act(orgId, who, {
        requestId: "bill",
        via: "test",
        commands: [
          { do: "add", kind: "clients", as: "who", with: { name: "Orbit Dental Care" } },
          { do: "add", kind: "warehouses", as: "where", with: { name: "North shed" } },
          {
            do: "add",
            kind: "bills",
            as: "bill",
            with: { client: "$who", warehouse: "$where", due: "2026-12-20" },
          },
        ],
      });
      const bill = "ok" in out ? out.wrote.at(-1)!.id : assert.fail(JSON.stringify(out));
      const late = { id: "late", about: `${bill}:waits`, title: "", line: "" };
      const news = [{ ...late, records: [bill], wait: "waits" }];
      yield* tell({ orgId, personId: rhea, news });
      const [told] = (yield* readBell(orgId, rhea)).items;
      // An agent and a push read these two: they stay as they were.
      assert.deepStrictEqual([told!.title, told!.line], ["B/001", "North shed · Was due 20 Dec"]);
      assert.deepStrictEqual(told!.due, {
        by: "2026-12-20",
        late: true,
        dueToday: false,
        of: "North shed",
        for: "Orbit Dental Care",
      });
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );

  it.effect("a newer row about a record replaces the last, and it goes when it is not theirs", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(MORNING);
      const { sql, bell, say, lines, moved, moves, settled } = yield* company;
      const store = yield* spaceStore();
      const published = yield* store.publish(orgId, {
        sources: [{ space: "jobs", version: 1, body: JOBS }],
        over: 0,
        checkId: "check-1",
        by: rhea,
      });
      assert.isTrue(published.ok, JSON.stringify(published));
      yield* store.setRoles(orgId, { space: "jobs", person: zoya, roles: ["crew"], by: rhea });
      const act = (commands: Parameters<typeof store.act>[2]["commands"]) =>
        Effect.gen(function* () {
          const who = yield* store.who(orgId, { id: rhea, owner: true });
          const requestId = `jobs-${JSON.stringify(commands)}`;
          const out = yield* store.act(orgId, who, { requestId, via: "test", commands });
          return "ok" in out ? out.wrote[0]!.id : assert.fail(JSON.stringify(out));
        });
      const job = (item: string) =>
        act([{ do: "add", kind: "jobs", with: { item, holder: zoya, due: "2026-12-24" } }]);
      const [logo, deck] = [yield* job("Logo"), yield* job("Deck")];
      const due = (id: string, day: string): News => ({
        id: `${id}:${day}`,
        about: `${id}:waits`,
        title: "",
        line: "",
        records: [id],
        wait: "waits",
      });
      yield* say(due(logo, "eve"), due(deck, "eve"));
      assert.deepStrictEqual(yield* lines, [
        "Deck · Jobs · Due tomorrow",
        "Logo · Jobs · Due tomorrow",
      ]);
      yield* bell.tick;

      yield* TestClock.setTime(Date.parse("2026-12-26T09:00:00Z"));
      yield* say(due(logo, "late"));
      assert.deepStrictEqual(yield* lines, [
        "Logo · Jobs · Was due 24 Dec",
        "Deck · Jobs · Was due 24 Dec",
      ]);
      yield* bell.tick;
      moved.length = 0;
      settled.length = 0;

      // One is finished; the other, renamed, is given to someone else.
      yield* act([{ do: "edit", id: logo, with: { finished: "yes" } }]);
      yield* act([{ do: "edit", id: deck, with: { item: "Pitch deck" } }]);
      assert.deepStrictEqual(yield* lines, ["Pitch deck · Was due 24 Dec"]);
      // An automation's own words lead, and the day both rows know is said once.
      const late = { id: "late", title: "", records: [deck] };
      yield* say({ ...late, line: "Call the crew. · Return was due 24 Dec" });
      assert.deepStrictEqual(yield* lines, ["Pitch deck · Call the crew. · Return was due 24 Dec"]);
      // Where it waits its row says when it is due, so this leaves that out.
      const [told] = (yield* readBell(orgId, zoya)).items;
      assert.strictEqual(told!.said, "Call the crew.");
      // The app says how late it is itself, from the day; `line` stays for an agent and a push.
      assert.deepStrictEqual(told!.due, {
        by: "2026-12-24",
        late: true,
        dueToday: false,
        of: "Return",
      });
      yield* act([{ do: "edit", id: deck, with: { holder: rhea } }]);
      assert.deepStrictEqual(yield* lines, []);
      yield* TestClock.adjust("1 minute");
      yield* bell.tick;
      assert.deepStrictEqual([moved, settled], [["bell", "bell"], [{ kinds: ["b"] }]]);
      assert.strictEqual((yield* readBell(orgId, zoya)).unread, 0);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_bell`, 4);

      // Told and over again before the bell looked at what stands: open screens hear of both.
      const brief = yield* job("Brief");
      yield* say(due(brief, "late"));
      yield* bell.tick;
      moved.length = 0;
      settled.length = 0;
      yield* act([{ do: "edit", id: brief, with: { finished: "yes" } }]);
      yield* TestClock.adjust("10 seconds");
      yield* bell.tick;
      assert.deepStrictEqual([moved, settled], [["bell"], [{ kinds: ["b"] }]]);

      // Read already, a line leaves open screens as soon as its record is removed.
      const poster = yield* job("Poster");
      yield* say({ id: "poster", title: "", line: "Rhea gave it to you", records: [poster] });
      yield* bell.markRead(orgId, zoya, Number.MAX_SAFE_INTEGER);
      yield* Queue.clear(moves);
      yield* act([{ do: "reverse", id: poster }]);
      assert.strictEqual(yield* Queue.take(moves), "bell");
      assert.deepStrictEqual(
        (yield* readBell(orgId, zoya)).items.filter((one) => one.title === "Poster"),
        [],
      );
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );

  it.effect("that someone named them stays until they open the record, whatever comes of it", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(MORNING);
      const { bell, say } = yield* company;
      yield* ensureNotesSchema();
      const store = yield* spaceStore();
      yield* store.publish(orgId, {
        sources: [{ space: "jobs", version: 1, body: JOBS }],
        over: 0,
        checkId: "check-1",
        by: rhea,
      });
      yield* store.setRoles(orgId, { space: "jobs", person: zoya, roles: ["crew"], by: rhea });
      const who = yield* store.who(orgId, { id: rhea, owner: true });
      const act = (requestId: string, commands: Parameters<typeof store.act>[2]["commands"]) =>
        store.act(orgId, who, { requestId, via: "test", commands });
      const added = yield* act("add", [
        { do: "add", kind: "jobs", with: { item: "Logo", holder: zoya } },
      ]);
      const id = "ok" in added ? added.wrote[0]!.id : assert.fail(JSON.stringify(added));
      const about = (what: string, line: string): News => ({
        id: `${what}:${id}`,
        about: `${id}:${what}`,
        title: "",
        line,
        records: [id],
      });
      const rows = readBell(orgId, zoya).pipe(
        Effect.map(({ items }) => items.map((one) => [one.unread, one.said])),
      );
      yield* say(about("comment", "Rhea named you"));
      yield* bell.markRead(orgId, zoya, 9);
      yield* act("finish", [{ do: "edit", id, with: { finished: "yes" } }]);
      yield* say(about("done", "Rhea finished it"));
      assert.deepStrictEqual(yield* rows, [[true, "Rhea named you · Rhea finished it"]]);
      // Seen in the list a second time: news is read, the question is not.
      yield* bell.markRead(orgId, zoya, 9);
      assert.deepStrictEqual(yield* rows, [[true, "Rhea named you · Rhea finished it"]]);
      yield* bell.opened(orgId, rhea, id);
      assert.strictEqual((yield* readBell(orgId, zoya)).unread, 1);
      yield* bell.opened(orgId, zoya, id);
      assert.deepStrictEqual(yield* rows, [[false, "Rhea named you · Rhea finished it"]]);
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );

  it.effect(
    "drops removed comment mentions from the bell and replaces narrowed batch totals with a count-free title",
    () =>
      Effect.gen(function* () {
        yield* TestClock.setTime(MORNING);
        const { sql, bell, say, moved, settled } = yield* company;
        const store = yield* spaceStore();
        yield* store.publish(orgId, {
          sources: [{ space: "jobs", version: 1, body: JOBS }],
          over: 0,
          checkId: "check-1",
          by: rhea,
        });
        yield* store.setRoles(orgId, { space: "jobs", person: zoya, roles: ["crew"], by: rhea });
        const who = yield* store.who(orgId, { id: rhea, owner: true });
        const act = (requestId: string, commands: Parameters<typeof store.act>[2]["commands"]) =>
          Effect.gen(function* () {
            const out = yield* store.act(orgId, who, { requestId, via: "test", commands });
            return "ok" in out ? out.wrote[0]!.id : assert.fail(JSON.stringify(out));
          });
        const first = yield* act("add-1", [
          { do: "add", kind: "jobs", with: { item: "Job 1", holder: zoya } },
        ]);
        const second = yield* act("add-2", [
          { do: "add", kind: "jobs", with: { item: "Job 2", holder: zoya } },
        ]);
        yield* ensureNotesSchema();
        yield* sql`INSERT INTO avalon_engine_record_notes
            (org_id, note_id, record_id, seq, author_kind, author_id, body, request_hash, created_at)
          VALUES (${orgId}, 'enote_live', ${first}, 1, 'person', ${rhea}, 'Check @zoya', 'h1', 1),
            (${orgId}, 'enote_gone', ${second}, 1, 'person', ${rhea}, 'Removed @zoya', 'h2', 2)`;
        yield* say(
          {
            id: "comment:enote_live",
            about: `${first}:comment`,
            title: "Job",
            line: "Rhea named you in a comment",
            records: [first],
          },
          {
            id: "comment:enote_gone",
            about: `${second}:comment`,
            title: "Job",
            line: "Rhea named you in a comment",
            records: [second],
          },
          {
            id: "space-trig:batch:1",
            about: "batch:1",
            title: "Rhea gave you 2 jobs",
            line: "Jobs",
            records: [first, second],
            to: { _tag: "space", space: "jobs" },
          },
        );
        yield* bell.tick;
        moved.length = 0;
        settled.length = 0;

        // While all records and comments are live, the batch keeps its stored count title.
        const initial = yield* readBell(orgId, zoya);
        assert.strictEqual(initial.unread, 3);
        assert.strictEqual(
          initial.items.find((item) => item.to?._tag === "space")?.title,
          "Rhea gave you 2 jobs",
        );

        // Removing one comment drops only that mention from list, unread count, and push unread,
        // and the bell loop notifies open screens and settles pushes.
        yield* sql`UPDATE avalon_engine_record_notes SET removed_at = 10
          WHERE org_id = ${orgId} AND note_id = 'enote_gone'`;
        const afterNoteRemoved = yield* readBell(orgId, zoya);
        assert.strictEqual(afterNoteRemoved.unread, 2);
        assert.deepStrictEqual(
          afterNoteRemoved.items.map((item) => item.title),
          ["Rhea gave you 2 jobs", "Job 1"],
        );
        assert.lengthOf(yield* unreadBell(orgId, zoya), 2);
        yield* TestClock.adjust("1 minute");
        yield* bell.tick;
        assert.deepStrictEqual([moved, settled], [["bell"], [{ kinds: ["b"] }]]);

        // Narrowing one record of the batch replaces the stale count title while keeping line and target.
        yield* act("narrow-2", [{ do: "edit", id: second, with: { holder: rhea } }]);
        const narrowed = yield* readBell(orgId, zoya);
        const batch = narrowed.items.find((item) => item.to?._tag === "space");
        assert.deepInclude(batch, {
          title: "Space updates",
          line: "Jobs",
          to: { _tag: "space", space: "jobs" },
        });

        // Narrowing the last record hides the batch completely.
        yield* act("narrow-1", [{ do: "edit", id: first, with: { holder: rhea } }]);
        const empty = yield* readBell(orgId, zoya);
        assert.deepStrictEqual(empty.items, []);
        assert.strictEqual(empty.unread, 0);
        assert.deepStrictEqual(yield* unreadBell(orgId, zoya), []);
      }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );

  it.effect("K323 hides the lines the bell took over, and leaves what a chat keeps", () =>
    Effect.gen(function* () {
      const { sql } = yield* company;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES ('dm', ${orgId}, 'project_group', 6, '2026-12-01')`;
      const line = (id: string, form: string | null = null) =>
        sql`INSERT INTO avalon_messages (org_id, chat_id, message_id, seq, author_kind, author_role,
            kind, body, mentions_json, status, created_at, form)
          VALUES (${orgId}, 'dm', ${id}, (SELECT COUNT(*) + 1 FROM avalon_messages), 'system', 'member',
            'text', 'Words', '[]', 'posted', '2026-12-01', ${form})`;
      yield* line("kin-holder-due");
      yield* line("space-trig:abc");
      yield* line("device-linked:s1:dm");
      yield* line("kin-holder-morning", "brief");
      yield* line("kin-run-failed:abc");
      yield* sql`DROP TABLE avalon_bell`;
      yield* sql`DELETE FROM avalon_sql_migrations WHERE migration_id >= 323`;
      yield* runAvalonMigrations();
      assert.deepStrictEqual(
        yield* sql`SELECT message_id AS id FROM avalon_messages WHERE status = 'posted' ORDER BY seq`,
        [{ id: "kin-holder-morning" }, { id: "kin-run-failed:abc" }],
      );
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_messages`, 5);
    }).pipe(Effect.provide(makeMigratedSqliteLayer())),
  );
});
