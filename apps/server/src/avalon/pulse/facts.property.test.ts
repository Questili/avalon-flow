import { assert, layer } from "@effect/vitest";
import {
  AvalonOrgId,
  AvalonPersonId,
  type AvalonPulseScreenRead,
  avalonPulseApply,
  avalonPulseDiff,
  avalonPulsePage,
} from "@t3tools/contracts";
import * as Arbitrary from "effect/Arbitrary";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import {
  addJob,
  editJob,
  finishJob,
  publishJobs,
  reopenJob,
} from "../spaceEngine/waits/jobs.testkit.ts";
import * as AvalonPulse from "./AvalonPulse.ts";

// Invented orgs, people and jobs only.
const AT = Date.UTC(2026, 10, 15, 6);
const DAY = 24 * 3_600_000;
const PEOPLE = ["owner", "ana", "ben"] as const;

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const flag = Arbitrary.schema(Schema.Boolean);
const holder = Arbitrary.schema(Schema.Literals(PEOPLE));
const maybe = <A>(arb: Arbitrary.Arbitrary<A>) =>
  Arbitrary.all([flag, arb]).pipe(Arbitrary.map(([some, value]) => (some ? value : null)));
/** Days from today to its due day, if it has one. */
const due = maybe(int(-20, 20));
const dayOf = (days: number) => DateTime.formatIsoDateUtc(DateTime.makeUnsafe(AT + days * DAY));

const job = Arbitrary.all({ done: flag, hidden: flag, holder, due });
type Job = typeof job extends Arbitrary.Arbitrary<infer A> ? A : never;
const world = Arbitrary.array(job, { minLength: 1, maxLength: 8 });

const testLayer = AvalonEventQueue.layer.pipe(
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
);

/** A fresh org per run. Ana opens her own jobs, Ben every job, neither a hidden one. */
const install = Effect.fn("test.install")(function* (jobs: ReadonlyArray<Job>) {
  const sql = yield* SqlClient.SqlClient;
  yield* TestClock.setTime(AT);
  const [count] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_orgs`;
  const orgId = AvalonOrgId.make(`org-${count?.n ?? 0}`);
  const id = (name: string) => AvalonPersonId.make(`${orgId}-${name}`);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Studio', '2026-10-01')`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'UTC', '08:30', '18:00', '02:00', 0, 1, '09:00', '{}')`;
  for (const person of PEOPLE)
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${id(person)}, ${orgId}, ${person}, ${person}, '2026-10-01',
        ${person === "owner" ? "owner" : "member"})`;
  yield* publishJobs(orgId, id("owner"), { [id("ana")]: "hand", [id("ben")]: "crew" });
  const ids: Array<string> = [];
  for (const [index, one] of jobs.entries()) {
    const jobId = yield* addJob(orgId, id("owner"), {
      what: `Invented ${index + 1}`,
      holder: id(one.holder),
      hidden: one.hidden ? "yes" : "no",
      ...(one.due === null ? {} : { due: dayOf(one.due) }),
    });
    if (one.done) yield* finishJob(orgId, id("owner"), jobId);
    ids.push(jobId);
  }
  return { orgId, id, ids };
});

const read = (orgId: AvalonOrgId, viewer: AvalonPulse.Viewer) =>
  AvalonPulse.read({ orgId, at: AT, viewer, includeHandled: true, limit: 200 });
const subjects = (
  facts: ReadonlyArray<{ readonly subject: { readonly key?: string | undefined } }>,
) => facts.map((fact) => fact.subject.key).toSorted();

/** A screen's page of `read`: every fact, or the first `limit` open ones with the outline. */
const screen = (orgId: AvalonOrgId, viewer: AvalonPulse.Viewer, limit: number | null) =>
  read(orgId, viewer).pipe(
    Effect.map((whole): AvalonPulseScreenRead =>
      limit === null ? whole : { ...whole, ...avalonPulsePage(whole.facts, limit) },
    ),
  );

/** Changes to a world's jobs between two reads: finished or reopened, moved due, given on. */
const move = Arbitrary.all({ job: int(0, 7), done: flag, due, holder });

layer(testLayer)("pulse facts", (it) => {
  it.effect.prop(
    "each open job due today or late is one fact, and a teammate reads those she may open",
    [world],
    ([jobs]) =>
      Effect.gen(function* () {
        const { orgId, id, ids } = yield* install(jobs);
        const told = (keep: (one: Job) => boolean) =>
          jobs
            .flatMap((one, index) =>
              !one.done && one.due !== null && one.due <= 0 && keep(one) ? [ids[index]!] : [],
            )
            .toSorted();
        const as = (person: "ana" | "ben") =>
          read(orgId, { _tag: "people", people: [id(person)] }).pipe(
            Effect.map(({ facts }) => subjects(facts)),
          );
        assert.deepStrictEqual(
          subjects((yield* read(orgId, { _tag: "owner" })).facts),
          told(() => true),
        );
        assert.deepStrictEqual(
          yield* as("ana"),
          told((one) => !one.hidden && one.holder === "ana"),
        );
        assert.deepStrictEqual(
          yield* as("ben"),
          told((one) => !one.hidden),
        );
      }),
  );

  it.effect.prop(
    "a page folded from the stream's change equals a fresh read, for every viewer and page size",
    [world, Arbitrary.array(move, { minLength: 1, maxLength: 4 }), maybe(int(1, 8))],
    ([jobs, moves, limit]) =>
      Effect.gen(function* () {
        const { orgId, id, ids } = yield* install(jobs);
        const viewers: ReadonlyArray<AvalonPulse.Viewer> = [
          { _tag: "owner" },
          { _tag: "people", people: [id("ana")] },
          { _tag: "people", people: [id("ben")] },
        ];
        const before = yield* Effect.forEach(viewers, (viewer) => screen(orgId, viewer, limit));
        const done = jobs.map((one) => one.done);
        for (const one of moves) {
          const at = one.job % jobs.length;
          yield* editJob(orgId, id("owner"), ids[at]!, {
            due: one.due === null ? null : dayOf(one.due),
            holder: id(one.holder),
          });
          if (one.done !== done[at])
            yield* (one.done ? finishJob : reopenJob)(orgId, id("owner"), ids[at]!);
          done[at] = one.done;
        }
        for (const [index, viewer] of viewers.entries()) {
          const held = before[index]!;
          const after = yield* screen(orgId, viewer, limit);
          const change = avalonPulseDiff(held, after);
          const folded = change === null ? held : avalonPulseApply(held, change);
          assert.deepStrictEqual(
            { ...folded, asOf: after.asOf },
            after,
            `viewer ${index}, limit ${limit}`,
          );
          // Nothing sent means nothing a screen shows moved.
          if (change === null) assert.deepStrictEqual({ ...held, asOf: after.asOf }, after);
        }
      }),
  );
});
