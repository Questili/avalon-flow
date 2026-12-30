import { assert, describe, it } from "@effect/vitest";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as EgressGuard from "../connections/EgressGuard.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import { checkRates, ratesProblem } from "../host/ratesCheck.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as ReferenceRates from "./referenceRates.ts";

// Invented rates and people only; no request leaves this test.
const NOW = Date.parse("2026-11-26T17:00:00.000Z");
const layer = makeMigratedSqliteLayer().pipe(withFixtureClock(NOW));
const CODES = [..."ABCDEFGHIJKLMNOPQRSTUV"].map((letter) => `X${letter}X`);
const dayXml = (day: string, pairs: Readonly<Record<string, string>>) =>
  `<Cube time="${day}">${Object.entries({
    ...Object.fromEntries(CODES.map((code) => [code, "2.5"])),
    ...pairs,
  })
    .map(([currency, rate]) => `<Cube currency="${currency}" rate="${rate}"/>`)
    .join("")}</Cube>`;
const file = (days: ReadonlyArray<string>) =>
  `<?xml version="1.0" encoding="UTF-8"?><gesmes:Envelope xmlns:gesmes="g"><gesmes:subject>Reference rates</gesmes:subject><Cube>${days.join("")}</Cube></gesmes:Envelope>`;
const RECENT = [
  dayXml("2026-11-26", { USD: "1.10" }),
  dayXml("2026-11-25", { USD: "1.09" }),
  dayXml("2026-09-01", { USD: "1.05" }),
];
const OLD = [
  // 28 March 2024 was the Thursday before Easter; the next rates came on the Tuesday.
  dayXml("2024-04-02", { USD: "1.0749" }),
  dayXml("2024-03-28", { USD: "1.0811" }),
  dayXml("2024-01-02", { USD: "1.0956" }),
  dayXml("2023-12-29", { USD: "1.1050", HRK: "7.5345" }),
];

/** The host's timer over a fake ECB. `logged` is what each fetch ends in, in order. */
const running = <A, E, R>(
  answer: (address: string) => Effect.Effect<Response>,
  body: (host: {
    readonly asked: ReadonlyArray<string>;
    readonly logged: Effect.Effect<string>;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const asked: Array<string> = [];
    const logs = yield* Queue.unbounded<string>();
    const client = HttpClient.make((request) =>
      Effect.map(
        Effect.suspend(() => {
          asked.push(request.url.split("/").at(-1)!);
          return answer(request.url);
        }),
        (response) => HttpClientResponse.fromWeb(request, response),
      ),
    );
    const rates = ReferenceRates.layer.pipe(
      Layer.provide(EgressGuard.guarded),
      Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
      Layer.provide(Layer.succeed(ReferenceRates.HostFetches, true)),
    );
    const logger = Logger.make(({ message }) => {
      const [line] = [message].flat();
      if (String(line).includes("reference rates")) Queue.offerUnsafe(logs, String(line));
    });
    return yield* body({ asked, logged: Queue.take(logs) }).pipe(
      Effect.provide(
        Layer.provideMerge(rates, Logger.layer([logger], { mergeWithExisting: false })),
      ),
    );
  });
const STORED = "Avalon stored reference rates";
const FAILED = "Avalon couldn't fetch the reference rates";
const isWhole = (address: string) => address.endsWith("eurofxref-hist.xml");

describe("reference rates", () => {
  it.effect("fetches an older day once, behind whoever needs it, and keeps it", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      yield* running(
        (address) =>
          isWhole(address)
            ? Effect.as(Deferred.await(gate), new Response(file([...RECENT, ...OLD])))
            : Effect.succeed(new Response(file(RECENT))),
        ({ asked, logged }) =>
          Effect.gen(function* () {
            assert.strictEqual(yield* logged, STORED);
            const usd = (day: string) => ReferenceRates.perEuroOn("USD", day);
            assert.strictEqual(yield* usd("2026-11-26"), 1.1);
            // A day not published yet has the newest rates.
            assert.strictEqual(yield* usd("2026-11-28"), 1.1);
            const sql = yield* SqlClient.SqlClient;
            // A save in a transaction goes on without the rate, though the ECB never answers.
            const inSave = yield* sql.withTransaction(
              Effect.all([usd("2024-03-31"), usd("2024-12-20")]),
            );
            assert.deepStrictEqual(inSave, [undefined, undefined]);
            yield* Deferred.succeed(gate, undefined);
            assert.strictEqual(yield* logged, STORED);
            // Easter Sunday has Thursday's, New Year's Day the last of the year before.
            assert.strictEqual(yield* usd("2024-03-31"), 1.0811);
            assert.strictEqual(yield* usd("2024-01-01"), 1.105);
            // One it stopped publishing has no rate afterwards, not its last one.
            assert.strictEqual(yield* ReferenceRates.perEuroOn("HRK", "2024-01-01"), 7.5345);
            assert.isUndefined(yield* ReferenceRates.perEuroOn("HRK", "2024-04-02"));
            assert.isUndefined(yield* ReferenceRates.perEuroOn("AED", "2024-04-02"));
            yield* ReferenceRates.readyFor("2024-02-10");
            assert.deepStrictEqual(asked, ["eurofxref-hist-90d.xml", "eurofxref-hist.xml"]);
          }),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("stores no day of a file that isn't one, and tells an owner once it lasts", () =>
    Effect.gen(function* () {
      const orgId = AvalonOrgId.make("org");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Co', '2026-11-01')`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
          access, sees_money)
        VALUES ('owner', ${orgId}, 'owner', 'Owner', '2026-11-01', 'owner', 1)`;
      const told = sql<{
        title: string;
        replaced: number;
      }>`SELECT title, replaced FROM avalon_bell`;
      let broken = true;
      yield* running(
        () =>
          Effect.succeed(
            new Response(broken ? file(RECENT).replace('rate="1.10"/>', "") : file(RECENT)),
          ),
        ({ logged }) =>
          Effect.gen(function* () {
            assert.strictEqual(yield* logged, FAILED);
            assert.deepStrictEqual(yield* sql`SELECT 1 FROM avalon_reference_rates`, []);
            yield* checkRates(orgId);
            assert.isUndefined(yield* ratesProblem());
            assert.deepStrictEqual(yield* told, []);
            yield* TestClock.adjust("73 hours");
            yield* Effect.replicateEffect(checkRates(orgId), 2);
            assert.deepStrictEqual(yield* told, [
              { title: "Can't get exchange rates", replaced: 0 },
            ]);
            assert.strictEqual((yield* ratesProblem())?.since, "2026-11-26T17:00:00.000Z");
            broken = false;
            yield* TestClock.adjust("1 hour");
            yield* Stream.fromEffectRepeat(logged).pipe(
              Stream.takeUntil((line) => line === STORED),
              Stream.runDrain,
            );
            yield* checkRates(orgId);
            assert.deepStrictEqual(yield* told, [
              { title: "Can't get exchange rates", replaced: 1 },
            ]);
            assert.isUndefined(yield* ratesProblem());
          }),
      );
    }).pipe(Effect.provide(layer)),
  );
});
