import { assert, describe, it } from "@effect/vitest";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonEvent, MemoryItemHead } from "@t3tools/contracts/avalonLead";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { allTold } from "../bell/bell.testkit.ts";
import * as TestClock from "effect/testing/TestClock";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import * as Chat from "../chat/AvalonChatService.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as Memory from "../memory/Memory.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import * as AvalonTriggerInbox from "./AvalonTriggerInbox.ts";
import * as AvalonTriggerStore from "./AvalonTriggerStore.ts";
import * as Watchdogs from "./watchdogs.ts";
import { projection, timestamp } from "./threadProjection.testkit.ts";

const NOW = 1794009600000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const orgId = AvalonOrgId.make("org-a");
const HOSTILE = "![x](https://example.invalid/p) <img src=x> [a](https://example.invalid)";
const decodeHead = Schema.decodeUnknownSync(MemoryItemHead);
const decodeEvent = Schema.decodeSync(Schema.fromJsonString(AvalonEvent));

const item = (id: string, overrides: Record<string, unknown> = {}) =>
  decodeHead({
    orgId,
    id,
    path: `commitments/${id}.md`,
    kind: "commitment",
    title: id,
    status: "open",
    due: null,
    chat: "team",
    recorded_at: "2026-09-01",
    valid_from: "2026-09-01",
    invalid_at: null,
    superseded_by: null,
    review_by: "2026-12-01",
    source: "owner-chat",
    said_by: "owner",
    trust: "owner",
    links: [],
    ...overrides,
  });

type State = Watchdogs.GithubItemState;
const issue = (number: number, state: State["state"]): State => ({
  number,
  kind: "issue",
  state,
  reviewRequests: [],
});
const pull = (
  number: number,
  state: State["state"],
  reviewRequests: State["reviewRequests"] = [],
): State => ({ number, kind: "pull", state, reviewRequests });

const seed = Effect.gen(function* () {
  yield* TestClock.setTime(NOW);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Avalon', ${timestamp})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, github_login, created_at) VALUES ('owner', ${orgId}, 'owner', 'Owner', 'owner-gh', ${timestamp})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, github_login, created_at) VALUES ('alice', ${orgId}, 'alice', 'Alice', 'Alice-GH', ${timestamp})`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at, retired_at) VALUES ('lead', ${orgId}, 'Lead', 'lead', 'owner', ${timestamp}, NULL)`;
  for (const chat of ["chat", "team"])
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES (${chat}, ${orgId}, ${chat === "chat" ? "direct" : "team_group"}, ${chat === "chat" ? "direct" : null}, 0, ${timestamp})`;
  for (const [member, chat, person] of [
    ["m-owner", "chat", "owner"],
    ["m-owner-team", "team", "owner"],
    ["m-alice", "team", "alice"],
  ] as const)
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES (${member}, ${orgId}, ${chat}, 'person', ${person}, ${person === "owner" ? "owner" : "member"}, ${timestamp})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
    VALUES ('lead', ${orgId}, 'Lead', 0, '{}', '[]', 'chat')`;
  yield* sql`INSERT INTO orchestration_v2_projection_threads
    (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
    VALUES (${`inbox-${orgId}`}, ${`project-${orgId}`}, 'Inbox', 'codex', 'approval-required', 'plan', ${timestamp}, ${timestamp}, '{}')`;
});

/** A `github_recheck` request as TRIG-6 leaves it; the sweep only reads and consumes it. */
const putRecheck = (delivery: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const fireId = `gh:${orgId}:recheck:delivery:${delivery}`;
    yield* sql`INSERT INTO avalon_trigger_inbox (fire_id, org_id, payload_json, received_at)
      VALUES (${fireId}, ${orgId}, ${JSON.stringify({
        fireId,
        orgId,
        dueAt: iso(NOW),
        firedAt: iso(NOW),
        lateByMs: 0,
        payload: {
          kind: "github_recheck",
          repo: null,
          reason: "delivery_missing",
          sourceFireId: `gh:${orgId}:delivery:${delivery}`,
        },
      })}, ${NOW})`;
    return fireId;
  });

