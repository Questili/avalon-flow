import { assert, describe, it } from "@effect/vitest";
import { KinOrgId, KinPersonId } from "@t3tools/contracts";
import { scopesNamed } from "../access/KinScopes.testkit.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ChatRepository from "../chat/KinChatRepository.ts";
import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import * as KinPersistence from "../persistence/KinPersistence.ts";
import * as KinRetention from "../persistence/KinRetention.ts";
import { context } from "../pulse/KinPulse.ts";
import { setHold } from "../pulse/holds.ts";
import { KinWatchdogGithubReader, type GithubItemState } from "../triggers/watchdogs.ts";
import { KIN_OWNER_LEVEL, viewerOfPeople } from "../work/teamView.ts";
import * as KinShell from "../shell/KinShell.ts";
import { ALL_KINDS } from "./kinds/all.ts";
import { invoicePaid } from "./kinds/invoicePaid.ts";
import type { CodeOutcome, WatchKind } from "./kinds/kind.ts";
import { pr } from "./kinds/pr.ts";
import { taskOut } from "./kinds/taskOut.ts";
import { turnFailed } from "./kinds/turnFailed.ts";
import * as KinWatchRounds from "./KinWatchRounds.ts";
import * as KinWatches from "./KinWatches.ts";
import * as WatchReads from "./readRpcs.ts";

// Invented company, people, clients and money only (Ambermill; Rhea, Meera; Brightwell Labs).
const orgId = KinOrgId.make("ambermill");
const otherOrg = KinOrgId.make("other-co");
const rhea = KinPersonId.make("rhea");
const meera = KinPersonId.make("meera");
const owner: WatchReads.WatchReader = { personId: rhea, viewer: KIN_OWNER_LEVEL };
const member: WatchReads.WatchReader = { personId: meera, viewer: viewerOfPeople([meera]) };
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// 25 Nov 2026, 14:10 in Kolkata.
const T0 = Date.UTC(2026, 10, 25, 8, 40);
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const layer = KinPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()));

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const stamp = "2026-10-01T00:00:00.000Z";
  for (const org of [orgId, otherOrg]) {
    yield* sql`INSERT INTO kin_orgs VALUES (${org}, 'Invented', ${stamp})`;
    yield* sql`INSERT INTO kin_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
        dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
      VALUES (${org}, 'Asia/Kolkata', '08:30', '18:00', '02:00', 0, 1, '09:00', '{}')`;
    for (const [id, prefix] of [
      ["invoices", "INV"],
      ["clients", "C"],
      ["work", "W"],
    ] as const)
      yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES (${org}, ${id}, ${id}, ${prefix}, 1, 0)`;
    yield* scopesNamed(orgId);
  }
  yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${rhea}, ${orgId}, 'rhea', 'Rhea', ${stamp}, 'owner'),
      (${meera}, ${orgId}, 'meera', 'Meera', ${stamp}, 'member')`;
  yield* scopesNamed(orgId);
  for (const [agent, domain] of [
    ["chief", "chief-of-staff"],
    ["finance", "finance"],
  ] as const) {
    yield* sql`INSERT INTO kin_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES (${agent}, ${orgId}, ${agent === "chief" ? "Chief of staff" : "Finance"}, 'lead', ${rhea}, ${stamp})`;
    yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, last_seq, created_at)
      VALUES (${`chat-${agent}`}, ${orgId}, 'team_group', 0, ${stamp})`;
    yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level_since, models_json,
        worker_projects_json, owner_chat_id, domain)
      VALUES (${agent}, ${orgId}, ${agent}, 0, '{}', '[]', ${`chat-${agent}`}, ${domain})`;
  }
  const record = (org: string, id: string, list: string, fields: Record<string, unknown>) =>
    sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, state, owner_kind,
        owner_id, side, party_id, due_at, amount_minor, currency, confirmed, created_by_kind,
        created_by_id, origin_key, created_at, updated_at, fields_json)
      VALUES (${org}, ${`r-${id}`}, ${list}, ${id}, ${`Invented ${id}`},
        ${list === "invoices" ? "waiting" : "open"}, 'agent', 'finance', 'ours',
        ${list === "invoices" ? "r-C-1" : null}, ${list === "invoices" ? T0 - 10 * DAY : null},
        ${list === "invoices" ? 9_500_000 : null}, ${list === "invoices" ? "INR" : null}, 1,
        'person', ${rhea}, ${`origin-${org}-${id}`}, ${T0 - 30 * DAY}, ${T0 - 30 * DAY},
        ${JSON.stringify(fields)})`;
  yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, state, owner_kind,
      owner_id, side, confirmed, created_by_kind, created_by_id, origin_key, created_at,
      updated_at, fields_json)
    VALUES (${orgId}, 'r-C-1', 'clients', 'C-1', 'Brightwell Labs', 'open', 'person', ${rhea},
      'ours', 1, 'person', ${rhea}, 'origin-c1', 0, 0, '{}')`;
  yield* scopesNamed(orgId);
  yield* record(orgId, "INV-11", "invoices", { number: "INV/26/011" });
  yield* record(otherOrg, "INV-1", "invoices", {});
  // What the pulse stored: INV-11 is overdue.
  yield* sql`INSERT INTO kin_pulse_facts (org_id, fact_key, sense, subject_record_id, scope_json,
      first_seen_at, last_seen_at)
    VALUES (${orgId}, 'invoice_overdue:INV-11:base=0', 'invoice_overdue', 'r-INV-11', '{}', ${T0}, ${T0})`;
});

