import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { AvalonEngineActInput, type AvalonEngineCommand } from "@t3tools/contracts/avalonEngine";
import {
  AvalonEngineViewQueryResult,
  AvalonEngineViewsState,
} from "@t3tools/contracts/avalonEngineViews";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../../config.ts";
import * as AvalonPersistence from "../../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../persistence/migratedSqlite.testkit.ts";
import * as SpaceEngine from "../service/SpaceEngine.ts";
import * as SpaceRecords from "../service/SpaceRecords.ts";
import { starterSources } from "../starters/starters.ts";
import * as SpaceViews from "./SpaceViews.ts";
import { buildViewListSql } from "./sqlView.ts";
import { namesOf, readCatalog } from "../store/catalog.ts";

const orgId = AvalonOrgId.make("org");
const TODAY = "2026-12-22";
const sources = starterSources();
const readAct = Schema.decodeEffect(AvalonEngineActInput);
const checkQueryResult = Schema.encodeEffect(AvalonEngineViewQueryResult);
const checkViewsState = Schema.encodeEffect(AvalonEngineViewsState);

const database = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-views-" })),
  Layer.provideMerge(NodeServices.layer),
);

const testLayer = Layer.mergeAll(SpaceEngine.layer, SpaceViews.layer).pipe(
  Layer.provideMerge(SpaceRecords.layer),
  Layer.provideMerge(database),
);

const as = (name: string) => [
  { _tag: "person" as const, orgId, personId: AvalonPersonId.make(name) },
];

let asked = 0;
const act = Effect.fnUntraced(function* (
  name: string,
  commands: ReadonlyArray<AvalonEngineCommand>,
) {
  const engine = yield* SpaceEngine.SpaceEngine;
  const input = yield* readAct({
    orgId,
    requestId: `views-req-${(asked += 1)}`,
    commands,
  });
  const result = yield* engine.act(as(name), input);
  if (result._tag !== "done") throw new Error(JSON.stringify(result));
  return result;
});

