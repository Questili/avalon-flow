import { assert, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { DAY_MS } from "../durations.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { emptyWorld, FakeGitHub } from "./fakeGitHub.ts";
import { AvalonGitHubApi } from "./GitHubWatch.ts";
import {
  CHECKS_OFFER,
  checksAt,
  checksFollowUp,
  checksLine,
  claimChecksWords,
} from "./headChecks.ts";

const orgId = AvalonOrgId.make("invented-org");
const ownerId = AvalonPersonId.make("rhea");
const agentId = "engineering";
const repo = "tidewater/dispatch";
const sha = "1234567890";
const settings = `repos/${repo}/actions/permissions`;
const checksPath = `repos/${repo}/commits/${sha}/check-runs?per_page=100`;
const statusesPath = `repos/${repo}/commits/${sha}/status?per_page=100`;
const database = makeMigratedSqliteLayer();
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = "2026-11-01T00:00:00Z";
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Tidewater Freight', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
    VALUES (${ownerId}, ${orgId}, 'rhea', 'Rhea', ${at})`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES (${agentId}, ${orgId}, 'Engineering', 'lead', ${ownerId}, ${at})`;
});

const ok = (body: unknown) => ({ status: 200, headers: {}, body, text: "" });
const run = (name: string, conclusion: string | null, status = "completed") => ({
  name,
  status,
  conclusion,
});
const none = { _tag: "none" } as const;
const running = { _tag: "running", done: 0, total: 1 } as const;
const follow = (checks: typeof none | typeof running, repoName = repo) =>
  checksFollowUp({ orgId, repo: repoName, checks });
/** What the chat is told after a change with these checks was reviewed. */
const told = (checks: typeof none | typeof running, repoName = repo) =>
  Effect.gen(function* () {
    return (yield* follow(checks, repoName)) ? yield* claimChecksWords(orgId, repoName) : undefined;
  });
const OFF =
  "Checks aren't running on tidewater/dispatch, so no tests ran. You can turn them on in [its Actions settings](https://github.com/tidewater/dispatch/settings/actions).";
const fakeApi = (actions: 403 | 404 | boolean) => {
  const github = new FakeGitHub(emptyWorld("rhea", 0));
  github.addRepo({ full_name: repo });
  return Layer.succeed(AvalonGitHubApi, {
    connected: () => Effect.succeed({ login: "rhea", orgs: ["tidewater"] }),
    call: ({ path }) =>
      Effect.sync(() => {
        if (path === settings)
          return typeof actions === "number"
            ? { ...ok({ enabled: false }), status: actions }
            : ok({ enabled: actions });
        return { ...github.handle("GET", path, {}, {}), text: "" };
      }),
  });
};

it.effect("done, running, none and unavailable map to their lines", () =>
  Effect.gen(function* () {
    for (const { answer, line } of [
      {
        answer: ok({ check_runs: [run("dispatch", "success"), run("unused", "skipped")] }),
        line: "Checks at 1234567: 1 passed.",
      },
      {
        answer: ok({
          check_runs: [
            run("dispatch", "success"),
            run("types", "timed_out"),
            run("unit", "failure"),
          ],
        }),
        line: "Checks at 1234567: 1 passed, 2 failed (types, unit).",
      },
      {
        answer: ok({ check_runs: [run("dispatch", "success"), run("unit", null, "in_progress")] }),
        line: "Checks at 1234567: 1 of 2 finished; this review didn't wait for the rest.",
      },
      {
        answer: ok({ check_runs: [run(`unit ${"x".repeat(100)}`, "failure")] }),
        line: `Checks at 1234567: 0 passed, 1 failed (unit ${"x".repeat(74)}…).`,
      },
      { answer: ok({ check_runs: [] }), line: "Checks at 1234567: none ran on this change." },
      ...[
        { ...ok({ check_runs: [] }), status: 403 },
        ok({ check_runs: [{ name: "dispatch" }] }),
        ok({ total_count: 101, check_runs: [run("dispatch", "success")] }),
      ].map((answer) => ({ answer, line: "Checks at 1234567: Avalon Flow couldn't read them." })),
    ]) {
      const result = yield* checksAt(orgId, repo, sha).pipe(
        Effect.provideService(AvalonGitHubApi, {
          connected: () => Effect.die("not needed to read checks"),
          call: ({ path }) =>
            Effect.sync(() => {
              assert.include([checksPath, statusesPath], path);
              return path === checksPath ? answer : ok({ total_count: 0, statuses: [] });
            }),
        }),
      );
      assert.strictEqual(checksLine(result, sha, true), line);
    }
    const capped = yield* checksAt(orgId, repo, sha).pipe(
      Effect.provideService(AvalonGitHubApi, {
        connected: () => Effect.die("not needed to read checks"),
        call: ({ path }) =>
          Effect.succeed(
            path === checksPath
              ? ok({
                  check_runs: Array.from({ length: 21 }, (_, i) => run(`test-${i}`, "failure")),
                })
              : ok({ total_count: 0, statuses: [] }),
          ),
      }),
    );
    assert(capped._tag === "done");
    assert.lengthOf(capped.failed, 20);
    assert.include(checksLine(capped, sha, true), "21 failed");
  }),
);

