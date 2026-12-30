import { assert, it } from "@effect/vitest";
import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { fixture, orgId, seed } from "../../triggers/routines.testkit.ts";
import * as AvalonPulse from "../AvalonPulse.ts";
import { screenFacts } from "../people.ts";
import { markTold, untold } from "../told.ts";
import { cappedRows, SENSE_CAP } from "./capped.ts";
import type { SensedFact } from "./shared.ts";

const at = Date.UTC(2026, 10, 19, 10);
const owner = AvalonPersonId.make("owner-a");

it.effect("cappedRows caps rows and emits a sense_overflow fact that re-tells every 10 more", () =>
  Effect.gen(function* () {
    yield* seed();
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'UTC', '08:30', '18:30',
      '03:00', 0, 1, '09:00', '[]')`;
    const ctx = yield* AvalonPulse.context(orgId, at);

    const runCap = (count: number) =>
      Effect.gen(function* () {
        const facts: Array<SensedFact> = [];
        const rows = yield* cappedRows<{ i: number }>(
          ctx,
          facts,
          { sense: "mail_gap", plural: "mail gaps" },
          sql`WITH RECURSIVE series(i) AS (
            VALUES (1) UNION ALL SELECT i + 1 FROM series WHERE i < ${count}
          ) SELECT i FROM series ORDER BY i`,
        );
        return { rows, facts };
      });

    const under = yield* runCap(SENSE_CAP);
    assert.lengthOf(under.rows, SENSE_CAP);
    assert.isEmpty(under.facts);

    const over = yield* runCap(SENSE_CAP + 30);
    assert.lengthOf(over.rows, SENSE_CAP);
    assert.lengthOf(over.facts, 1);
    const overflowFact = { ...over.facts[0]!, handled: null };
    assert.equal(overflowFact.subject.title, "30 more mail gaps not listed");
    assert.equal(overflowFact.consequence, "Open the full list to see them.");
    assert.isEmpty(screenFacts([overflowFact], undefined));
    assert.lengthOf(screenFacts([overflowFact], ["sense_overflow"]), 1);

    const stamp = { orgId, personId: owner, at, zone: "UTC" };
    yield* markTold({ ...stamp, eventId: "invented-notice", facts: [overflowFact] });

    const smallGrowth = { ...(yield* runCap(SENSE_CAP + 39)).facts[0]!, handled: null };
    assert.isEmpty(yield* untold({ ...stamp, anyState: true, facts: [smallGrowth] }));

    const bigGrowth = { ...(yield* runCap(SENSE_CAP + 40)).facts[0]!, handled: null };
    const [changed] = yield* untold({ ...stamp, anyState: true, facts: [bigGrowth] });
    assert.equal(changed?.subject.title, "40 more mail gaps not listed");
  }).pipe(Effect.provide(fixture())),
);