/** The owner's watch covers `Owner/Repo`, as the poller would have stored it. */
const watching = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_github_watch (org_id, login, started_at, since_at, next_at, repos_json)
    VALUES (${orgId}, 'owner-gh', 0, 0, 0, ${JSON.stringify([{ repo: "Owner/Repo", fork: false }])})`;
});

const pendingRechecks = Effect.gen(function* () {
  const inbox = yield* AvalonTriggerInbox.AvalonTriggerInbox;
  return (yield* inbox.listPending(orgId, 100, undefined, ["github_recheck"])).length;
});

const watchdogEvents = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ json: string }>`SELECT json FROM avalon_events
    WHERE org_id = ${orgId} AND tag = 'watchdog' ORDER BY dedupe_key`;
  return rows.flatMap((row) => {
    const event = decodeEvent(row.json);
    return event._tag === "watchdog"
      ? [{ finding: event.finding, itemIds: event.itemIds.map((id): string => id) }]
      : [];
  });
});

const pingsFor = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ person: string; itemId: string }>`SELECT person, item_id AS "itemId"
    FROM avalon_ping_items WHERE org_id = ${orgId} ORDER BY person, item_id`;
});

interface Harness {
  readonly items: Ref.Ref<ReadonlyArray<MemoryItemHead>>;
  readonly index: Ref.Ref<string>;
  readonly rebuilds: Ref.Ref<number>;
  readonly ticks: Map<string, Effect.Effect<void>>;
}

function services(harness: Harness) {
  const memory = Layer.unwrap(
    Effect.map(SqlClient.SqlClient, (sql) => {
      // Memory takes an org lock that a memory load holds while it waits for the SQLite writer.
      const outside = <A, E>(name: string, effect: Effect.Effect<A, E>) =>
        Effect.serviceOption(sql.transactionService).pipe(
          Effect.flatMap((open) =>
            Option.isSome(open) ? Effect.die(`Memory.${name} ran inside a transaction`) : effect,
          ),
        );
      return Layer.mock(Memory.Memory)({
        withWriterLock: (_org, effect) => effect,
        query: (org, query) =>
          outside(
            "query",
            Ref.get(harness.items).pipe(
              Effect.map((items) =>
                items
                  .filter((head) => head.orgId === org)
                  .filter((head) => query.status === undefined || head.status === query.status)
                  .map((head) => ({ ...head, duplicate: false })),
              ),
            ),
          ),
        readIndex: () => outside("readIndex", Ref.get(harness.index)),
        rebuildIndex: () =>
          outside(
            "rebuildIndex",
            Ref.update(harness.rebuilds, (n) => n + 1),
          ),
      });
    }),
  );
  return Layer.mergeAll(
    memory,
    Chat.layer.pipe(Layer.provideMerge(Hub.layer)),
    Layer.succeed(Scheduler.Scheduler, {
      register: Effect.fn("AvalonWatchdogsTest.register")(function* <E, R>(
        name: string,
        work: Effect.Effect<void, E, R>,
      ) {
        const context = yield* Effect.context<R>();
        harness.ticks.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
      }),
    }),
  ).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Repository.layer,
        AvalonTriggerStore.layer,
        AvalonTriggerInbox.layer,
        AvalonEventQueue.layer,
      ),
    ),
    Layer.provide(
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadProjection: () => Effect.succeed(projection(orgId)),
      }),
    ),
    Layer.provideMerge(
      AvalonPersistence.layer.pipe(
        Layer.provideMerge(makeMigratedSqliteLayer()),
        Layer.provideMerge(
          ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true })),
        ),
      ),
    ),
  );
}

/** Builds the service in the caller's context, so a fake reader or T3 tasks there reach its tick. */
const build = Effect.provide(Effect.service(Watchdogs.AvalonWatchdogs), Watchdogs.layer);

/** Seeded state with these memory items; GitHub is always a fake passed per call. */
const run = <A, E, R>(
  items: ReadonlyArray<MemoryItemHead>,
  body: (harness: Harness) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const harness: Harness = {
      items: yield* Ref.make(items),
      index: yield* Ref.make(`As of ${iso(NOW)}\n`),
      rebuilds: yield* Ref.make(0),
      ticks: new Map(),
    };
    return yield* Effect.gen(function* () {
      yield* seed;
      return yield* body(harness);
    }).pipe(Effect.provide(services(harness)));
  });

/** A fake GitHub that records each batched read: `repo:numbers`. */
const fakeGithub = (states: ReadonlyArray<State>, reads: Array<string>, fail = false) => ({
  readRepo: (org: AvalonOrgId, repo: string, numbers: ReadonlyArray<number>) => {
    reads.push(`${repo}:${numbers.join(",")}`);
    return fail
      ? Effect.fail(
          new Watchdogs.AvalonWatchdogGithubError({ orgId: org, repo, reason: "unavailable" }),
        )
      : Effect.succeed(states.filter((state) => numbers.includes(state.number)));
  },
});
const withGithub = (reader: Watchdogs.AvalonWatchdogGithubReaderShape | null) =>
  Effect.provideService(Watchdogs.AvalonWatchdogGithubReader, reader);

describe("github_recheck", () => {
  const closesIssue = item("ship-login", { links: ["https://github.com/owner/repo/issues/7"] });
  const mergesPr = item("rate-limit", {
    kind: "deferral",
    path: "deferrals/rate-limit.md",
    links: ["owner/repo#9"],
  });
  const halfDone = item("two-links", {
    links: ["https://github.com/owner/repo/issues/7", "https://github.com/owner/repo/issues/8"],
  });
  const otherRepo = item("elsewhere", { links: ["https://github.com/other/repo/issues/7"] });
  const condition = item("when-212-merges", {
    kind: "deferral",
    path: "deferrals/when-212-merges.md",
    on: { event: "pull_request", action: "closed", merged: true, number: 212 },
  });
  const states = [issue(7, "closed"), issue(8, "open"), pull(9, "merged"), pull(212, "merged")];

  it.effect(
    "queues a code-only watchdog event naming the commitment and the closed issue as evidence",
    () =>
      run([closesIssue, mergesPr, halfDone, otherRepo, condition], () =>
        Effect.gen(function* () {
          yield* watching;
          const service = yield* build;
          yield* putRecheck("1");
          const reads: Array<string> = [];
          yield* service.run("github_recheck", orgId).pipe(withGithub(fakeGithub(states, reads)));

          // One batched read per repo; the condition reads the owner's watched repo.
          assert.deepEqual(reads, ["other/repo:7", "owner/repo:7,8,9,212"]);
          assert.deepEqual(yield* watchdogEvents, [
            {
              finding:
                "GitHub state shows condition met (read from GitHub by code): https://github.com/Owner/Repo/pull/212 is merged.",
              itemIds: ["when-212-merges"],
            },
            {
              finding:
                "Verified on GitHub by code: https://github.com/other/repo/issues/7 is closed. Mark commitment elsewhere done and record that link as its evidence.",
              itemIds: ["elsewhere"],
            },
            {
              finding:
                "Verified on GitHub by code: https://github.com/owner/repo/pull/9 is merged. Mark deferral rate-limit done and record that link as its evidence.",
              itemIds: ["rate-limit"],
            },
            {
              finding:
                "Verified on GitHub by code: https://github.com/owner/repo/issues/7 is closed. Mark commitment ship-login done and record that link as its evidence.",
              itemIds: ["ship-login"],
            },
          ]);
          assert.equal(yield* pendingRechecks, 0);

          // A later sweep reads again but queues nothing new for the same findings.
          yield* putRecheck("2");
          yield* service.run("github_recheck", orgId).pipe(withGithub(fakeGithub(states, reads)));
          assert.equal(reads.length, 4);
          assert.equal((yield* watchdogEvents).length, 4);
          assert.equal(yield* pendingRechecks, 0);
        }),
      ),
  );

  it.effect("a deferral a tap cancelled is not told done, whatever memory still says", () => {
    const cancelled = item("rate-limit", {
      kind: "deferral",
      path: "deferrals/rate-limit.md",
      links: ["owner/repo#9"],
      due: "2026-11-20T00:00:00.000Z",
    });
    return run([cancelled], () =>
      Effect.gen(function* () {
        yield* watching;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due,
            snapshot_json, updated_at)
          VALUES (${orgId}, 'rate-limit', 'undone', ${Date.parse("2026-11-20T00:00:00.000Z")},
            'start', '{}', 0)`;
        const service = yield* build;
        yield* putRecheck("1");
        yield* service.run("github_recheck", orgId).pipe(withGithub(fakeGithub(states, [])));
        assert.deepEqual(yield* watchdogEvents, []);
      }),
    );
  });

  it.effect("leaves recheck requests pending until a reader reads every repo", () =>
    run([closesIssue], () =>
      Effect.gen(function* () {
        const service = yield* build;
        yield* putRecheck("1");
        // The default reader is unavailable: nothing is read, queued or consumed.
        yield* service.run("github_recheck", orgId);
        assert.equal(yield* pendingRechecks, 1);

        const reads: Array<string> = [];
        yield* service
          .run("github_recheck", orgId)
          .pipe(withGithub(fakeGithub([issue(7, "closed")], reads, true)));
        assert.equal(yield* pendingRechecks, 1);
        assert.deepEqual(yield* watchdogEvents, []);

        // A read that never answers times out instead of holding the tick.
        const hung = yield* service
          .run("github_recheck", orgId)
          .pipe(withGithub({ readRepo: () => Effect.never }), Effect.forkChild);
        yield* TestClock.adjust("30 seconds");
        yield* Fiber.join(hung);
        assert.equal(yield* pendingRechecks, 1);

        yield* service
          .run("github_recheck", orgId)
          .pipe(withGithub(fakeGithub([issue(7, "closed")], reads)));
        assert.equal(yield* pendingRechecks, 0);
        assert.equal((yield* watchdogEvents).length, 1);
      }),
    ),
  );
});

