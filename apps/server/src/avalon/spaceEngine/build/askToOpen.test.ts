import { assert, it } from "@effect/vitest";
import {
  AvalonChoiceCardState,
  type AvalonPersonId,
  AvalonWidgetId,
} from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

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
import { plansOf } from "../../widgets/cardPlans.ts";
import { askedOpened, askToOpen, runSpaceOpen } from "./askToOpen.ts";
import { makeSpaceBuild, SpaceBuildHost } from "./build.ts";
import { sqlDrafts } from "./drafts.ts";
import { peopleIn } from "./layer.ts";

const decodeCard = Schema.decodeUnknownSync(AvalonChoiceCardState);

const inCompany = <A, E, R>(
  run: (at: Effect.Success<ReturnType<typeof started>>) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const build = makeSpaceBuild({
      store: yield* spaceStore(),
      drafts: yield* sqlDrafts,
      engine: "test",
      people: (org) => peopleIn(org).pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      check: () => Stream.empty,
    });
    return yield* Effect.flatMap(started(), run).pipe(Effect.provideService(SpaceBuildHost, build));
  }).pipe(Effect.provide(layer));

const started = Effect.fn("test.askToOpen")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* spaceStore();
  const { chat, repo } = yield* seed();
  yield* publishStarters(orgId, rhea.personId);
  const cards = sql<{ widgetId: string; question: string; ending: string | null }>`SELECT
    widget_id AS "widgetId", question, ending FROM avalon_asks ORDER BY serial`;
  const cardOf = Effect.fnUntraced(function* (widgetId: string) {
    return Option.getOrThrow(
      yield* repo.getWidget({ orgId, widgetId: AvalonWidgetId.make(widgetId) }),
    );
  });
  let taps = 0;
  return {
    sql,
    store,
    cards,
    cardOf,
    ask: (personId: AvalonPersonId, space: string) => askToOpen({ orgId, personId, space }),
    holds: (space: string) =>
      Effect.map(store.held(orgId), (held) =>
        held.flatMap((one) => (one.space === space ? [`${one.person} ${one.role}`] : [])),
      ),
    tap: Effect.fnUntraced(function* (who: typeof rhea, widgetId: string, value: string) {
      const card = yield* cardOf(widgetId);
      return yield* chat.act([who], {
        widgetId: card.widgetId,
        revision: card.revision,
        actionId: "choose",
        value,
        clientActionId: `tap-${(taps += 1)}`,
      });
    }),
    /** Puts a next version of one Space live, with `was` written as `is`. */
    republish: Effect.fnUntraced(function* (space: string, was: string, is: string) {
      const { sources, definition } = yield* store.company(orgId);
      const out = yield* store.publish(orgId, {
        sources: sources.map((one) => {
          if (one.space !== space) return one;
          assert.include(one.body, was);
          return { ...one, version: one.version + 1, body: one.body.replace(was, is) };
        }),
        over: definition,
        checkId: `check-${space}-${definition}`,
        by: rhea.personId,
      });
      assert.isTrue(out.ok, JSON.stringify(out));
    }),
    planOf: Effect.fnUntraced(function* (widgetId: string, option = "option-1") {
      const plan = (yield* plansOf(orgId, AvalonWidgetId.make(widgetId))).get(option);
      return plan?.kind === "space_open" ? plan : assert.fail("no plan to open a Space");
    }),
  };
});

it.effect("one ask reaches every owner, tells nobody what exists, and a No lasts", () =>
  inCompany(({ ask, cards, holds, tap, store }) =>
    Effect.gen(function* () {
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
      yield* TestClock.adjust("1 second");
      yield* ask(arjun.personId, "spending");
      assert.lengthOf(yield* cards, 2, "a No isn't asked over again");
      assert.deepEqual(yield* holds("spending"), ["zoya team"]);

      // Let in from the Space's own page: the card that still asks for it closes.
      yield* ask(arjun.personId, "plans");
      yield* askedOpened(orgId, [{ space: "plans", person: arjun.personId, has: true }]);
      assert.strictEqual((yield* cards)[2]!.ending, "moot");

      yield* store.setRoles(orgId, {
        space: "spending",
        person: zoya.personId,
        roles: [],
        by: rhea.personId,
      });
      assert.deepEqual(yield* holds("spending"), []);
      yield* ask(zoya.personId, "spending");
      assert.lengthOf(yield* cards, 4, "a past yes isn't a lasting No when the role goes away");
    }),
  ),
);

// A detail the line counts under "amounts" already, and what a formula in another Space says.
it.effect.each([
  [
    "its own Space",
    "spending",
    "amount,\n            bought,",
    "amount, tax,\n            bought,",
  ],
  [
    "a Space its rule reads",
    "projects",
    "if(private = 'yes', 'yes', if(blank(client), 'no', client.private))",
    "if(private = 'yes', 'yes', 'no')",
  ],
] as const)(
  "words that stay the same approve nothing once the grant moved in %s",
  ([, space, was, is]) =>
    inCompany(({ ask, cards, holds, tap, republish, planOf }) =>
      Effect.gen(function* () {
        yield* ask(zoya.personId, "spending");
        const { widgetId } = (yield* cards)[0]!;
        const approved = yield* planOf(widgetId);
        yield* republish(space, was, is);

        // What an owner reads is word for word the same, and so is the role.
        yield* ask(arjun.personId, "spending");
        const now = yield* planOf((yield* cards)[1]!.widgetId);
        assert.strictEqual(now.says, approved.says);
        assert.deepEqual(
          now.gives.map((one) => one.role),
          approved.gives.map((one) => one.role),
        );
        assert.notStrictEqual(now.mark, approved.mark);

        // Refused where it runs as well as where it is checked.
        const run = yield* Effect.flip(runSpaceOpen({ orgId, personId: rhea.personId }, approved));
        assert.propertyVal(run, "reason", "invalid_state");
        const refused = yield* Effect.flip(tap(rhea, widgetId, "option-1"));
        assert.propertyVal(refused, "reason", "widget_changed");
        assert.deepEqual(yield* holds("spending"), []);
        assert.strictEqual((yield* cards)[0]!.ending, "moot");

        // They can ask again, and what is approved then is given.
        yield* ask(zoya.personId, "spending");
        yield* tap(rhea, (yield* cards)[2]!.widgetId, "option-1");
        assert.deepEqual(yield* holds("spending"), ["zoya team"]);
      }),
    ),
);

it.effect("a change that touches nothing approved leaves the card standing", () =>
  inCompany(({ ask, cards, holds, tap, republish }) =>
    Effect.gen(function* () {
      yield* ask(zoya.personId, "spending");
      yield* republish("plans", "name: Plans", "name: Our plans");
      yield* tap(rhea, (yield* cards)[0]!.widgetId, "option-1");
      assert.deepEqual(yield* holds("spending"), ["zoya team"]);
    }),
  ),
);

it.effect("where no role is clearly the least, the owner chooses one on the card", () =>
  inCompany(({ ask, cards, cardOf, holds, tap }) =>
    Effect.gen(function* () {
      yield* ask(zoya.personId, "invoices");
      const { widgetId } = (yield* cards)[0]!;
      const { options } = decodeCard((yield* cardOf(widgetId)).state);
      assert.deepEqual(
        options.map((one) => one.label),
        ["As Project lead", "As Bookkeeper", "No"],
      );
      yield* tap(rhea, widgetId, "option-2");
      assert.deepEqual(yield* holds("invoices"), ["zoya bookkeeper"]);
    }),
  ),
);
