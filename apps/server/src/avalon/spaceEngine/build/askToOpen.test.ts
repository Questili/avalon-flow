import { assert, it } from "@effect/vitest";
import type { AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import {
  arjun,
  layer,
  meera,
  orgId,
  rhea,
  seed,
  zoya,
} from "../../questions/AvalonAsks.testkit.ts";
import { spaceStore } from "../service/SpaceRecords.ts";
import { publishStarters } from "../tasks.testkit.ts";
import { askedOpened, askToOpen } from "./askToOpen.ts";
import { makeSpaceBuild, SpaceBuildHost } from "./build.ts";
import { sqlDrafts } from "./drafts.ts";
import { peopleIn } from "./layer.ts";

it.effect("one ask reaches every owner, tells nobody what exists, and a No lasts", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const store = yield* spaceStore();
    const build = makeSpaceBuild({
      store,
      drafts: yield* sqlDrafts,
      engine: "test",
      people: (org) => peopleIn(org).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      check: () => Stream.empty,
    });
    yield* Effect.gen(function* () {
      const { chat, repo } = yield* seed();
      yield* publishStarters(orgId, rhea.personId);
      const ask = (personId: AvalonPersonId, space: string) =>
        askToOpen({ orgId, personId, space });
      const cards = sql<{ widgetId: string; question: string; ending: string | null }>`SELECT
        widget_id AS "widgetId", question, ending FROM avalon_asks ORDER BY serial`;
      const holds = (space: string) =>
        Effect.map(store.held(orgId), (held) =>
          held.flatMap((one) => (one.space === space ? [`${one.person} ${one.role}`] : [])),
        );
      const tap = Effect.fnUntraced(function* (who: typeof rhea, widgetId: string, value: string) {
        const card = Option.getOrThrow(
          yield* repo.getWidget({ orgId, widgetId: widgetId as never }),
        );
        return yield* chat.act([who], {
          widgetId: card.widgetId,
          revision: card.revision,
          actionId: "choose",
          value,
          clientActionId: `${who.personId}:${widgetId}:${value}`,
        });
      });

      // A Space that never was answers as a closed one does, and nobody is asked about it.
      assert.strictEqual(
        yield* ask(zoya.personId, "payroll"),
        yield* ask(zoya.personId, "spending"),
      );
      yield* ask(zoya.personId, "spending");
      const [first, ...more] = yield* cards;
      assert.deepEqual(more, []);
      assert.strictEqual(first!.question, "Let Zoya open Spending?");

      // Only an owner lets them in; any of the owners may, and it gives the role kept for the team.
      assert.isTrue(
        (yield* Effect.exit(tap(zoya, first!.widgetId, "option-1")))._tag === "Failure",
      );
      assert.deepEqual(yield* holds("spending"), []);
      yield* tap(meera, first!.widgetId, "option-1");
      assert.deepEqual(yield* holds("spending"), ["zoya team"]);
      yield* ask(zoya.personId, "spending");
      assert.lengthOf(yield* cards, 1, "nothing is asked for what is open already");

      yield* ask(arjun.personId, "spending");
      yield* tap(rhea, (yield* cards)[1]!.widgetId, "option-2");
      yield* ask(arjun.personId, "spending");
      assert.lengthOf(yield* cards, 2, "a No isn't asked over again");
      assert.deepEqual(yield* holds("spending"), ["zoya team"]);

      // Let in from the Space's own page: the card that still asks for it closes.
      yield* ask(arjun.personId, "plans");
      yield* askedOpened(orgId, [{ space: "plans", person: arjun.personId, has: true }]);
      assert.strictEqual((yield* cards)[2]!.ending, "moot");
    }).pipe(Effect.provideService(SpaceBuildHost, build));
  }).pipe(Effect.provide(layer)),
);
