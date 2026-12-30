import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { HOUR_MS } from "../durations.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { ensureFeedTables } from "../spaceEngine/feeds/schema.ts";
import { WHY_READ_CAP, WhyReadInput, whyFacts } from "./agentRead.ts";

// Invented company: Ambermill, its owner Rhea and a member, Zoya.
const database = makeMigratedSqliteLayer();
const orgId = AvalonOrgId.make("ambermill");
const zoya = AvalonPersonId.make("zoya");
const now = Date.parse("2026-12-15T09:00:00.000Z");
const created = "2026-12-01T00:00:00.000Z";

const company = Effect.fn("test.company")(function* () {
  yield* TestClock.setTime(now);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', ${created})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea Kapoor', ${created}, 'owner'),
      (${zoya}, ${orgId}, 'zoya', 'Zoya Sheikh', ${created}, 'member')`;
  yield* sql`INSERT INTO avalon_connections (org_id, connection_id, preset, label, kind, url_host, auth,
      reach, state, account_label, created_at, updated_at, person_id)
    VALUES (${orgId}, 'company', 'google', 'Mail', 'builtin', 'gmail.googleapis.com', 'oauth', 'closed',
        'needs_sign_in', 'hello@ambermill.example', 1, ${now - HOUR_MS}, NULL),
      (${orgId}, 'zoya-own', 'google', 'Mail', 'builtin', 'gmail.googleapis.com', 'oauth', 'closed',
        'needs_sign_in', 'zoya.home@mail.example', 1, ${now - 2 * HOUR_MS}, ${zoya})`;
  yield* ensureFeedTables();
  yield* rule(sql, "bank", "alerts@tidewater-bank.example");
  return sql;
});

const UNCONFIRMED = "The mail server couldn't confirm who sent it.";
const rule = Effect.fn("test.rule")(function* (
  sql: SqlClient.SqlClient,
  id: string,
  address: string,
  person: string | null = null,
) {
  yield* sql`INSERT INTO avalon_engine_feeds (org_id, feed_id, space, address, plan_json, state,
      created_by, created_at, updated_at, person_id)
    VALUES (${orgId}, ${id}, 'money', ${address}, '{"kind":"bank_alerts"}', 'on', 'rhea', 0, 0,
      ${person})`;
});
const alert = (
  sql: SqlClient.SqlClient,
  id: string,
  seenAt: number,
  state = "held",
  why: string = UNCONFIRMED,
  feed = "bank",
) =>
  sql`INSERT INTO avalon_engine_feed_items (org_id, feed_id, item_id, connection_id, message_ref,
      subject, received_at, state, why, next_at, done_at)
    VALUES (${orgId}, ${feed}, ${id}, 'company', ${id}, 'Rs 4,200 spent at Marigold Cafe', ${seenAt},
      ${state}, ${why}, 0, ${seenAt})`;

it.effect("returns at most the cap, newest first, and says there is more", () =>
  Effect.gen(function* () {
    const sql = yield* company();
    for (let i = 0; i < WHY_READ_CAP + 5; i++) yield* alert(sql, `a${i}`, now - i * 60_000);
    yield* alert(sql, "counted", now, "made");
    const read = yield* whyFacts(orgId, null, { kind: "bank_alert" });
    assert.lengthOf(read.facts, WHY_READ_CAP);
    assert.isTrue(read.more);
    assert.strictEqual(read.facts[0]?.at, "2026-12-15T09:00:00.000Z");
    assert.isTrue(read.facts.every((fact, i) => i === 0 || read.facts[i - 1]!.at >= fact.at));
    assert.include(read.facts[0]?.why, "couldn't confirm who sent it");
  }).pipe(Effect.provide(database)),
);

it.effect("a name finds a reason older than the newest answers", () =>
  Effect.gen(function* () {
    const sql = yield* company();
    for (let i = 0; i < WHY_READ_CAP + 5; i++) yield* alert(sql, `a${i}`, now - i * 60_000);
    yield* rule(sql, "harbor", "alerts@harbor.example");
    yield* alert(sql, "older", now - 2 * HOUR_MS, "held", UNCONFIRMED, "harbor");
    const read = yield* whyFacts(orgId, null, { kind: "bank_alert", about: "harbor" });
    assert.deepStrictEqual(
      read.facts.map((fact) => fact.about),
      ["A mail for bank alerts on hello@ambermill.example"],
    );
  }).pipe(Effect.provide(database)),
);

it.effect("reads the last 24 hours unless asked further back, up to 14 days", () =>
  Effect.gen(function* () {
    const sql = yield* company();
    yield* alert(sql, "today", now - 2 * HOUR_MS);
    yield* alert(sql, "yesterday", now - 30 * HOUR_MS, "skipped");
    const day = yield* whyFacts(orgId, null, { kind: "bank_alert" });
    assert.deepStrictEqual(
      day.facts.map((fact) => fact.at),
      ["2026-12-15T07:00:00.000Z"],
    );
    assert.isNull(day.note);
    const two = yield* whyFacts(orgId, null, { kind: "bank_alert", hours: 48 });
    assert.lengthOf(two.facts, 2);
    assert.isFalse(two.more);
    assert.isNotNull((yield* whyFacts(orgId, null, { hours: 14 * 24 })).note);
    const decode = Schema.decodeUnknownExit(WhyReadInput);
    assert.isTrue(Exit.isFailure(decode({ hours: 14 * 24 + 1 })));
    assert.isTrue(Exit.isFailure(decode({ hours: 0 })));
  }).pipe(Effect.provide(database)),
);

it.effect("a person's own mailbox shows its address only to them", () =>
  Effect.gen(function* () {
    yield* company();
    const owner = yield* whyFacts(orgId, null, { kind: "connection" });
    const ownerText = JSON.stringify(owner);
    assert.notInclude(ownerText, "zoya.home@mail.example");
    assert.deepStrictEqual(
      owner.facts.map(({ about, fix }) => ({ about, fix })),
      [
        { about: "hello@ambermill.example", fix: "Sign in again in Settings › Connections." },
        {
          about: "Zoya Sheikh's own mailbox",
          fix: "Only Zoya Sheikh can sign in again, in their own Settings.",
        },
      ],
    );
    const own = yield* whyFacts(orgId, zoya, {});
    assert.deepStrictEqual(
      own.facts.map(({ about, fix }) => ({ about, fix })),
      [
        {
          about: "zoya.home@mail.example",
          fix: "Sign in again in Settings › Connections › Your mailboxes.",
        },
      ],
    );
    // A member's read never reaches the company's bank alerts, even asked by kind.
    assert.lengthOf((yield* whyFacts(orgId, zoya, { kind: "bank_alert" })).facts, 0);
  }).pipe(Effect.provide(database)),
);

it.effect("carries no sender address, subject or mail text from outside", () =>
  Effect.gen(function* () {
    const sql = yield* company();
    yield* alert(sql, "held", now - HOUR_MS, "held", "“Marigold Cafe” fits two suppliers.");
    // Zoya's own card mail is hers: no owner hears that it exists.
    yield* rule(sql, "zoya-card", "card@harbor.example", zoya);
    yield* alert(sql, "own", now - HOUR_MS, "skipped", "You passed it over.", "zoya-card");
    yield* sql`INSERT INTO avalon_bill_mail (org_id, connection_id, message_id, address, state, reason,
        next_at, queued_at, done_at)
      VALUES (${orgId}, 'company', 'bill-1', 'billing@harbor-power.example', 'skipped', 'unverified',
        0, 0, ${now - HOUR_MS})`;
    const read = yield* whyFacts(orgId, null, { hours: 48 });
    const text = JSON.stringify(read);
    assert.notInclude(text, "tidewater-bank.example");
    assert.notInclude(text, "harbor-power.example");
    assert.notInclude(text, "Marigold");
    assert.sameMembers(
      read.facts.map((fact) => fact.kind),
      ["bank_alert", "bill_mail", "connection", "connection"],
    );
  }).pipe(Effect.provide(database)),
);