describe("chases", () => {
  it.effect("promise_overdue chases whoever promised an overdue commitment, once", () =>
    run(
      [
        item("overdue", { owner: "alice", due: iso(NOW - HOUR) }),
        item("later", { owner: "alice", due: iso(NOW + DAY) }),
        item("done", { owner: "alice", due: iso(NOW - DAY), status: "done" }),
      ],
      () =>
        Effect.gen(function* () {
          const service = yield* build;
          yield* service.run("promise_overdue", orgId);
          yield* service.run("promise_overdue", orgId);
          assert.deepEqual(yield* pingsFor, [{ person: "alice", itemId: "overdue" }]);
        }),
    ),
  );

  it.effect("what someone promised before they left is asked of the owner once it is late", () =>
    run(
      [
        item("later", { owner: "alice", title: "Send the deck", due: iso(NOW + HOUR) }),
        // Late before they left: whatever was being asked of them then has gone over already.
        item("earlier", { owner: "alice", due: iso(NOW - DAY) }),
      ],
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`UPDATE avalon_people SET removed_at = ${NOW} WHERE person_id = 'alice'`;
          yield* sql`UPDATE avalon_chat_members SET left_at = ${iso(NOW)} WHERE person_id = 'alice'`;
          const service = yield* build;
          yield* TestClock.adjust(2 * HOUR);
          yield* service.run("promise_overdue", orgId);
          yield* service.run("promise_overdue", orgId);
          const asked = yield* sql<{ person: string; chat: string; step: string }>`SELECT person,
              json_extract(request_json, '$.chatId') AS chat,
              json_extract(request_json, '$.nextStep') AS step FROM avalon_ping_items`;
          assert.lengthOf(asked, 1);
          assert.deepInclude(asked[0], { person: "owner", chat: "chat" });
          assert.include(
            asked[0]!.step,
            "Alice left the company, so this comes to you: Send the deck was due",
          );
        }),
    ),
  );

  it.effect("an overdue chase words its title and stored due as the reminder line does", () =>
    run(
      [
        item("timed", { owner: "alice", title: HOSTILE, due: "2026-11-06T09:00:00+05:30" }),
        item("dated", { owner: "alice", title: "Send the “final” deck", due: "2026-11-05" }),
      ],
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          // The company's zone, so the time reads the same on a host in any zone.
          yield* sql`INSERT OR REPLACE INTO avalon_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:30', '18:30', '03:00', 0, 1, '09:00', '{"from":"21:00","to":"08:00"}')`;
          const service = yield* build;
          yield* service.run("promise_overdue", orgId);
          const steps = yield* sql<{ step: string }>`SELECT
            json_extract(request_json, '$.nextStep') AS step FROM avalon_ping_items
            WHERE org_id = ${orgId} ORDER BY item_id`;
          // The title stays as written here; the line Avalon posts quotes it inert (pings.test.ts).
          assert.deepStrictEqual(
            steps.map((one) => one.step),
            [
              "Send the “final” deck was due Thu, 5 Nov. What's the status?",
              `${HOSTILE} was due Fri, 6 Nov, 9:00 am. What's the status?`,
            ],
          );
        }),
    ),
  );

  it.effect(
    "does not chase a bare-date promise before its day ends in the company's time zone",
    () =>
      run([item("tuesday", { owner: "alice", title: "Send report", due: "2026-11-10" })], () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT OR REPLACE INTO avalon_trigger_settings VALUES (${orgId}, 'America/New_York', '08:30', '18:30', '03:00', 0, 1, '09:00', '{"from":"21:00","to":"08:00"}')`;
          const service = yield* build;
          // 2026-11-09 19:30 EST (already 2026-11-10 00:30 UTC): still the evening before in New York.
          yield* TestClock.setTime(Date.parse("2026-11-10T00:30:00Z"));
          yield* service.run("promise_overdue", orgId);
          assert.deepEqual(yield* pingsFor, []);
          // 2026-11-10 18:00 EST: still Tuesday in New York.
          yield* TestClock.setTime(Date.parse("2026-11-10T23:00:00Z"));
          yield* service.run("promise_overdue", orgId);
          assert.deepEqual(yield* pingsFor, []);
          // 2026-11-11 00:01 EST (05:01 UTC): Tuesday is over -> now overdue.
          yield* TestClock.setTime(Date.parse("2026-11-11T05:01:00Z"));
          yield* service.run("promise_overdue", orgId);
          assert.deepEqual(yield* pingsFor, [{ person: "alice", itemId: "tuesday" }]);
        }),
      ),
  );

  it.effect("stale_review chases a reviewer requested over 24 hours ago", () =>
    run([item("review-me", { links: ["https://github.com/owner/repo/pull/5"] })], () =>
      Effect.gen(function* () {
        const service = yield* build;
        const states = [
          pull(5, "open", [
            { login: "alice-gh", requestedAt: NOW - 25 * HOUR },
            { login: "owner-gh", requestedAt: NOW - 2 * HOUR },
          ]),
        ];
        yield* service.run("stale_review", orgId);
        assert.deepEqual(yield* pingsFor, []);
        yield* service.run("stale_review", orgId).pipe(withGithub(fakeGithub(states, [])));
        assert.deepEqual(yield* pingsFor, [{ person: "alice", itemId: "review-me" }]);
      }),
    ),
  );

  it.effect("an answered chase stays answered until its due date moves", () =>
    run(
      [
        item("both", {
          owner: "alice",
          due: iso(NOW - HOUR),
          links: ["owner/repo#5", "owner/repo#6"],
        }),
      ],
      ({ items }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const service = yield* build;
          const stale = { login: "alice-gh", requestedAt: NOW - 25 * HOUR };
          const github = withGithub(
            fakeGithub([pull(5, "open", [stale]), pull(6, "open", [stale])], []),
          );
          const sweep = Effect.gen(function* () {
            yield* service.run("promise_overdue", orgId);
            yield* service.run("stale_review", orgId).pipe(github);
          });
          const ping = Effect.gen(function* () {
            const [row] = yield* sql<{ request: string; stoppedAt: number | null }>`SELECT
              request_json AS request, stopped_at AS "stoppedAt" FROM avalon_ping_items
              WHERE org_id = ${orgId} AND person = 'alice' AND item_id = 'both' ORDER BY item_id`;
            return row;
          });
          yield* sweep;
          const armed = yield* ping;
          assert.isNull(armed?.stoppedAt);

          // Answered: neither the overdue chase nor either stale review re-arms it.
          yield* sql`UPDATE avalon_ping_items SET stopped_at = ${NOW} WHERE org_id = ${orgId}`;
          yield* sweep;
          yield* sweep;
          assert.deepEqual(yield* ping, { request: armed?.request ?? "", stoppedAt: NOW });

          yield* Ref.set(items, [item("both", { owner: "alice", due: iso(NOW + HOUR) })]);
          yield* TestClock.adjust(2 * HOUR);
          yield* service.run("promise_overdue", orgId);
          const again = yield* ping;
          assert.isNull(again?.stoppedAt);
          // Still open and re-dated to a day that passed too: it goes on by the new date.
          yield* Ref.set(items, [item("both", { owner: "alice", due: iso(NOW + HOUR / 2) })]);
          yield* service.run("promise_overdue", orgId);
          const redated = yield* ping;
          assert.isNull(redated?.stoppedAt);
          assert.include(redated?.request, iso(NOW + HOUR / 2));
        }),
    ),
  );

  it.effect("objective_at_risk flags an objective due within 3 days with open issues", () =>
    run(
      [
        item("launch", {
          kind: "objective",
          path: "objectives/launch.md",
          due: iso(NOW + 2 * DAY),
          links: ["owner/repo#3", "owner/repo#4"],
        }),
        item("someday", {
          kind: "objective",
          path: "objectives/someday.md",
          due: iso(NOW + 5 * DAY),
          links: ["owner/repo#3"],
        }),
      ],
      () =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00',
            '02:00', 0, 1, '09:00', '{"from":"22:00","to":"07:00"}')`;
          const service = yield* build;
          const github = withGithub(fakeGithub([issue(3, "open"), issue(4, "closed")], []));
          yield* service.run("objective_at_risk", orgId).pipe(github);
          yield* service.run("objective_at_risk", orgId).pipe(github);
          assert.deepEqual(yield* allTold, [
            "owner: launch · Due Mon, 9 Nov, 5:30 am · Still open: owner/repo#3",
          ]);
        }),
    ),
  );
});