it.effect(
  "combines commit status contexts with check runs and fails closed on incomplete reads",
  () =>
    Effect.gen(function* () {
      const contexts = {
        total_count: 3,
        statuses: [
          { context: "deploy", state: "success" },
          { context: "dispatch", state: "failure" },
          { context: "integration", state: "error" },
        ],
      };
      const empty = ok({ check_runs: [] });
      for (const { runs, statuses, line } of [
        {
          runs: empty,
          statuses: ok(contexts),
          line: "Checks at 1234567: 1 passed, 2 failed (dispatch, integration).",
        },
        {
          runs: ok({ check_runs: [run("lint", "success")] }),
          statuses: ok(contexts),
          line: "Checks at 1234567: 2 passed, 2 failed (dispatch, integration).",
        },
        {
          runs: ok({ check_runs: [run("lint", "success")] }),
          statuses: ok({ total_count: 1, statuses: [{ context: "dispatch", state: "pending" }] }),
          line: "Checks at 1234567: 1 of 2 finished; this review didn't wait for the rest.",
        },
        ...[
          { runs: empty, statuses: { ...ok(contexts), status: 502 } },
          { runs: empty, statuses: { ...ok(contexts), truncated: true as const } },
          { runs: empty, statuses: ok({ ...contexts, total_count: 101 }) },
          {
            runs: empty,
            statuses: ok({ total_count: 1, statuses: [{ context: "dispatch", state: "unknown" }] }),
          },
          { runs: { ...empty, truncated: true as const }, statuses: ok(contexts) },
        ].map((result) => ({
          ...result,
          line: "Checks at 1234567: Avalon Flow couldn't read them.",
        })),
      ]) {
        const requested: string[] = [];
        const checks = yield* checksAt(orgId, repo, sha).pipe(
          Effect.provideService(AvalonGitHubApi, {
            connected: () => Effect.die("not needed to read checks"),
            call: ({ path }) =>
              Effect.sync(() => {
                requested.push(path);
                return path === checksPath ? runs : statuses;
              }),
          }),
        );
        assert.strictEqual(checksLine(checks, sha, true), line);
        assert.sameMembers(requested, [checksPath, statusesPath]);
      }
    }),
);

it.effect.each([403, 404] as const)("a %s on Actions is unknown, not disabled", (status) =>
  Effect.gen(function* () {
    yield* seed;
    assert.strictEqual(yield* told(none), CHECKS_OFFER);
  }).pipe(Effect.provide(Layer.merge(database, fakeApi(status)))),
);

it.effect("eight days without checks is told once, never for a repo with no checks seen", () =>
  Effect.gen(function* () {
    yield* seed;
    assert.isUndefined(yield* told(running));
    yield* TestClock.adjust(7 * DAY_MS);
    assert.isUndefined(yield* told(none));
    yield* TestClock.adjust(DAY_MS);
    assert.strictEqual(yield* told(none), OFF);
    assert.isUndefined(yield* told(none, "Tidewater/Dispatch"));
    assert.strictEqual(yield* told(none, "tidewater/notes"), CHECKS_OFFER);
    assert.isUndefined(yield* told(none, "tidewater/notes"));
  }).pipe(Effect.provide(Layer.merge(database, fakeApi(true)))),
);

it.effect("Actions turned off is told once, and again only after checks ran in between", () =>
  Effect.gen(function* () {
    yield* seed;
    assert.strictEqual(yield* told(none), OFF);
    assert.isUndefined(yield* told(none));
    assert.isUndefined(yield* told(running));
    const both = yield* Effect.all([told(none), told(none, "Tidewater/Dispatch")], {
      concurrency: 2,
    });
    assert.lengthOf(
      both.filter((words) => words !== undefined),
      1,
    );
  }).pipe(Effect.provide(Layer.merge(database, fakeApi(false)))),
);
