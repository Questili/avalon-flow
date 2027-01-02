import { assert, it } from "@effect/vitest";
import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { briefs, list, saveBrief } from "../pulse/checkIns.ts";
import { seedCheckIns } from "../pulse/checkInSeeds.ts";
import * as Native from "../triggers/avalonSchedules.ts";
import { nativeScheduler } from "../triggers/avalonSchedules.testkit.ts";
import { fixture, orgId, seed } from "../triggers/routines.testkit.ts";

const layer = Native.layer.pipe(
  Layer.provideMerge(nativeScheduler(orgId, "lead-a", { launches: [], sends: [] }, new Map())),
  Layer.provideMerge(fixture()),
  Layer.provideMerge(
    Layer.mock(AvalonIdentity)({
      owner: { _tag: "person", orgId, personId: AvalonPersonId.make("owner-a") },
      isAgentThread: () => false,
      isLeadThread: () => false,
    }),
  ),
);

it.effect("company check-in settings and personal briefs are separate for both owners", () =>
  Effect.gen(function* () {
    yield* seed();
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_people SET access = 'owner' WHERE org_id = ${orgId} AND person_id = 'owner-a'`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('co-owner', ${orgId}, 'co-owner', 'Co-owner', '1970-01-01T00:00:00.000Z', 'co_owner'),
        ('member', ${orgId}, 'member', 'Member', '1970-01-01T00:00:00.000Z', 'member')`;
    yield* sql`UPDATE avalon_leads SET models_json = '{"instanceId":"claude","model":"fixture-model"}'
      WHERE org_id = ${orgId} AND agent_id = 'lead-a'`;
    assert.isTrue(yield* seedCheckIns(orgId, yield* Native.AvalonSchedules));
    const probe = <A, E extends { readonly message: string }, R>(action: Effect.Effect<A, E, R>) =>
      action.pipe(
        Effect.match({
          onFailure: (error) => error.message,
          onSuccess: () => "allowed",
        }),
      );
    const result = [];
    for (const id of ["owner-a", "co-owner", "member"]) {
      const people = [{ _tag: "person" as const, orgId, personId: AvalonPersonId.make(id) }];
      result.push({
        listCheckIns: yield* probe(list(people, orgId)),
        ownBriefs: (yield* briefs(people, orgId)).briefs.map(({ kind }) => kind),
        editBrief: yield* probe(
          saveBrief(people, {
            orgId,
            kind: "afternoon",
            at: "15:30",
            days: [1, 2, 3, 4, 5],
            on: true,
            changed: ["on"],
          }),
        ),
      });
    }
    assert.deepStrictEqual(result, [
      {
        listCheckIns: "allowed",
        ownBriefs: ["morning", "afternoon", "evening"],
        editBrief: "allowed",
      },
      { listCheckIns: "allowed", ownBriefs: [], editBrief: "That check-in isn't yours to change." },
      {
        listCheckIns: "Only an owner can do that in Work.",
        ownBriefs: [],
        editBrief: "That check-in isn't yours to change.",
      },
    ]);
  }).pipe(Effect.provide(layer)),
);