it.effect("index_freshness rebuilds INDEX.md once it is 36 hours old", () =>
  run([], ({ index, rebuilds }) =>
    Effect.gen(function* () {
      const service = yield* build;
      yield* Ref.set(index, `As of ${iso(NOW - 35 * HOUR)}\n`);
      yield* service.run("index_freshness", orgId);
      assert.equal(yield* Ref.get(rebuilds), 0);
      yield* Ref.set(index, `As of ${iso(NOW - 36 * HOUR)}\n`);
      yield* service.run("index_freshness", orgId);
      assert.equal(yield* Ref.get(rebuilds), 1);
    }),
  ),
);

describe("trigger_reconcile", () => {
  it.effect("re-arms open deferrals from memory", () =>
    run(
      [
        item("ping-ops", {
          kind: "deferral",
          path: "deferrals/ping-ops.md",
          due: iso(NOW + DAY),
          on_due: "remind",
        }),
      ],
      () =>
        Effect.gen(function* () {
          const service = yield* build;
          yield* service.run("trigger_reconcile", orgId);
          const store = yield* AvalonTriggerStore.AvalonTriggerStore;
          const armed = (yield* store.list(orgId)).filter((trigger) => trigger.enabled);
          assert.deepEqual(
            armed.map((trigger) => [trigger.id, trigger.nextRunAt]),
            [["deferral:ping-ops:due", iso(NOW + DAY)]],
          );
        }),
    ),
  );
});