const pay = Effect.fn("test.pay")(function* (at: number, amount = 9_500_000) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_record_payments (org_id, payment_id, record_id, amount_minor,
      currency, paid_on, origin_key, created_at, created_by_kind)
    VALUES (${orgId}, ${`pay-${at}`}, 'r-INV-11', ${amount}, 'INR', '2026-11-25', ${`p-${at}`}, ${at}, 'person')`;
  yield* touchRecord(at);
});

const touchRecord = Effect.fn("test.touchRecord")(function* (at: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO kin_record_changes (org_id, record_id, rev, at, actor_kind, actor_id, via,
      kind, fields_json)
    VALUES (${orgId}, 'r-INV-11', 2, ${at}, 'person', ${rhea}, 'owner', 'updated', '[]')`;
});

const taskCard = (status: string, updatedAt: number, pullRequests: ReadonlyArray<object> = []) =>
  JSON.stringify({
    taskId: "task-1",
    environmentId: "env-1",
    threadId: "thread-1",
    remoteEnvironmentId: null,
    title: "Invented: build the quote page",
    model: null,
    status,
    pullRequests,
    lastError: null,
    updatedAt: iso(updatedAt),
  });

const watches = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    kind: string;
    state: string;
    nextLookAt: number;
    intervalMs: number;
    lastOutcome: string | null;
    closedHow: string | null;
    aside: number;
  }>`SELECT kind, state, next_look_at AS "nextLookAt", interval_ms AS "intervalMs",
      last_outcome AS "lastOutcome", closed_how AS "closedHow", aside
    FROM kin_watches WHERE org_id = ${orgId} ORDER BY kind, watch_id`;
});

const looks = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    at: number;
    why: string | null;
    outcome: string | null;
    did: string | null;
    line: string | null;
  }>`SELECT at, why, outcome, did, line FROM kin_watch_looks
    WHERE org_id = ${orgId} AND watch_id IS NOT NULL ORDER BY at, look_id`;
});

const runAt = (at: number, find = true) =>
  TestClock.setTime(at).pipe(Effect.andThen(KinWatchRounds.round(orgId, at, { find })));