const idOf = (
  result: {
    readonly wrote: ReadonlyArray<{ readonly id: string; readonly as?: string | undefined }>;
  },
  name: string,
) => result.wrote.find((one) => one.as === name)!.id;

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = `${TODAY}T00:00:00.000Z`;
  yield* TestClock.setTime(1_797_919_200_000);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('dev', ${orgId}, 'dev', 'Dev', ${at}, NULL),
      ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, NULL)`;
  const store = yield* SpaceRecords.SpaceRecords;
  const { definition } = yield* store.company(orgId);
  assert.isTrue(
    (yield* store.publish(orgId, { sources, over: definition, checkId: "check", by: "rhea" })).ok,
  );
  for (const person of ["dev", "zoya"]) {
    yield* store.setRoles(orgId, {
      space: "tasks",
      person,
      roles: ["team"],
      by: "rhea",
    });
    yield* store.setRoles(orgId, { space: "projects", person, roles: ["team"], by: "rhea" });
    yield* store.setRoles(orgId, {
      space: "deals",
      person,
      roles: ["sales"],
      by: "rhea",
    });
  }
  const made = yield* act("rhea", [
    { do: "add", kind: "clients", as: "c_open", with: { name: "Orbit Dental" } },
    {
      do: "add",
      kind: "clients",
      as: "c_priv",
      with: { name: "HIDDEN Secret Co", private: "yes" },
    },
    {
      do: "add",
      kind: "projects",
      as: "p_app",
      with: { name: "Booking app", client: "$c_open", lead: "dev", value: 900_000 },
    },
    {
      do: "add",
      kind: "projects",
      as: "p_web",
      with: { name: "Marketing site", client: "$c_open", lead: "zoya", value: 250_000 },
    },
    {
      do: "add",
      kind: "tasks",
      as: "t1",
      with: {
        what: "Build the API",
        owner: "dev",
        project: "$p_app",
        due: "2026-12-20",
        urgent: "yes",
      },
    },
    {
      do: "add",
      kind: "tasks",
      as: "t2",
      with: {
        what: "Design icons",
        owner: "zoya",
        project: "$p_web",
        due: "2026-12-25",
        urgent: "no",
      },
    },
    {
      do: "add",
      kind: "tasks",
      as: "t3",
      with: { what: "Tidy backlog", owner: "dev", project: "$p_app", urgent: "no" },
    },
    {
      do: "add",
      kind: "tasks",
      as: "t4",
      with: {
        what: "HIDDEN bonus note",
        owner: "rhea",
        project: "$p_app",
        private: "yes",
        due: "2026-12-21",
      },
    },
    {
      do: "add",
      kind: "deals",
      as: "d_big",
      with: {
        name: "Enterprise rollout",
        client: "$c_open",
        value: 500_000,
        expected: "2026-12-30",
        keeper: "dev",
      },
    },
    {
      do: "add",
      kind: "deals",
      as: "d_small",
      with: {
        name: "Logo refresh",
        client: "$c_open",
        value: 80_000,
        expected: "2026-12-24",
        keeper: "zoya",
      },
    },
    {
      do: "add",
      kind: "deals",
      as: "d_blank",
      with: { name: "Discovery chat", client: "$c_open", keeper: "dev" },
    },
    {
      do: "add",
      kind: "deals",
      as: "d_priv",
      with: { name: "HIDDEN merger", client: "$c_priv", value: 9_999_999, keeper: "rhea" },
    },
  ]);
  return {
    c_open: idOf(made, "c_open"),
    c_priv: idOf(made, "c_priv"),
    p_app: idOf(made, "p_app"),
    p_web: idOf(made, "p_web"),
    t1: idOf(made, "t1"),
    t2: idOf(made, "t2"),
    t3: idOf(made, "t3"),
    t4: idOf(made, "t4"),
    d_big: idOf(made, "d_big"),
    d_small: idOf(made, "d_small"),
    d_blank: idOf(made, "d_blank"),
    d_priv: idOf(made, "d_priv"),
  };
});

describe("SpaceViews", () => {
  it.effect("reads what was done lately newest first, as the page does", () =>
    Effect.gen(function* () {
      const ids = yield* seed;
      for (const id of [ids.t3, ids.t1, ids.t2])
        yield* act("rhea", [{ do: "move", id, by: "finish" }]);
      const engine = yield* SpaceEngine.SpaceEngine;
      const views = yield* SpaceViews.SpaceViews;
      const list = { orgId, space: "tasks", screen: "home", block: "home.done" };
      const expected = [ids.t2, ids.t1, ids.t3];
      const onPage = yield* engine.list(as("rhea"), list);
      assert.deepEqual(
        onPage.rows.map((row) => row.id),
        expected,
      );
      const rhea = yield* engine.asker(as("rhea"), orgId);
      const first = yield* views.query(rhea, { ...list, size: 2 });
      const rest = yield* views.query(rhea, { ...list, size: 2, cursor: first.block.next! });
      assert.deepEqual(
        [...first.block.rows, ...rest.block.rows].map((row) => row.id),
        expected,
      );
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "filters by choices, people, links, days, amounts, text and blank, with full-match counts and paging",
    () =>
      Effect.gen(function* () {
        const ids = yield* seed;
        const engine = yield* SpaceEngine.SpaceEngine;
        const views = yield* SpaceViews.SpaceViews;
        const rhea = yield* engine.asker(as("rhea"), orgId);
        const dev = yield* engine.asker(as("dev"), orgId);

        // All view modes available on tasks team list (rows, board, table, calendar)
        const allTasks = yield* views.query(rhea, {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.team",
        });
        yield* checkQueryResult(allTasks);
        assert.strictEqual(allTasks.block.count, 4);
        assert.strictEqual(allTasks.many, "tasks");
        assert.sameMembers([...allTasks.views], ["rows", "board", "table", "calendar"]);
        assert.strictEqual(allTasks.boardBy, "stage");
        assert.strictEqual(allTasks.calendarOn, "due");

        // Filter by person + link + date range + blank
        const byDev = yield* views.query(rhea, {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.team",
          filters: [
            { name: "owner", is: ["dev"] },
            { name: "project", is: [ids.p_app] },
          ],
        });
        assert.strictEqual(byDev.block.count, 2);

        const blankDue = yield* views.query(rhea, {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.team",
          filters: [{ name: "due", blank: true }],
        });
        assert.deepEqual(
          blankDue.block.rows.map((r) => r.id),
          [ids.t3],
        );

        const dueBeforeToday = yield* views.query(rhea, {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.team",
          filters: [{ name: "due", before: TODAY }],
        });
        assert.strictEqual(dueBeforeToday.block.count, 2);

        // Filter by text contains
        const textHit = yield* views.query(rhea, {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.team",
          filters: [{ name: "what", contains: "icons" }],
        });
        assert.deepEqual(
          textHit.block.rows.map((r) => r.id),
          [ids.t2],
        );

        // Group by due date (date grouping!)
        const groupedByDue = yield* views.query(rhea, {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.team",
          group: "due",
        });
        assert.deepEqual(
          groupedByDue.block.groups?.map((g) => [g.value, g.count]),
          [
            ["2026-12-20", 1],
            ["2026-12-21", 1],
            ["2026-12-25", 1],
            ["", 1],
          ],
        );

        // Paging: page size 2 returns 2 rows, next cursor, and count = 4 (ALL matches, not page size)
        const p1 = yield* views.query(rhea, {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.team",
          sort: { name: "what", down: false },
          size: 2,
        });
        assert.strictEqual(p1.block.count, 4);
        assert.lengthOf(p1.block.rows, 2);
        assert.isDefined(p1.block.next);
        const p2 = yield* views.query(rhea, {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.team",
          sort: { name: "what", down: false },
          cursor: p1.block.next,
          size: 2,
        });
        assert.strictEqual(p2.block.count, 4);
        assert.lengthOf(p2.block.rows, 2);
        assert.isUndefined(p2.block.next);
        assert.strictEqual(new Set([...p1.block.rows, ...p2.block.rows].map((r) => r.id)).size, 4);

        // A blank comes last whichever way it goes, and page by page nothing is lost.
        const byDue = Effect.fnUntraced(function* (down: boolean) {
          const seen: Array<string> = [];
          let cursor: string | undefined;
          for (let page = 0; page < 6; page += 1) {
            const { block } = yield* views.query(rhea, {
              orgId,
              space: "tasks",
              screen: "home",
              block: "home.team",
              sort: { name: "due", down },
              size: 1,
              ...(cursor === undefined ? {} : { cursor }),
            });
            seen.push(...block.rows.map((row) => row.id));
            cursor = block.next;
            if (cursor === undefined) break;
          }
          return seen;
        });
        assert.deepEqual(yield* byDue(false), [ids.t1, ids.t4, ids.t2, ids.t3]);
        assert.deepEqual(yield* byDue(true), [ids.t2, ids.t4, ids.t1, ids.t3]);

        // Filter by amount min/max & blank on deals
        const bigDeals = yield* views.query(rhea, {
          orgId,
          space: "deals",
          screen: "home",
          block: "home.pipeline",
          filters: [{ name: "value", min: 200_000, max: 1_000_000 }],
        });
        assert.deepEqual(
          bigDeals.block.rows.map((r) => r.id),
          [ids.d_big],
        );
        const blankValueDeals = yield* views.query(rhea, {
          orgId,
          space: "deals",
          screen: "home",
          block: "home.pipeline",
          filters: [{ name: "value", blank: true }],
        });
        assert.deepEqual(
          blankValueDeals.block.rows.map((r) => r.id),
          [ids.d_blank],
        );

        // Teammate (dev) sees NO hidden tasks or hidden deals; cannot filter by hidden field/link
        const devTasks = yield* views.query(dev, {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.team",
        });
        assert.strictEqual(devTasks.block.count, 2);
        assert.notInclude(JSON.stringify(devTasks), "HIDDEN");

        // Dev only has deal_keeper on his own deals (so value is hidden on Zoya's deal!)
        // Filtering by value >= 0 must NEVER match Zoya's deal (whose value Dev can't read)
        const devValued = yield* views.query(dev, {
          orgId,
          space: "deals",
          screen: "home",
          block: "home.pipeline",
          filters: [{ name: "value", min: 0 }],
        });
        assert.deepEqual(
          devValued.block.rows.map((r) => r.id),
          [ids.d_big],
        );
        const devBlankValue = yield* views.query(dev, {
          orgId,
          space: "deals",
          screen: "home",
          block: "home.pipeline",
          filters: [{ name: "value", blank: true }],
        });
        // Zoya's deal has value hidden for Dev, so it must NOT match blank:true either!
        assert.deepEqual(
          devBlankValue.block.rows.map((r) => r.id),
          [ids.d_blank],
        );

        // Dev cannot filter projects by hidden field `value` or private client link
        for (const probe of [
          { filters: [{ name: "value", min: 1 }] },
          { filters: [{ name: "client", is: [ids.c_priv] }] },
          { sort: { name: "value", down: true } },
          { sort: { name: "client", down: false } },
        ]) {
          const err = yield* Effect.flip(
            views.query(dev, {
              orgId,
              space: "projects",
              screen: "home",
              block: "home.all",
              ...probe,
            }),
          );
          assert.strictEqual(err.message, "You can't open this.");
        }
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "saves personal and shared views with owner gating, sight filtering and kept choices",
    () =>
      Effect.gen(function* () {
        const ids = yield* seed;
        const engine = yield* SpaceEngine.SpaceEngine;
        const views = yield* SpaceViews.SpaceViews;
        const rhea = yield* engine.asker(as("rhea"), orgId);
        const dev = yield* engine.asker(as("dev"), orgId);
        const zoya = yield* engine.asker(as("zoya"), orgId);
        const place = { orgId, space: "projects", screen: "home", block: "home.all" };

        // Non-owner cannot save a shared view
        const refused = yield* Effect.flip(
          views.save(dev, {
            ...place,
            name: "Everyone's projects",
            shared: true,
            spec: { view: "table" },
          }),
        );
        assert.strictEqual(refused.reason, "not_allowed");

        // Dev saves a personal view; only Dev sees it (not Zoya, not even owner Rhea)
        const devOwn = yield* views.save(dev, {
          ...place,
          name: "My table",
          shared: false,
          spec: { view: "table", sort: { name: "name", down: false } },
        });
        assert.isFalse(devOwn.shared);
        assert.isTrue(devOwn.canEdit);

        // Owner saves two shared views: one safe for everyone, one filtering on hidden `value`
        const safeShared = yield* views.save(rhea, {
          ...place,
          name: "Active projects",
          shared: true,
          spec: { view: "table", group: "stage" },
        });
        const secretShared = yield* views.save(rhea, {
          ...place,
          name: "High value",
          shared: true,
          spec: { filters: [{ name: "value", min: 500_000 }] },
        });
        const privLinkShared = yield* views.save(rhea, {
          ...place,
          name: "Secret client",
          shared: true,
          spec: { filters: [{ name: "client", is: [ids.c_priv] }] },
        });

        const rheaState = yield* views.list(rhea, place);
        yield* checkViewsState(rheaState);
        assert.isTrue(rheaState.canShare);
        assert.sameMembers(
          rheaState.saved.map((v) => v.id),
          [safeShared.id, secretShared.id, privLinkShared.id],
        );

        // Dev sees his own view + safeShared, NEVER secretShared or privLinkShared!
        const devState = yield* views.list(dev, place);
        assert.isFalse(devState.canShare);
        assert.sameMembers(
          devState.saved.map((v) => v.id),
          [devOwn.id, safeShared.id],
        );
        assert.isFalse(devState.saved.find((v) => v.id === safeShared.id)!.canEdit);
        assert.notInclude(JSON.stringify(devState), "High value");
        assert.notInclude(JSON.stringify(devState), ids.c_priv);

        // Zoya sees only safeShared (not Dev's personal view!)
        const zoyaState = yield* views.list(zoya, place);
        assert.deepEqual(
          zoyaState.saved.map((v) => v.id),
          [safeShared.id],
        );

        // Dev cannot edit or delete Rhea's shared view
        assert.strictEqual(
          (yield* Effect.flip(views.remove(dev, { ...place, id: safeShared.id }))).reason,
          "not_allowed",
        );

        // Another owner keeps a shared view to herself: it is hers now, not gone for her.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_people SET access = 'co_owner' WHERE person_id = 'zoya'`;
        const coOwner = yield* engine.asker(as("zoya"), orgId);
        const edited = yield* views.save(coOwner, {
          ...place,
          id: secretShared.id,
          name: "High value",
          shared: true,
          spec: secretShared.spec,
        });
        assert.strictEqual(edited.ownerId, "rhea");
        const taken = yield* views.save(coOwner, {
          ...place,
          id: secretShared.id,
          name: "Mine now",
          shared: false,
          spec: secretShared.spec,
        });
        assert.strictEqual(taken.ownerId, "zoya");
        assert.include(
          (yield* views.list(coOwner, place)).saved.map((v) => v.name),
          "Mine now",
        );
        assert.notInclude(
          (yield* views.list(rhea, place)).saved.map((v) => v.name),
          "Mine now",
        );

        // Kept choice persists per person and is sanitized
        yield* views.keep(dev, {
          ...place,
          choice: {
            viewId: devOwn.id,
            view: "table",
            group: "stage",
            sort: { name: "name", down: true },
          },
        });
        const afterKeep = yield* views.list(dev, place);
        assert.deepEqual(afterKeep.kept, {
          viewId: devOwn.id,
          view: "table",
          group: "stage",
          sort: { name: "name", down: true },
        });
        // Deleting Dev's own view clears viewId from kept on read
        yield* views.remove(dev, { ...place, id: devOwn.id });
        const afterDelete = yield* views.list(dev, place);
        assert.isUndefined(afterDelete.kept?.viewId);
        assert.strictEqual(afterDelete.kept?.view, "table");
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "handles multi-currency amounts, private link groups, ungrouping, person-name sort, and read-only board gating",
    () =>
      Effect.gen(function* () {
        const ids = yield* seed;
        const engine = yield* SpaceEngine.SpaceEngine;
        const views = yield* SpaceViews.SpaceViews;
        const store = yield* SpaceRecords.SpaceRecords;
        const rhea = yield* engine.asker(as("rhea"), orgId);
        const dev = yield* engine.asker(as("dev"), orgId);

        // Explicit ungrouping (group: null) on deals pipeline (whose default is board by stage)
        const ungrouped = yield* views.query(rhea, {
          orgId,
          space: "deals",
          screen: "home",
          block: "home.pipeline",
          group: null,
        });
        assert.isUndefined(ungrouped.block.groups);
        assert.strictEqual(ungrouped.block.count, 4);

        // Sort tasks by person display name (Dev, Rhea, Zoya) ascending
        const byOwnerAsc = yield* views.query(rhea, {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.team",
          sort: { name: "owner", down: false },
        });
        const ownersAsc = byOwnerAsc.block.rows.map((r) => {
          const cell = r.cells.owner;
          return cell !== null && typeof cell === "object" && cell._tag === "people"
            ? cell.who[0]?.name
            : "";
        });
        assert.deepEqual(ownersAsc, ["Dev", "Dev", "Rhea", "Zoya"]);

        // Non-blank filter on due returns only dated tasks
        const datedTasks = yield* views.query(rhea, {
          orgId,
          space: "tasks",
          screen: "home",
          block: "home.team",
          filters: [{ name: "due", blank: false }],
        });
        assert.strictEqual(datedTasks.block.count, 3);
        assert.notInclude(
          datedTasks.block.rows.map((r) => r.id),
          ids.t3,
        );

        // Grouping projects by client for Dev (no clients role) merges hidden clients into "Private"
        const devGrouped = yield* views.query(dev, {
          orgId,
          space: "projects",
          screen: "home",
          block: "home.all",
          group: "client",
        });
        assert.deepEqual(devGrouped.block.groups, [
          { value: "private", label: "Private", count: 1 },
        ]);
        assert.notInclude(JSON.stringify(devGrouped), ids.c_open);
        assert.notInclude(JSON.stringify(devGrouped), ids.c_priv);

        // Multi-currency bag amount filter on clients.owed (INR & USD invoices)
        const invs = yield* act("rhea", [
          {
            do: "add",
            kind: "invoices",
            as: "inv_usd",
            with: {
              what: "USD audit",
              client: ids.c_open,
              currency: "USD",
              typed_total: { minor: 250_000, currency: "USD" },
            },
          },
          {
            do: "add",
            kind: "invoices",
            as: "inv_inr",
            with: {
              what: "INR retainer",
              client: ids.c_priv,
              currency: "INR",
              typed_total: { minor: 50_000, currency: "INR" },
            },
          },
        ]);
        yield* act("rhea", [
          { do: "move", id: idOf(invs, "inv_usd"), by: "issue", with: { issued: TODAY } },
          { do: "move", id: idOf(invs, "inv_inr"), by: "issue", with: { issued: TODAY } },
        ]);
        const usdOwed = yield* views.query(rhea, {
          orgId,
          space: "clients",
          screen: "home",
          block: "home.all",
          filters: [{ name: "owed", min: 100_000, currency: "USD" }],
        });
        assert.deepEqual(
          usdOwed.block.rows.map((r) => r.id),
          [ids.c_open],
        );
        // Rupees and dollars are never added up to put clients in order.
        yield* Effect.flip(
          views.query(rhea, {
            orgId,
            space: "clients",
            screen: "home",
            block: "home.all",
            sort: { name: "owed", down: true },
          }),
        );

        // A list ordered by a link never shows which records share a link that is hidden.
        const { definition } = yield* store.company(orgId);
        const checks = {
          space: "vault",
          version: 1,
          body: `
space: vault
name: Vault
kinds:
  boxes:
    title: label
    fields:
      label: { type: text, need: true }
  checks:
    title: note
    fields:
      note: { type: text, need: true }
      box: { type: link, to: boxes, need: true }
      weight: { type: number, need: true }
roles:
  staff:
    checks: { see: all, show: [note, box, weight] }
screens:
  home:
    all: { list: checks, show: [note, box, weight], sort: box, total: weight }
examples: []
`,
        };
        const published = yield* store.publish(orgId, {
          sources: [...sources, checks],
          over: definition,
          checkId: "vault",
          by: "rhea",
        });
        assert.isTrue(published.ok, JSON.stringify(published));
        yield* store.setRoles(orgId, {
          space: "vault",
          person: "dev",
          roles: ["staff"],
          by: "rhea",
        });
        yield* act("rhea", [
          { do: "add", kind: "boxes", as: "one", with: { label: "HIDDEN one" } },
          { do: "add", kind: "boxes", as: "two", with: { label: "HIDDEN two" } },
          { do: "add", kind: "checks", with: { note: "First", box: "$two", weight: 1 } },
          { do: "add", kind: "checks", with: { note: "Second", box: "$one", weight: 2 } },
          { do: "add", kind: "checks", with: { note: "Third", box: "$two", weight: 4 } },
        ]);
        const inOrder = Effect.fnUntraced(function* (name: string) {
          const asker = yield* engine.asker(as(name), orgId);
          const read = yield* views.query(asker, {
            orgId,
            space: "vault",
            screen: "home",
            block: "home.all",
          });
          return read.block.rows.map((row) => row.title);
        });
        assert.deepEqual(yield* inOrder("rhea"), ["Second", "First", "Third"]);
        assert.deepEqual(yield* inOrder("dev"), ["First", "Second", "Third"]);
        // Both hidden boxes are one group, and it keeps the sum of both.
        const byBox = yield* views.query(yield* engine.asker(as("dev"), orgId), {
          orgId,
          space: "vault",
          screen: "home",
          block: "home.all",
          group: "box",
        });
        assert.deepEqual(byBox.block.groups, [
          { value: "private", label: "Private", count: 3, total: 7 },
        ]);

        // Whoever may not move a project, only read it, gets no board of them.
        const zoyaReadOnly = yield* engine.asker(as("zoya"), orgId);
        const zoyaState = yield* views.list(zoyaReadOnly, {
          orgId,
          space: "projects",
          screen: "home",
          block: "home.all",
        });
        assert.notInclude([...zoyaState.views], "board");
        assert.isUndefined(zoyaState.boardBy);
        assert.include([...zoyaState.views], "rows");
        assert.include([...zoyaState.views], "table");
        assert.include([...zoyaState.views], "calendar");
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "uses index-friendly date bounds, non-materialized matches, join-based person sort, uncorrelated non-owner FTS5, and cached catalog",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const store = yield* SpaceRecords.SpaceRecords;
        const engine = yield* SpaceEngine.SpaceEngine;
        const views = yield* SpaceViews.SpaceViews;
        const company = yield* store.company(orgId);
        const names = namesOf(yield* readCatalog(orgId));

        // 1. Date filters use direct range bounds (not `substr(..., 1, 10) >=`), and no MATERIALIZED matches CTE.
        const ownerWho = yield* store.who(orgId, { id: "rhea", owner: true });
        const datePlan = buildViewListSql(
          company.c,
          names,
          ownerWho,
          `${TODAY}T10:00`,
          ["USD"],
          {
            org: orgId,
            kind: "tasks",
            filters: [{ name: "due", from: "2026-12-20", before: "2026-12-30" }],
            sort: { name: "owner", down: false },
            homeCurrency: "USD",
          },
          undefined,
          20,
        );
        assert.isDefined(datePlan);
        const dateSql = datePlan!.asked.text;
        assert.notInclude(dateSql, "matches AS MATERIALIZED");
        assert.notMatch(dateSql, /substr\([^)]+,\s*1,\s*10\)\s*(?:>=|<)/);
        assert.match(dateSql, />= \?\d+/);
        assert.match(dateSql, /< \?\d+/);
        // Person sort uses LEFT JOINs rather than per-row correlated UNION ALL subqueries.
        assert.include(dateSql, "LEFT JOIN avalon_people");
        assert.include(dateSql, "LEFT JOIN avalon_agents");
        assert.notMatch(
          dateSql,
          /SELECT display_name FROM avalon_people[\s\S]*UNION ALL[\s\S]*SELECT display_name FROM avalon_agents/,
        );

        // 2. Non-owner search over gated fields keeps FTS5 uncorrelated (never `EXISTS (... MATCH ...)`).
        const memberWho = yield* store.who(orgId, { id: "dev", owner: false });
        const searchPlan = buildViewListSql(
          company.c,
          names,
          memberWho,
          `${TODAY}T10:00`,
          ["USD"],
          {
            org: orgId,
            kind: "clients",
            search: "Orbit",
            homeCurrency: "USD",
          },
          undefined,
          20,
        );
        assert.isDefined(searchPlan);
        assert.notMatch(searchPlan!.asked.text, /EXISTS\s*\([^)]*avalon_engine_words\s+MATCH/);

        // 3. Repeated SpaceViews.query calls at the same definition reuse cached Catalog (no repeated avalon_engine_fields query).
        let fieldCatalogQueries = 0;
        const countCatalog: Statement.Transformer = (statement) =>
          Effect.sync(() => {
            const [text] = statement.compile();
            if (text.includes("FROM avalon_engine_fields")) fieldCatalogQueries += 1;
            return statement;
          });
        const rhea = yield* engine.asker(as("rhea"), orgId);
        yield* views
          .query(rhea, { orgId, space: "projects", screen: "home", block: "home.all" })
          .pipe(Effect.provideService(Statement.CurrentTransformer, countCatalog));
        const afterFirst = fieldCatalogQueries;
        yield* views
          .query(rhea, { orgId, space: "projects", screen: "home", block: "home.all" })
          .pipe(Effect.provideService(Statement.CurrentTransformer, countCatalog));
        assert.strictEqual(fieldCatalogQueries, afterFirst);
      }).pipe(Effect.provide(testLayer)),
  );
});