it.effect("the tick runs every watchdog at startup, then each on its own interval", () =>
  run([item("ship-login", { links: ["owner/repo#7"] })], ({ ticks }) =>
    Effect.gen(function* () {
      const reads: Array<string> = [];
      yield* build.pipe(withGithub(fakeGithub([issue(7, "open")], reads)));
      const sql = yield* SqlClient.SqlClient;
      // Retention runs with trigger_reconcile: consumed rows go after 7 days, pending ones stay.
      for (const [fireId, consumedAt] of [
        ["old", NOW - 8 * DAY],
        ["recent", NOW - DAY],
      ] as const)
        yield* sql`INSERT INTO avalon_trigger_inbox (fire_id, org_id, payload_json, received_at, consumed_at)
          VALUES (${fireId}, ${orgId}, '{}', ${consumedAt}, ${consumedAt})`;
      const tick = ticks.get("avalon-watchdogs") ?? Effect.die("tick not registered");
      yield* tick;
      // github_recheck and stale_review each read once.
      assert.lengthOf(reads, 2);
      const left = yield* sql<{
        fireId: string;
      }>`SELECT fire_id AS "fireId" FROM avalon_trigger_inbox
        WHERE org_id = ${orgId} ORDER BY fire_id`;
      assert.deepEqual(
        left.map((row) => row.fireId),
        ["recent"],
      );

      yield* TestClock.adjust("5 minutes");
      yield* tick;
      assert.lengthOf(reads, 2);
      yield* TestClock.adjust("5 minutes");
      yield* tick;
      assert.lengthOf(reads, 3);
      yield* TestClock.adjust("20 minutes");
      yield* tick;
      assert.lengthOf(reads, 5);
    }),
  ),
);