describe("Kin watches", () => {
  it.effect("each kind: found from its seeded row, then each code outcome", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind,
          agent_id, role, joined_at)
        VALUES ('member-cos', ${orgId}, 'chat-chief', 'agent', 'chief', 'member', 0)`;
      yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
          author_agent_id, author_owner_person_id, author_thread_id, author_member_id, author_role,
          kind, body, mentions_json, status, created_at)
        VALUES ('m-1', ${orgId}, 'chat-chief', 1, 'agent', 'chief', ${rhea}, 'thread-cos',
          'member-cos', 'member', 'text', '', '[]', 'posted', '2026-11-25T00:00:00.000Z')`;
      const setCard = (status: string, updatedAt: number, closed: string | null = null) =>
        sql`INSERT INTO kin_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
            revision, state_json, awaiting_json, closed_at, updated_at)
          VALUES ('card-1', ${orgId}, 'chat-chief', 'm-1', 'native', 'task', 1,
            ${taskCard(status, updatedAt, [{ url: "https://github.com/ambermill/shop/pull/7", number: 7 }])},
            '[]', ${closed}, ${iso(updatedAt)})
          ON CONFLICT (widget_id) DO UPDATE SET state_json = excluded.state_json,
            closed_at = excluded.closed_at, updated_at = excluded.updated_at`;
      yield* setCard("working", T0);
      yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state)
        VALUES ('ev-1', ${orgId}, 'chief', 'chat.message', 'P0', '{}', 0, 0, 'queued')`;
      yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, run_id, model,
          started_at, ended_at, status, event_ids, audience)
        VALUES ('wake-1', ${orgId}, 'chief', 'lead-thread', 'run-1', 'fixture', ${T0 - HOUR},
          ${T0 - HOUR + MINUTE}, 'failed', '["ev-1"]', 'owner_only')`;
      const quietKind = ALL_KINDS.find((kind) => kind.kind === "turn_quiet");
      assert.isDefined(quietKind);
      yield* sql`INSERT INTO kin_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids, quiet_since)
        VALUES ('quiet-wake', ${orgId}, 'chief', 'thread-cos', 'fixture', ${T0 - 30 * MINUTE}, 'running',
          '["quiet-event"]', ${T0 - 20 * MINUTE}),
          ('card-wake', ${orgId}, 'finance', 'thread-finance', 'fixture', ${T0 - 30 * MINUTE}, 'running',
          '[]', ${T0 - 20 * MINUTE})`;
      yield* sql`INSERT INTO kin_events (event_id, org_id, agent_id, tag, priority, json,
          received_at, queued_at, state, wakeup_id)
        VALUES ('quiet-event', ${orgId}, 'chief', 'chat.message', 'P0', '{}', 0, 0, 'claimed', 'quiet-wake')`;
      yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind,
          agent_id, role, joined_at)
        VALUES ('member-finance', ${orgId}, 'chat-finance', 'agent', 'finance', 'member', 0)`;
      yield* sql`INSERT INTO kin_messages (message_id, org_id, chat_id, seq, author_kind,
          author_agent_id, author_owner_person_id, author_thread_id, author_member_id, author_role,
          kind, body, mentions_json, status, created_at, client_message_id, widget_id)
        VALUES ('quiet-card', ${orgId}, 'chat-finance', 1, 'agent', 'finance', ${rhea}, 'thread-finance',
          'member-finance', 'member', 'text', '', '[]', 'posted', '2026-11-25T00:00:00.000Z',
          'send:kin-quiet-run:card-wake:2', 'choice:quiet-card')`;
      assert.deepStrictEqual(
        (yield* quietKind!.find(yield* context(orgId, T0))).map((one) => one.sourceKey),
        ["quiet-wake"],
      );
      let github: GithubItemState["state"] = "open";
      const reader = {
        readRepo: (_org: KinOrgId, _repo: string, numbers: ReadonlyArray<number>) =>
          Effect.succeed(
            numbers.map((number) => ({
              number,
              kind: "pull" as const,
              state: github,
              reviewRequests: [],
            })),
          ),
      };
      const at = (ms: number) => context(orgId, ms);
      const check = (kind: WatchKind, ms: number) =>
        Effect.gen(function* () {
          const [watch] = (yield* KinWatches.openWatches(orgId)).filter(
            (one) => one.kind === kind.kind,
          );
          assert.isDefined(watch);
          return yield* kind.check(yield* at(ms), watch!);
        }).pipe(Effect.provideService(KinWatchdogGithubReader, reader));
      const tag = (outcome: CodeOutcome) =>
        outcome._tag === "closed"
          ? `closed: ${outcome.how}`
          : outcome._tag === "problem" || outcome._tag === "changed" || outcome._tag === "cant_tell"
            ? `${outcome._tag}: ${outcome.line}`
            : outcome._tag;
      const rows: ReadonlyArray<{
        readonly kind: WatchKind;
        readonly about: string;
        readonly steps: ReadonlyArray<
          readonly [Effect.Effect<unknown, SqlError.SqlError, SqlClient.SqlClient>, number, string]
        >;
      }> = [
        {
          kind: invoicePaid,
          about: "Brightwell Labs' INV/26/011",
          steps: [
            [Effect.void, T0, "nothing_new"],
            [pay(T0 + HOUR, 5_000_000), T0 + HOUR, "changed: ₹45,000 still owed"],
            [pay(T0 + 2 * HOUR, 4_500_000), T0 + 2 * HOUR, "closed: INV/26/011 was paid on 25 Nov"],
            [
              sql`UPDATE kin_records SET state = 'dropped' WHERE record_id = 'r-INV-11'`,
              T0,
              "closed: no longer applies: Brightwell Labs' INV/26/011 was removed",
            ],
          ],
        },
        {
          kind: pr,
          about: "PR #7 for Invented: build the quote page",
          steps: [
            [Effect.void, T0, "nothing_new"],
            [Effect.sync(() => (github = "merged")), T0, "closed: PR #7 was merged"],
            [
              Effect.sync(() => (github = "closed")),
              T0,
              "closed: PR #7 was closed without merging",
            ],
          ],
        },
        {
          kind: taskOut,
          about: "Invented: build the quote page",
          steps: [
            [Effect.void, T0 + HOUR, "nothing_new"],
            [Effect.void, T0 + 2 * HOUR + MINUTE, "problem: no change for 2 hours"],
            [setCard("blocked", T0), T0, "problem: the work is blocked"],
            [setCard("needs_decision", T0), T0, "problem: the work waits on a decision"],
            [setCard("failed", T0), T0, "problem: the work failed"],
            [setCard("done", T0), T0, "closed: the work is done"],
            [setCard("cancelled", T0), T0, "closed: the work was stopped"],
            [
              setCard("working", T0, iso(T0)),
              T0,
              "closed: no longer applies: its task card was closed",
            ],
          ],
        },
        {
          kind: turnFailed,
          about: "Chief of staff's turn from Wed 25 Nov, 13:10",
          steps: [
            [Effect.void, T0, "nothing_new"],
            [
              sql`UPDATE kin_events SET state = 'done' WHERE event_id = 'ev-1'`,
              T0,
              "closed: the work ran later",
            ],
            [
              sql`UPDATE kin_events SET state = 'failed' WHERE event_id = 'ev-1'`,
              T0,
              "problem: its work failed 3 times and stopped",
            ],
            [
              sql`UPDATE kin_events SET state = 'expired' WHERE event_id = 'ev-1'`,
              T0,
              "closed: no longer applies: its work was dropped",
            ],
          ],
        },
        {
          kind: quietKind!,
          about: "Chief of staff's turn from Wed 25 Nov, 13:40",
          steps: [
            [
              Effect.void,
              T0,
              "problem: No sign of progress since Wed 25 Nov, 13:50. It keeps running until someone with the owner's access stops it with Stop on its chat's working line.",
            ],
            [
              sql`UPDATE kin_wakeups SET status = 'completed' WHERE org_id = ${orgId} AND wakeup_id = 'quiet-wake'`,
              T0,
              "closed: it shows progress again or ends",
            ],
          ],
        },
      ];
      for (const row of rows) {
        const found = yield* row.kind
          .find(yield* at(T0))
          .pipe(Effect.provideService(KinWatchdogGithubReader, reader));
        assert.deepStrictEqual(
          found.map((one) => one.about),
          [row.about],
          row.kind.kind,
        );
        yield* KinWatches.upsert({ orgId, at: T0, kind: row.kind, found });
        // Found again, it is the same watch.
        assert.strictEqual(yield* KinWatches.upsert({ orgId, at: T0, kind: row.kind, found }), 0);
        const said: Array<string> = [];
        for (const [change, ms] of row.steps) {
          yield* change;
          said.push(tag(yield* check(row.kind, ms)));
        }
        assert.deepStrictEqual(
          said,
          row.steps.map(([, , expected]) => expected),
          row.kind.kind,
        );
      }
      // Without a GitHub reader no pull request is found, and an existing one can't be read.
      assert.deepStrictEqual(yield* pr.find(yield* at(T0)), []);
      const [prWatch] = (yield* KinWatches.openWatches(orgId)).filter((one) => one.kind === "pr");
      assert.deepStrictEqual(yield* pr.check(yield* at(T0), prWatch!), {
        _tag: "cant_tell",
        line: "GitHub isn't connected",
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "backs off from 45 minutes to a day, snaps back when the invoice moves, and closes the moment it is paid",
    () =>
      Effect.gen(function* () {
        yield* seed;
        // Nothing open and nothing found: nothing is written.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE kin_pulse_facts SET cleared_at = ${T0}`;
        assert.isUndefined(yield* runAt(T0));
        assert.deepStrictEqual(yield* looks, []);
        yield* sql`UPDATE kin_pulse_facts SET cleared_at = NULL`;

        let at = T0;
        const gaps: Array<number> = [];
        for (let look = 0; look < 7; look++) {
          yield* runAt(at, look === 0);
          const [watch] = yield* watches;
          gaps.push((watch!.nextLookAt - at) / MINUTE);
          // Not due yet: a round finds nothing to look at.
          assert.isUndefined(yield* runAt(watch!.nextLookAt - 1, false));
          at = watch!.nextLookAt;
        }
        assert.deepStrictEqual(gaps, [45, 90, 180, 360, 720, 1440, 1440]);
        assert.deepStrictEqual(
          [...new Set((yield* looks).map((one) => `${one.why} ${one.outcome} ${one.did}`))],
          ["routine nothing_new nothing_new"],
        );
        // A change on the invoice: due at once, and the back-off starts over.
        yield* touchRecord(at + HOUR);
        yield* runAt(at + HOUR + MINUTE);
        assert.strictEqual((yield* looks).length, 8);
        assert.strictEqual((yield* watches)[0]!.nextLookAt, at + HOUR + MINUTE + 45 * MINUTE);
        // Paid in full: closed in the round the payment's change starts, with its words.
        const toggle = (rev: number, id: "money" | "invoices", on: boolean) =>
          KinShell.KinShell.use((shell) => shell.set(orgId, rhea, rev, [{ id, on }])).pipe(
            Effect.provide(KinShell.layer),
            Effect.provideService(KinRefreshObserver, { touch: () => Effect.void }),
          );
        yield* toggle(0, "invoices", false);
        yield* pay(at + 2 * HOUR);
        yield* runAt(at + 2 * HOUR + 5_000);
        assert.strictEqual((yield* watches)[0]!.state, "open");
        assert.strictEqual((yield* looks).length, 8);
        yield* toggle(1, "money", false);
        yield* runAt(at + 2 * HOUR + 6_000);
        assert.strictEqual((yield* looks).length, 8);
        yield* toggle(2, "money", true);
        yield* runAt(at + 2 * HOUR + 7_000);
        assert.deepInclude((yield* watches)[0], {
          state: "closed",
          closedHow: "INV/26/011 was paid on 25 Nov",
        });
        assert.deepInclude((yield* looks).at(-1), { outcome: "closed", did: "closed" });
        const line = yield* WatchReads.lineOn(orgId, owner, "r-INV-11");
        assert.deepInclude(line, {
          state: "closed",
          closedHow: "INV/26/011 was paid on 25 Nov",
          closedBy: { kind: "code", name: null, you: false },
        });
      }).pipe(Effect.provide(layer)),
  );

  it.effect("never looks past its latest-by, and a latest-by passing is a problem", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* TestClock.setTime(T0);
      const [found] = yield* invoicePaid.find(yield* context(orgId, T0));
      yield* KinWatches.upsert({
        orgId,
        at: T0,
        kind: invoicePaid,
        found: [{ ...found!, latestBy: T0 + HOUR }],
      });
      yield* runAt(T0, false);
      assert.strictEqual((yield* watches)[0]!.nextLookAt, T0 + 45 * MINUTE);
      yield* runAt(T0 + 45 * MINUTE, false);
      assert.strictEqual((yield* watches)[0]!.nextLookAt, T0 + HOUR);
      yield* runAt(T0 + HOUR, false);
      assert.deepInclude((yield* looks).at(-1), {
        outcome: "problem",
        did: "problem",
        line: "due by Wed 25 Nov, not done yet",
      });
      assert.deepInclude((yield* watches)[0], { state: "open", lastOutcome: "problem" });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("Look now twice queues one look; Stop, then Watch again, looks once more", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* runAt(T0);
      const [watch] = (yield* WatchReads.list(orgId, owner, {})).watches;
      yield* TestClock.setTime(T0 + MINUTE);
      const first = yield* KinWatches.look(orgId, owner, watch!.watchId);
      assert.isTrue(first.watch.looking);
      yield* TestClock.setTime(T0 + 2 * MINUTE);
      yield* KinWatches.look(orgId, owner, watch!.watchId);
      yield* runAt(T0 + 3 * MINUTE, false);
      yield* runAt(T0 + 4 * MINUTE, false);
      assert.deepStrictEqual(
        (yield* looks).map((one) => one.why),
        ["routine", "asked"],
      );
      assert.isFalse((yield* WatchReads.one(orgId, owner, watch!.watchId)).looking);
      // An asked look that finds nothing leaves the clock as the round set it: no back-off step.
      const sql = yield* SqlClient.SqlClient;
      assert.deepStrictEqual(
        yield* sql`SELECT interval_ms AS "intervalMs", next_look_at AS "nextLookAt"
          FROM kin_watches WHERE org_id = ${orgId} AND watch_id = ${watch!.watchId}`,
        [{ intervalMs: 90 * MINUTE, nextLookAt: T0 + 45 * MINUTE }],
      );

      yield* TestClock.setTime(T0 + 5 * MINUTE);
      const stopped = yield* KinWatches.stop(orgId, owner, watch!.watchId);
      assert.deepInclude(stopped.watch, {
        state: "stopped",
        closedBy: { kind: "person", name: "Rhea", you: true },
      });
      assert.deepInclude(yield* Effect.flip(KinWatches.look(orgId, owner, watch!.watchId)), {
        reason: "invalid_state",
      });
      // Stopped, it is looked at no more, however long it waits.
      yield* runAt(T0 + 3 * DAY);
      assert.lengthOf(yield* looks, 2);
      yield* TestClock.setTime(T0 + 3 * DAY + MINUTE);
      const again = yield* KinWatches.again(orgId, owner, watch!.watchId);
      assert.deepInclude(again.watch, { state: "open", looking: true, closedBy: null });
      yield* runAt(T0 + 3 * DAY + 2 * MINUTE, false);
      assert.deepStrictEqual(
        (yield* looks).map((one) => one.why),
        ["routine", "asked", "asked"],
      );
      // Stopped again, it stays listed past 30 days until its subject closes.
      yield* KinWatches.stop(orgId, owner, watch!.watchId);
      yield* TestClock.setTime(T0 + 45 * DAY);
      assert.isTrue(
        (yield* WatchReads.list(orgId, owner, {})).watches.some(
          (one) => one.watchId === watch!.watchId && one.state === "stopped",
        ),
      );
      assert.deepInclude(yield* WatchReads.lineOn(orgId, owner, "r-INV-11"), {
        watchId: watch!.watchId,
        state: "stopped",
      });
      yield* sql`UPDATE kin_records SET state = 'done' WHERE org_id = ${orgId} AND record_id = 'r-INV-11'`;
      assert.isFalse(
        (yield* WatchReads.list(orgId, owner, {})).watches.some(
          (one) => one.watchId === watch!.watchId,
        ),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a personal reminder hold cannot pause the company’s payment watch", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* setHold({
        orgId,
        at: T0 - HOUR,
        recordKey: "INV-11",
        forPersonId: rhea,
        by: { _tag: "person", personId: rhea },
        onWordOf: null,
        until: T0 + 2 * DAY,
        note: null,
        covered: () => [],
      });
      yield* runAt(T0);
      assert.deepStrictEqual(
        (yield* looks).map((one) => one.outcome),
        ["nothing_new"],
      );
      assert.isNull((yield* WatchReads.lineOn(orgId, owner, "r-INV-11"))?.aside);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a set-aside invoice sleeps, then wakes when its hold ends", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      yield* sql`INSERT INTO kin_holds (hold_id, org_id, record_id, until_at, set_by_kind,
          set_by_id, set_at)
        VALUES ('hold-1', ${orgId}, 'r-INV-11', ${T0 + 2 * DAY}, 'person', ${rhea}, ${T0 - HOUR})`;
      yield* runAt(T0);
      assert.deepStrictEqual(yield* looks, []);
      const line = yield* WatchReads.lineOn(orgId, owner, "r-INV-11");
      assert.deepStrictEqual(line?.aside, { until: iso(T0 + 2 * DAY) });
      // Each first interval it reads the hold again, and still sleeps.
      for (let at = T0 + 45 * MINUTE; at < T0 + 2 * DAY; at += 45 * MINUTE) yield* runAt(at, false);
      assert.deepStrictEqual(yield* looks, []);
      yield* runAt(T0 + 2 * DAY + MINUTE);
      assert.deepStrictEqual(
        (yield* looks).map((one) => one.outcome),
        ["nothing_new"],
      );
      assert.isNull((yield* WatchReads.lineOn(orgId, owner, "r-INV-11"))?.aside);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "reminder hold pauses routine checks (including partial payment) but does not prevent closure when paid in full",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* seed;
        yield* sql`INSERT INTO kin_holds (hold_id, org_id, record_id, until_at, set_by_kind,
            set_by_id, set_at)
          VALUES ('hold-pay', ${orgId}, 'r-INV-11', ${T0 + 2 * DAY}, 'person', ${rhea}, ${T0 - HOUR})`;
        yield* runAt(T0);
        assert.deepStrictEqual(yield* looks, []);
        assert.deepStrictEqual((yield* WatchReads.lineOn(orgId, owner, "r-INV-11"))?.aside, {
          until: iso(T0 + 2 * DAY),
        });
        // Partial payment while held keeps the hold active and avoids noisy reminder checks.
        yield* pay(T0 + HOUR, 5_000_000);
        yield* runAt(T0 + HOUR + MINUTE);
        assert.strictEqual((yield* watches)[0]!.state, "open");
        assert.strictEqual((yield* watches)[0]!.aside, 1);
        assert.deepStrictEqual(yield* looks, []);
        // Full payment while the hold is still active closes the watch immediately.
        yield* pay(T0 + 2 * HOUR, 4_500_000);
        yield* runAt(T0 + 2 * HOUR + MINUTE);
        assert.deepInclude((yield* watches)[0], {
          state: "closed",
          closedHow: "INV/26/011 was paid on 25 Nov",
          aside: 0,
        });
        assert.deepInclude((yield* looks).at(-1), { outcome: "closed", did: "closed" });
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "keeps remaining balance across partial payment and fallback checks, reopens auto-closed watches on payment void, preserves explicit stops and retired agents, and makes no unauthorized mutations",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* seed;
        yield* runAt(T0);
        assert.deepInclude((yield* looks)[0], { outcome: "nothing_new", line: "nothing new" });

        // Partial payment of ₹50,000 on ₹95,000 keeps the watch open with ₹45,000 remaining.
        const tPartial = T0 + 10 * MINUTE;
        yield* pay(tPartial, 5_000_000);
        yield* runAt(tPartial + MINUTE);
        assert.deepInclude((yield* watches)[0], {
          state: "open",
          lastOutcome: "changed",
          intervalMs: 90 * MINUTE,
        });
        assert.strictEqual(
          (yield* WatchReads.lineOn(orgId, owner, "r-INV-11"))?.lastLine,
          "₹45,000 still owed",
        );
        assert.deepInclude((yield* looks).at(-1), {
          outcome: "changed",
          did: "checked_work",
          line: "₹45,000 still owed",
        });

        // Quiet fallback check backs off and logs nothing_new while keeping remaining balance on the line.
        const nextFallback = (yield* watches)[0]!.nextLookAt;
        yield* runAt(nextFallback, false);
        assert.deepInclude((yield* watches)[0], {
          state: "open",
          lastOutcome: "nothing_new",
          intervalMs: 180 * MINUTE,
        });
        assert.strictEqual(
          (yield* WatchReads.lineOn(orgId, owner, "r-INV-11"))?.lastLine,
          "₹45,000 still owed",
        );
        assert.deepInclude((yield* looks).at(-1), {
          outcome: "nothing_new",
          did: "nothing_new",
          line: "₹45,000 still owed",
        });

        // Full payment closes the watch automatically.
        const tFull = nextFallback + 5 * MINUTE;
        yield* pay(tFull, 4_500_000);
        yield* sql`UPDATE kin_records SET state = 'done' WHERE org_id = ${orgId} AND record_id = 'r-INV-11'`;
        yield* sql`UPDATE kin_pulse_facts SET cleared_at = ${tFull} WHERE org_id = ${orgId}`;
        yield* runAt(tFull + MINUTE);
        assert.deepInclude((yield* watches)[0], {
          state: "closed",
          closedHow: "INV/26/011 was paid on 25 Nov",
        });

        // Voiding the second payment reopens the auto-closed watch even with pulse fact cleared.
        const tVoidPartial = tFull + 10 * MINUTE;
        yield* sql`UPDATE kin_record_payments SET voided_at = ${tVoidPartial}
          WHERE org_id = ${orgId} AND payment_id = ${`pay-${tFull}`}`;
        yield* sql`UPDATE kin_records SET state = 'waiting' WHERE org_id = ${orgId} AND record_id = 'r-INV-11'`;
        yield* touchRecord(tVoidPartial);
        yield* runAt(tVoidPartial + MINUTE);
        assert.deepInclude((yield* watches)[0], {
          state: "open",
          lastOutcome: "changed",
          closedHow: null,
        });
        assert.strictEqual(
          (yield* WatchReads.lineOn(orgId, owner, "r-INV-11"))?.lastLine,
          "payment reversed, ₹45,000 still owed",
        );

        // Pay again, close, then void ALL payments -> full ₹95,000 owed again.
        const tFull2 = tVoidPartial + 10 * MINUTE;
        yield* pay(tFull2, 4_500_000);
        yield* sql`UPDATE kin_records SET state = 'done' WHERE org_id = ${orgId} AND record_id = 'r-INV-11'`;
        yield* runAt(tFull2 + MINUTE);
        assert.strictEqual((yield* watches)[0]!.state, "closed");

        const tVoidAll = tFull2 + 10 * MINUTE;
        yield* sql`UPDATE kin_record_payments SET voided_at = ${tVoidAll}
          WHERE org_id = ${orgId} AND record_id = 'r-INV-11' AND voided_at IS NULL`;
        yield* sql`UPDATE kin_records SET state = 'waiting' WHERE org_id = ${orgId} AND record_id = 'r-INV-11'`;
        yield* touchRecord(tVoidAll);
        yield* runAt(tVoidAll + MINUTE);
        assert.strictEqual((yield* watches)[0]!.state, "open");
        assert.strictEqual(
          (yield* WatchReads.lineOn(orgId, owner, "r-INV-11"))?.lastLine,
          "payment reversed, ₹95,000 still owed",
        );

        // Role/scope check: member still cannot see or act on the reopened money watch.
        assert.deepStrictEqual((yield* WatchReads.list(orgId, member, {})).watches, []);
        assert.isUndefined(yield* WatchReads.lineOn(orgId, member, "r-INV-11"));

        // Explicit stop is NEVER reopened by later payments or voids.
        const [w] = (yield* WatchReads.list(orgId, owner, {})).watches;
        yield* TestClock.setTime(tVoidAll + 5 * MINUTE);
        yield* KinWatches.stop(orgId, owner, w!.watchId);
        assert.strictEqual((yield* watches)[0]!.state, "stopped");
        const tAfterStop = tVoidAll + 10 * MINUTE;
        yield* pay(tAfterStop, 9_500_000);
        yield* sql`UPDATE kin_records SET state = 'done' WHERE org_id = ${orgId} AND record_id = 'r-INV-11'`;
        yield* runAt(tAfterStop + MINUTE);
        assert.strictEqual((yield* watches)[0]!.state, "stopped");
        yield* sql`UPDATE kin_record_payments SET voided_at = ${tAfterStop + 2 * MINUTE}
          WHERE org_id = ${orgId} AND payment_id = ${`pay-${tAfterStop}`}`;
        yield* sql`UPDATE kin_records SET state = 'waiting' WHERE org_id = ${orgId} AND record_id = 'r-INV-11'`;
        yield* touchRecord(tAfterStop + 2 * MINUTE);
        yield* runAt(tAfterStop + 3 * MINUTE);
        assert.strictEqual((yield* watches)[0]!.state, "stopped");

        // Retired agent's closed watch is NOT reopened by payment void.
        yield* TestClock.setTime(tAfterStop + 4 * MINUTE);
        yield* KinWatches.again(orgId, owner, w!.watchId);
        yield* sql`UPDATE kin_agents SET retired_at = ${iso(tAfterStop + 5 * MINUTE)}
          WHERE org_id = ${orgId} AND agent_id = 'finance'`;
        yield* KinWatches.closeRetired(orgId, "finance" as never, tAfterStop + 5 * MINUTE);
        yield* touchRecord(tAfterStop + 6 * MINUTE);
        yield* runAt(tAfterStop + 7 * MINUTE);
        assert.deepInclude((yield* watches)[0], {
          state: "closed",
          closedHow: "its agent was retired",
        });

        // Watch rounds never post chat messages or record payments on their own.
        const [{ messages } = { messages: 0 }] = yield* sql<{ messages: number }>`
          SELECT COUNT(*) AS messages FROM kin_messages WHERE org_id = ${orgId}`;
        assert.strictEqual(messages, 0);
        const [{ agentPayments } = { agentPayments: 0 }] = yield* sql<{ agentPayments: number }>`
          SELECT COUNT(*) AS "agentPayments" FROM kin_record_payments
          WHERE org_id = ${orgId} AND created_by_kind <> 'person'`;
        assert.strictEqual(agentPayments, 0);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("the watch list pages past 500, saying how many more there are", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      yield* runAt(T0);
      yield* sql`CREATE TEMP TABLE copies AS
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 504)
        SELECT w.* FROM kin_watches w JOIN n WHERE w.org_id = ${orgId}
          AND w.watch_id = (SELECT MIN(watch_id) FROM kin_watches WHERE org_id = ${orgId})`;
      yield* sql`UPDATE copies SET watch_id = watch_id || '-' || rowid,
        source_key = source_key || '-' || rowid`;
      const [{ n } = { n: 0 }] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM kin_watches`;
      assert.strictEqual(n, 1);
      yield* sql`INSERT INTO kin_watches SELECT * FROM copies`;
      const first = yield* WatchReads.list(orgId, owner, {});
      assert.strictEqual(first.watches.length, 500);
      assert.strictEqual(first.more, 5);
      const rest = yield* WatchReads.list(orgId, owner, { offset: 500 });
      assert.strictEqual(rest.watches.length, 5);
      assert.strictEqual(rest.more, 0);
      assert.strictEqual(
        new Set([...first.watches, ...rest.watches].map((one) => one.watchId)).size,
        505,
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a teammate never reaches a money watch, nor anyone another company's", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* runAt(T0);
      const [watch] = (yield* WatchReads.list(orgId, owner, {})).watches;
      assert.deepInclude(watch, {
        kind: "invoice_paid",
        recordKey: "INV-11",
        agentName: "Finance",
      });
      assert.deepStrictEqual((yield* WatchReads.list(orgId, member, {})).watches, []);
      assert.isUndefined(yield* WatchReads.lineOn(orgId, member, "r-INV-11"));
      for (const act of [KinWatches.look, KinWatches.stop, KinWatches.again])
        assert.deepInclude(yield* Effect.flip(act(orgId, member, watch!.watchId)), {
          reason: "not_found",
        });
      assert.strictEqual((yield* WatchReads.log(orgId, member, {})).rows.length, 0);
      // Another company's: unknown, even to its own owner level.
      for (const act of [KinWatches.look, KinWatches.stop, KinWatches.again])
        assert.deepInclude(yield* Effect.flip(act(otherOrg, owner, watch!.watchId)), {
          reason: "not_found",
        });
      assert.deepStrictEqual((yield* WatchReads.list(otherOrg, owner, {})).watches, []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "any teammate who sees a person-set work watch can stop it (owner, co-owner, visible member), while a hidden watch returns not_found",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const stamp = "2026-10-01T00:00:00.000Z";
        const coOwnerId = KinPersonId.make("dev");
        const zoyaId = KinPersonId.make("zoya");
        const coOwner: WatchReads.WatchReader = { personId: coOwnerId, viewer: KIN_OWNER_LEVEL };
        const zoya: WatchReads.WatchReader = {
          personId: zoyaId,
          viewer: viewerOfPeople([zoyaId]),
        };
        yield* sql`INSERT INTO kin_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES (${coOwnerId}, ${orgId}, 'dev', 'Dev', ${stamp}, 'co_owner'),
                 (${zoyaId}, ${orgId}, 'zoya', 'Zoya', ${stamp}, 'member')`;
        yield* scopesNamed(orgId);
        // Team-visible task W-1 (both Meera and Zoya see it) and private task W-2 (only Zoya/owner see it).
        yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, state, owner_kind,
            owner_id, side, confirmed, team_shared, created_by_kind, created_by_id, origin_key, created_at, updated_at, fields_json)
          VALUES (${orgId}, 'r-W-1', 'work', 'W-1', 'Invented team task', 'open', 'person', ${zoyaId},
            'ours', 1, 1, 'person', ${zoyaId}, 'origin-w1', 0, 0, '{}'),
                 (${orgId}, 'r-W-2', 'work', 'W-2', 'Invented private task', 'open', 'person', ${zoyaId},
            'ours', 1, 0, 'person', ${zoyaId}, 'origin-w2', 0, 0, '{}')`;
        yield* scopesNamed(orgId);
        yield* sql`INSERT INTO kin_watches (org_id, watch_id, kind, source, source_key, record_id,
            subject_ref, about, closes_when, agent_id, audience, why, set_by_kind, set_by_id,
            for_person_id, next_look_at, interval_ms, state, created_at, updated_at)
          VALUES (${orgId}, 'w-team', 'task_out', 'person', 'r-W-1', 'r-W-1', 'W-1',
            'Invented team watch', 'When W-1 closes', 'chief', 'person', 'Asked', 'person', ${zoyaId},
            ${zoyaId}, ${T0}, ${45 * MINUTE}, 'open', ${T0}, ${T0}),
                 (${orgId}, 'w-priv', 'task_out', 'person', 'r-W-2', 'r-W-2', 'W-2',
            'Invented secret watch', 'When W-2 closes', 'chief', 'owner', 'Asked', 'person', ${zoyaId},
            ${zoyaId}, ${T0}, ${45 * MINUTE}, 'open', ${T0}, ${T0})`;
        // Member who can see the team watch (Meera, NOT the setter Zoya) can stop it, and Zoya is told in a plain system line.
        yield* sql`INSERT INTO kin_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
          VALUES ('chat-zoya', ${orgId}, 'direct', ${`${zoyaId}:chief`}, 0, ${stamp})`;
        yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('cz-zoya', ${orgId}, 'chat-zoya', 'person', ${zoyaId}, 'member', ${stamp})`;
        yield* sql`INSERT INTO kin_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
          VALUES ('cz-chief', ${orgId}, 'chat-zoya', 'agent', 'chief', 'member', ${stamp})`;
        const byMember = yield* KinWatches.stop(orgId, member, "w-team");
        assert.deepInclude(byMember.watch, {
          state: "stopped",
          closedBy: { kind: "person", name: "Meera", you: true },
        });
        const told = yield* sql<{ kind: string; authorKind: string; body: string }>`
          SELECT kind, author_kind AS "authorKind", body FROM kin_messages
          WHERE org_id = ${orgId} AND chat_id = 'chat-zoya' AND kind = 'system' ORDER BY seq`;
        assert.lengthOf(told, 1);
        assert.strictEqual(told[0]?.authorKind, "system");
        assert.include(told[0]!.body, "Meera");
        assert.include(told[0]!.body, "Invented team watch");
        yield* KinWatches.again(orgId, member, "w-team");
        // Co-owner and owner can stop watches too.
        assert.strictEqual(
          (yield* KinWatches.stop(orgId, coOwner, "w-team")).watch.state,
          "stopped",
        );
        yield* KinWatches.again(orgId, coOwner, "w-team");
        assert.strictEqual((yield* KinWatches.stop(orgId, owner, "w-team")).watch.state, "stopped");
        // Member who cannot see the private watch (Meera) gets not_found, revealing nothing.
        const denied = yield* Effect.flip(KinWatches.stop(orgId, member, "w-priv"));
        assert.deepInclude(denied, {
          reason: "not_found",
          message: "Avalon Flow isn't watching that.",
        });
        // Zoya (who sees W-2) can still stop her private watch; stopping her own posts no extra notice.
        const beforeSelf = (yield* sql`SELECT 1 FROM kin_messages WHERE org_id = ${orgId}
          AND chat_id = 'chat-zoya' AND kind = 'system'`).length;
        assert.strictEqual((yield* KinWatches.stop(orgId, zoya, "w-priv")).watch.state, "stopped");
        assert.lengthOf(
          yield* sql`SELECT 1 FROM kin_messages WHERE org_id = ${orgId}
            AND chat_id = 'chat-zoya' AND kind = 'system'`,
          beforeSelf,
        );
      }).pipe(Effect.provide(Layer.provideMerge(ChatRepository.layer, layer))),
  );

  it.effect(
    "the log folds runs of nothing-new looks, pages by day, and looks go after 30 days",
    () =>
      Effect.gen(function* () {
        yield* seed;
        let at = T0;
        for (let look = 0; look < 3; look++) {
          yield* runAt(at, look === 0);
          at = (yield* watches)[0]!.nextLookAt;
        }
        yield* pay(at + MINUTE);
        yield* runAt(at + 2 * MINUTE);
        yield* TestClock.setTime(at + 3 * MINUTE);
        const day = yield* WatchReads.log(orgId, owner, { timeZone: "Asia/Kolkata" });
        assert.strictEqual(day.day, "2026-11-25");
        assert.deepStrictEqual(
          day.rows.map((row) =>
            row._tag === "look"
              ? `${row.look.outcome}: ${row.look.line}`
              : `folded ${row.folded.count}`,
          ),
          ["closed: INV/26/011 was paid on 25 Nov", "folded 3"],
        );
        assert.strictEqual(day.watching, 0);
        assert.isNull(day.earlier);
        // A day with no looks pages back to the latest that had some.
        const before = yield* WatchReads.log(orgId, owner, { day: "2026-11-24" });
        assert.deepStrictEqual(before.rows, []);
        assert.isNull(before.earlier);
        const after = yield* WatchReads.log(orgId, owner, { day: "2026-11-26" });
        assert.strictEqual(after.earlier, "2026-11-25");

        yield* TestClock.setTime(T0 + 31 * DAY);
        yield* KinRetention.prune();
        assert.deepStrictEqual(yield* looks, []);
        assert.lengthOf(yield* watches, 1);
      }).pipe(Effect.provide(layer)),
  );
});
