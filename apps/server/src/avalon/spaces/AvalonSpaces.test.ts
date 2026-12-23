import "../chat/AvalonChatService.ts";
import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AVALON_SPACE_LISTS,
  AvalonAgentId,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonSpaceRow,
  type AvalonSpaceRowsResult,
  type AvalonSpaceView,
  AvalonSpaceRowsInput,
  AvalonSpaceShapeInput,
  avalonSpaceBlocks,
  avalonSpaceListOf,
  avalonSpaceListsRead,
  avalonSpaceOutline,
  ThreadId,
} from "@t3tools/contracts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { ServerConfig } from "../../config.ts";
import { issue as issueEntry } from "../gendocs/numbering.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import * as AvalonRefreshHub from "../chat/AvalonRefreshHub.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Deals from "../work/deals.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import * as Clients from "../work/ownerClients.ts";
import * as OwnerMoney from "../work/ownerMoney.ts";
import * as Work from "../work/ownerWork.ts";
import { defineList, presetDefinition, proposalFor } from "../work/registers.ts";
import { AVALON_OWNER_LEVEL, keyedViewer, viewerOfPeople } from "../work/teamView.ts";
import { toolNamesOf } from "../work/toolNames.ts";
import * as AvalonSpaces from "./AvalonSpaces.ts";
import { planWorkFocus } from "./workFocusPaging.ts";
import { workFields, workRows } from "./workSources.ts";

// Invented company, people, prospects and deals only.
const orgId = AvalonOrgId.make("org");
const at = "2026-12-01T00:00:00.000Z";
const id = (name: string) => AvalonPersonId.make(name);
const who = (name: string) => [{ _tag: "person" as const, orgId, personId: id(name) }];
const owner = who("rhea")[0]!;
const isChatError = Schema.is(AvalonChatError);
const decodeRowsInput = Schema.decodeEffect(AvalonSpaceRowsInput);

const identity = Layer.mock(AvalonIdentity)({
  owner,
  isAgentThread: () => true,
  isLeadThread: () => true,
  resolveAgent: () =>
    Effect.succeed({
      _tag: "agent" as const,
      orgId,
      agentId: AvalonAgentId.make("chief"),
      ownerPersonId: id("rhea"),
      threadId: ThreadId.make("lead-thread"),
    }),
});
const gate = Layer.mock(AvalonLevelGate)({
  ask: () => Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
});
const layer = Layer.mergeAll(
  AvalonRecords.layer,
  identity,
  gate,
  AvalonRefreshHub.layer,
  AvalonShell.layer,
).pipe(
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-spaces-" })),
  Layer.provideMerge(NodeServices.layer),
);

/**
 * Rhea owns; Meera is a co-owner; Zoya sells (Clients on); Mira keeps the books (Clients and
 * Money on); Dev builds (neither). Zoya looks after two deals, Rhea one.
 */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      ('meera', ${orgId}, 'meera', 'Meera', ${at}, 'co_owner'),
      ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, NULL),
      ('mira', ${orgId}, 'mira', 'Mira', ${at}, NULL),
      ('dev', ${orgId}, 'dev', 'Dev', ${at}, NULL)`;
  yield* scopesNamed(orgId);
  yield* sql`UPDATE avalon_people SET sees_clients = 1 WHERE person_id IN ('zoya', 'mira')`;
  yield* scopesNamed(orgId);
  yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE person_id = 'mira'`;
  yield* scopesNamed(orgId);
  const party = (name: string) =>
    Clients.createParty([owner], { orgId, name, clientRequestId: name, prospect: true });
  const kestrel = (yield* party("Invented Kestrel Yoga")).key;
  const tidewater = (yield* party("Invented Tidewater Bakery")).key;
  const deal = (party: string, title: string, minor: number, by: string) =>
    Deals.create([owner], {
      orgId,
      party,
      title,
      clientRequestId: title,
      value: { minor, currency: "EUR" },
      owner: { _tag: "person", personId: id(by) },
    });
  yield* deal(kestrel, "Invented studio site", 100_000, "zoya");
  yield* deal(tidewater, "Invented bakery app", 500_000, "rhea");
  yield* deal(tidewater, "Invented loyalty cards", 30_000, "zoya");
});

const openValue = (name: string) =>
  Effect.gen(function* () {
    const view = yield* AvalonSpaces.view(who(name), { orgId, space: "prospects" });
    return avalonSpaceOutline(view, Date.parse(at)).parts.find((part) => part.id === "open-value")
      ?.value;
  });
const caller = (name: string) => {
  const found = AvalonSpaces.personCaller(who(name), orgId, "avalon.spaces.shape");
  if (isChatError(found)) throw found;
  return found;
};
const shape = (
  name: string,
  input: Omit<Parameters<typeof AvalonSpaces.shape>[1], "orgId" | "space">,
) => AvalonSpaces.shape(caller(name), { orgId, space: "prospects", ...input });

describe("a sales teammate's money in a space", () => {
  it.effect(
    "sees the value of the deals he looks after and his own total, never the company's",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const view = yield* AvalonSpaces.view(who("zoya"), { orgId, space: "prospects" });
        const deals = view.lists.find((one) => one.list === "deals")!;
        const valued = deals.rows
          .filter((row) => row.values.value !== null)
          .map((row) => row.values.title)
          .sort();
        assert.deepStrictEqual(valued, ["Invented loyalty cards", "Invented studio site"]);
        // A total over deals counts only the deals whose value he may read: his own.
        assert.strictEqual(yield* openValue("zoya"), "€1,300");
        assert.strictEqual(yield* openValue("rhea"), "€6,300");
        assert.strictEqual(yield* openValue("meera"), "€6,300");
        assert.strictEqual(yield* openValue("mira"), "€6,300");
        // His catalogue names no company money source, and says whose values he reads.
        const catalogue = yield* AvalonSpaces.catalogue(who("zoya"), orgId);
        assert.deepStrictEqual(
          catalogue.sources.map((one) => one.list),
          ["clients", "deals", "work", "projects"],
        );
        assert.isTrue(
          catalogue.sources.every((one) => AVALON_SPACE_LISTS.some((list) => list === one.list)),
        );
        const value = catalogue.sources
          .find((one) => one.list === "deals")!
          .fields.find((field) => field.name === "value");
        assert.strictEqual(value?.note, "only on the deals you look after");
        const ownerValue = (yield* AvalonSpaces.catalogue(who("rhea"), orgId)).sources
          .find((one) => one.list === "deals")!
          .fields.find((field) => field.name === "value");
        assert.isUndefined(ownerValue?.note);
      }).pipe(Effect.provide(layer)),
  );
});

describe("access lives only in the data", () => {
  it.effect("each role's catalogue and page hold only what they may read", () =>
    Effect.gen(function* () {
      yield* seed;
      const lists = Effect.fn(function* (name: string) {
        const catalogue = yield* AvalonSpaces.catalogue(who(name), orgId);
        const view = yield* AvalonSpaces.view(who(name), { orgId, space: "prospects" });
        return {
          catalogue: catalogue.sources.map((one) => one.list),
          view: view.lists.map((one) => one.list),
          blocks: catalogue.blocks.length,
        };
      });
      const all = {
        catalogue: ["clients", "deals", "work", "projects", "invoices"],
        view: ["clients", "deals"],
        blocks: 8,
      };
      assert.deepStrictEqual(yield* lists("rhea"), all);
      assert.deepStrictEqual(yield* lists("meera"), all);
      assert.deepStrictEqual(yield* lists("zoya"), {
        ...all,
        catalogue: ["clients", "deals", "work", "projects"],
      });
      assert.deepStrictEqual(yield* lists("mira"), all);
      // Without Clients, neither list exists for Dev: not named, not read, and refused in a part.
      assert.deepStrictEqual(yield* lists("dev"), { catalogue: ["work"], view: [], blocks: 8 });
      // Leading no project, he has no Clients or Projects home to open directly either.
      for (const space of ["clients", "projects"]) {
        const home = yield* Effect.flip(
          AvalonSpaces.view(who("dev"), { orgId, space, homeOnly: true }),
        );
        assert.strictEqual(isChatError(home) ? home.reason : "unexpected", "not_found", space);
      }
      const refused = yield* shape("dev", {
        ops: [
          {
            op: "add",
            into: "home",
            part: { id: "mine", type: "figure", source: { list: "deals" }, agg: { op: "count" } },
          },
        ],
      });
      assert.isFalse(refused.ok);
      if (!refused.ok) assert.strictEqual(refused.errors[0]?.code, "unknown_source");
      // A part over a list he can't read can't be changed either; his own parts can.
      const closed = yield* shape("dev", {
        ops: [{ op: "set", part: "pipeline", props: { layout: "rows" } }],
      });
      assert.isFalse(closed.ok);
      if (!closed.ok) assert.strictEqual(closed.errors[0]?.code, "unknown_source");
      const ok = yield* shape("dev", {
        ops: [
          { op: "remove", part: "add" },
          {
            op: "add",
            into: "home",
            part: { id: "row", type: "container", direction: "row", blocks: [] },
          },
        ],
      });
      assert.isTrue(ok.ok);
    }).pipe(Effect.provide(layer)),
  );
});

describe("each person's own layout", () => {
  it.effect("changes only theirs, records who and why, undoes, restores and rebases", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const first = yield* shape("zoya", {
        rev: 0,
        ops: [{ op: "set", part: "pipeline", props: { layout: "table", groupBy: "owner" } }],
        why: "Pipeline as a table",
      });
      assert.deepStrictEqual(first, { ok: true, rev: 1, receipt: "Pipeline as a table" });
      const rhea = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
      assert.strictEqual(rhea.rev, 0);
      assert.strictEqual(rhea.from, "starter");

      // Made over rev 0 while rev 1 is there: it still fits, so it lands on rev 1.
      const rebased = yield* shape("zoya", {
        rev: 0,
        ops: [{ op: "remove", part: "add" }],
      });
      assert.deepStrictEqual(rebased, {
        ok: true,
        rev: 2,
        rebasedFrom: 0,
        receipt: "add removed",
      });
      // An old change that no longer fits says so, with what doesn't.
      const stale = yield* shape("zoya", { rev: 1, ops: [{ op: "remove", part: "add" }] });
      assert.isFalse(stale.ok);
      if (!stale.ok)
        assert.deepStrictEqual(
          stale.errors.map((one) => one.code),
          ["stale", "unknown_part"],
        );

      const back = yield* shape("zoya", { undo: true });
      assert.isTrue(back.ok);
      const zoya = yield* AvalonSpaces.view(who("zoya"), { orgId, space: "prospects" });
      assert.strictEqual(zoya.rev, 3);
      assert.strictEqual(zoya.body.pages[0]?.blocks[0]?.id, "add");
      assert.deepStrictEqual(
        zoya.history.map((one) => [one.rev, one.by, one.via, one.why]),
        [
          [3, "you", "screen", "Last change undone"],
          [2, "you", "screen", "add removed"],
          [1, "you", "screen", "Pipeline as a table"],
        ],
      );
      const starter = yield* shape("zoya", { restore: 0 });
      assert.isTrue(starter.ok);
      assert.strictEqual(
        (yield* AvalonSpaces.view(who("zoya"), { orgId, space: "prospects" })).from,
        "starter",
      );
      const again = yield* shape("zoya", { restore: 1 });
      assert.isTrue(again.ok);
      const restored = yield* AvalonSpaces.view(who("zoya"), { orgId, space: "prospects" });
      assert.deepStrictEqual(
        restored.body.pages[0]?.blocks.find((one) => one.id === "pipeline"),
        {
          ...(yield* AvalonSpaces.view(who("rhea"), {
            orgId,
            space: "prospects",
          })).body.pages[0]!.blocks.find((one) => one.id === "pipeline")!,
          layout: "table",
          groupBy: "owner",
        } as never,
      );

      // Every change and every refusal is one runner row, as the person.
      const rows = yield* sql<{ status: string; actor: string; error: string | null }>`SELECT
          status, actor_id AS actor, error FROM avalon_operations
        WHERE org_id = ${orgId} AND operation = 'space.shape' ORDER BY rowid`;
      assert.deepStrictEqual(
        rows.map((row) => [row.status, row.actor, row.error]),
        [
          ["ok", "zoya", null],
          ["ok", "zoya", null],
          ["error", "zoya", "stale,unknown_part"],
          ["ok", "zoya", null],
          ["ok", "zoya", null],
          ["ok", "zoya", null],
        ],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("an earlier receipt cannot undo or reset a newer layout from another device", () =>
    Effect.gen(function* () {
      yield* seed;
      const first = yield* shape("zoya", { ops: [{ op: "name", name: "First" }] });
      const second = yield* shape("zoya", { ops: [{ op: "name", name: "Second" }] });
      assert.strictEqual(second.rev, 2);
      for (const change of [{ undo: true }, { restore: 0 }] as const) {
        const attempt = yield* shape("zoya", { rev: first.rev, ...change });
        assert.isFalse(attempt.ok);
        assert.strictEqual(attempt.rev, second.rev);
        if (!attempt.ok) assert.strictEqual(attempt.errors[0]?.code, "stale");
      }
      const view = yield* AvalonSpaces.view(who("zoya"), { orgId, space: "prospects" });
      assert.strictEqual(view.rev, second.rev);
      assert.strictEqual(view.body.name, "Second");

      // Two devices act on the same revision. Only the first write can land.
      const attempts = yield* Effect.all(
        [
          shape("zoya", { rev: view.rev, undo: true }),
          shape("zoya", { rev: view.rev, restore: 0 }),
        ],
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(attempts.map((one) => (one.ok ? "ok" : one.errors[0]?.code)).sort(), [
        "ok",
        "stale",
      ]);
      assert.deepStrictEqual(
        attempts.map((one) => one.rev),
        [3, 3],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("an agent's change is marked as the agent's, for the person it works for", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES ('chief', ${orgId}, 'Chief of staff', 'lead', 'rhea', ${at})`;
      const out = yield* AvalonSpaces.shape(
        {
          people: who("rhea"),
          person: owner,
          operations: {
            orgId,
            actor: { kind: "agent", agentId: AvalonAgentId.make("chief"), personId: id("rhea") },
            via: "turn:w-1",
          },
        },
        {
          orgId,
          space: "prospects",
          ops: [{ op: "set", part: "prospects", props: { hidden: true } }],
          why: "Prospects list hidden",
        },
      );
      assert.isTrue(out.ok);
      const view = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
      assert.deepStrictEqual(view.history[0], {
        rev: 1,
        by: "Chief of staff",
        agent: true,
        via: "chat",
        why: "Prospects list hidden",
        at: view.history[0]!.at,
      });
      assert.strictEqual(
        (yield* AvalonSpaces.view(who("zoya"), { orgId, space: "prospects" })).rev,
        0,
      );
    }).pipe(Effect.provide(layer)),
  );
});

describe("reading clients newest first", () => {
  it.effect("uses the partial index, with no sort of its own", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const plan = yield* sql<{
        detail: string;
      }>`EXPLAIN QUERY PLAN SELECT c.key FROM avalon_records c
        WHERE c.org_id = ${orgId} AND c.register_id = 'clients'
        ORDER BY c.updated_at DESC, c.key LIMIT 501`;
      const text = plan.map((row) => row.detail).join(" | ");
      assert.include(text, "idx_avalon_records_clients_updated");
      assert.notInclude(text, "TEMP B-TREE");
    }).pipe(Effect.provide(layer)),
  );
});

describe("the access review's probes", () => {
  const space = { orgId, space: "prospects" } as const;
  const reason = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.flip,
      Effect.map((error) => (isChatError(error) ? error.reason : String(error))),
    );
  const remove = (name: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // What removing someone stores: their places reset to the defaults, and when they left.
      yield* sql`UPDATE avalon_people SET removed_at = 1, sees_clients = 1, sees_money = 0
        WHERE person_id = ${name}`;
      yield* scopesNamed(orgId);
    });

  const setBar = (
    name: string,
    scope: "team" | "personal",
    rev: number,
    tabs: ReadonlyArray<string> | null,
  ) => AvalonSpaces.setBar(who(name), { orgId, scope, rev, tabs });

  it.effect("the phone bar follows the team unless this person chose their own, even no tabs", () =>
    Effect.gen(function* () {
      yield* seed;
      const refresh = (yield* AvalonRefreshHub.AvalonRefreshHub).changes(orgId).pipe(
        Stream.runHead,
        Effect.map((current) => (current._tag === "Some" ? current.value.shell : -1)),
      );
      const before = yield* refresh;
      const empty = { rev: 0, tabs: null };
      const initial = { team: empty, personal: empty };
      const bar = (name: string) =>
        Effect.map(AvalonSpaces.list(who(name), orgId), (read) => read.bar);
      assert.deepStrictEqual(yield* bar("dev"), initial);
      const input = { orgId, scope: "personal" as const, rev: 0, tabs: ["tasks"] };
      assert.strictEqual(yield* reason(AvalonSpaces.setBar([], input)), "not_allowed");
      assert.strictEqual(
        yield* reason(AvalonSpaces.setBar([owner], { ...input, orgId: AvalonOrgId.make("other") })),
        "not_allowed",
      );
      assert.strictEqual(yield* reason(setBar("dev", "team", 0, ["tasks"])), "not_allowed");
      assert.strictEqual(yield* reason(setBar("dev", "personal", 0, ["money"])), "invalid_state");
      const team = { rev: 1, tabs: ["money", "tasks"] };
      assert.deepStrictEqual(yield* setBar("meera", "team", 0, team.tabs), { ...initial, team });
      assert.strictEqual(yield* reason(setBar("rhea", "team", 0, null)), "conflict");
      assert.strictEqual(yield* refresh, before + 1);
      // A member can keep an inherited built-in that is temporarily unavailable, not add another.
      const personal = { rev: 1, tabs: ["tasks", "money"] };
      assert.deepStrictEqual(yield* setBar("dev", "personal", 0, personal.tabs), {
        team,
        personal,
      });
      assert.strictEqual(yield* refresh, before + 2);
      assert.deepStrictEqual(yield* bar("rhea"), { ...initial, team });
      assert.deepStrictEqual(yield* bar("dev"), { team, personal });
      assert.strictEqual(yield* reason(setBar("dev", "personal", 0, null)), "conflict");
      yield* setBar("dev", "personal", 1, []);
      const changed = yield* setBar("rhea", "team", 1, ["clients", "deals"]);
      assert.deepStrictEqual(yield* bar("dev"), { ...changed, personal: { rev: 2, tabs: [] } });
      // Reset to the team order and edit it again before saving the draft.
      yield* setBar("dev", "personal", 2, ["deals", "clients"]);
      yield* setBar("dev", "personal", 3, null);
      assert.deepStrictEqual(yield* bar("dev"), { ...changed, personal: { rev: 4, tabs: null } });
      assert.strictEqual(yield* reason(setBar("dev", "personal", 3, ["tasks"])), "conflict");
      const attempts = yield* Effect.forEach(
        ["rhea", "meera"],
        (name) =>
          setBar(name, "team", 2, null).pipe(
            Effect.match({
              onSuccess: () => "saved",
              onFailure: (error) => (isChatError(error) ? error.reason : "unexpected"),
            }),
          ),
        { concurrency: "unbounded" },
      );
      assert.deepStrictEqual(attempts.toSorted(), ["conflict", "saved"]);
      assert.deepStrictEqual((yield* bar("dev")).team, { rev: 3, tabs: null });
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each(["space:team-bankandledgers01", "money", "clients"])(
    "keeps a hidden %s pin across a personal bar edit",
    (pin) =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, set_at)
        VALUES (${orgId}, 'team-bankandledgers01', '', 1, '{"version":1,"name":"Bank and ledgers","composed":true,"pages":[{"id":"home","blocks":[{"type":"slot","slot":"moneyLedgers","id":"ledger"}]}]}', 'person:rhea','rpc',1)`;
        const clients = pin === "clients";
        const other = clients ? "money" : "clients";
        const personal = (name: string) =>
          Effect.map(AvalonSpaces.list(who(name), orgId), ({ bar }) => bar.personal);
        yield* setBar("zoya", "personal", 0, ["clients"]);
        yield* setBar("mira", "personal", 0, [pin, "tasks"]);
        const access = (on: number) =>
          sql`UPDATE avalon_people SET sees_money = ${clients ? 1 : on}, sees_clients = ${clients ? on : 1} WHERE person_id = 'mira'`;
        yield* access(0);
        const lost = yield* personal("mira");
        const tabs = ["tasks", other];
        yield* setBar("mira", "personal", lost.rev, tabs);
        yield* access(1);
        assert.deepStrictEqual(yield* personal("mira"), { rev: 2, tabs: [...tabs, pin] });
        assert.deepStrictEqual(lost.tabs, ["tasks"]);
        assert.deepStrictEqual(yield* personal("zoya"), { rev: 1, tabs: ["clients"] });
      }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps a hidden pin behind three visible pins until there is room again", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* setBar("mira", "personal", 0, ["money"]);
      yield* sql`UPDATE avalon_people SET sees_money = 0 WHERE person_id = 'mira'`;
      const full = ["tasks", "clients", "deals"];
      yield* setBar("mira", "personal", 1, full);
      yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE person_id = 'mira'`;
      const personal = Effect.map(AvalonSpaces.list(who("mira"), orgId), ({ bar }) => bar.personal);
      assert.deepStrictEqual((yield* personal).tabs, full);
      yield* setBar("mira", "personal", 2, ["tasks", "clients"]);
      assert.deepStrictEqual((yield* personal).tabs, ["tasks", "clients", "money"]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a private Space belongs to its holder, not even the company owner", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const space = "mine-inventedprivate01";
      yield* sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, set_at)
        VALUES (${orgId}, ${space}, 'dev', 1, '{"version":1,"name":"Rota","pages":[{"id":"home","blocks":[]}]}', 'person:dev','rpc',1)`;
      const agent = {
        ...caller("dev"),
        operations: {
          orgId,
          actor: {
            kind: "agent" as const,
            agentId: AvalonAgentId.make("chief"),
            personId: id("dev"),
          },
          via: "turn:w-1",
        },
      };
      for (const archive of [true, false]) {
        const change = { orgId, space, archive, rev: archive ? 1 : 2 };
        assert.strictEqual(yield* reason(AvalonSpaces.shape(agent, change)), "not_allowed");
        for (const other of ["rhea", "meera", "zoya"]) {
          assert.strictEqual(yield* reason(AvalonSpaces.shape(caller(other), change)), "not_found");
        }
        assert.isTrue((yield* AvalonSpaces.shape(caller("dev"), change)).ok);
        assert.strictEqual(
          (yield* AvalonSpaces.view(who("dev"), { orgId, space })).privateArchived,
          archive,
        );
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a team bar never shares a private space or names lists or spaces the viewer cannot see",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
        VALUES (${orgId}, 'payroll', 'Payroll', 'PAY', 0, 1, '{"sensitive":true}'),
               (${orgId}, 'stock', 'Stock', 'STK', 0, 1, '{"team":true,"teamSince":0,"sensitive":false}')`;
        yield* AvalonShell.set(orgId, owner.personId, 0, [
          { id: "list:payroll", on: true },
          { id: "list:stock", on: true },
        ]);
        yield* shape("rhea", { ops: [{ op: "name", name: "Invented private layout" }] });
        yield* sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, set_at)
        SELECT org_id, 'mine', person_id, rev, body_json, set_by, via, set_at FROM avalon_space_shapes
        WHERE org_id = ${orgId} AND person_id = 'rhea' AND space_id = 'prospects'`;
        yield* setBar("rhea", "personal", 0, ["space:mine"]);
        assert.strictEqual(
          yield* reason(setBar("rhea", "team", 0, ["space:mine"])),
          "invalid_state",
        );
        const tabs = ["list:payroll", "space:prospects", "list:stock"];
        assert.deepStrictEqual((yield* setBar("rhea", "team", 0, tabs)).team.tabs, tabs);
        const shown = yield* AvalonSpaces.list(who("dev"), orgId);
        assert.deepStrictEqual(shown.bar.team.tabs, ["list:stock"]);
        assert.isNull(shown.bar.personal.tabs);
        assert.deepStrictEqual((yield* AvalonSpaces.list(who("zoya"), orgId)).bar.team.tabs, [
          "space:prospects",
          "list:stock",
        ]);
        for (const tab of ["list:payroll", "list:unknown", "space:mine", "space:prospects"])
          assert.strictEqual(yield* reason(setBar("dev", "personal", 0, [tab])), "invalid_state");
        yield* setBar("dev", "personal", 0, ["list:stock"]);
        yield* sql`UPDATE avalon_registers SET archived_at = 2 WHERE register_id = 'stock'`;
        const hidden = (yield* AvalonSpaces.list(who("dev"), orgId)).bar;
        assert.deepStrictEqual(hidden.personal.tabs, []);
        assert.deepStrictEqual(hidden.team.tabs, []);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a removed person reads, lists and changes nothing, and gains nothing", () =>
    Effect.gen(function* () {
      yield* seed;
      assert.deepStrictEqual((yield* AvalonSpaces.view(who("dev"), space)).lists, []);
      yield* remove("dev");
      yield* remove("zoya");
      for (const name of ["dev", "zoya"]) {
        assert.strictEqual(yield* reason(AvalonSpaces.view(who(name), space)), "not_allowed");
        assert.strictEqual(yield* reason(AvalonSpaces.catalogue(who(name), orgId)), "not_allowed");
        assert.strictEqual(yield* reason(AvalonSpaces.list(who(name), orgId)), "not_allowed");
        assert.strictEqual(yield* reason(setBar(name, "personal", 0, [])), "not_allowed");
        assert.strictEqual(
          yield* reason(shape(name, { ops: [{ op: "name", name: "Gone" }] })),
          "not_allowed",
        );
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("an open page ends when its person is removed", () =>
    Effect.gen(function* () {
      yield* seed;
      const first = yield* Deferred.make<void>();
      const open = yield* AvalonSpaces.subscribe(who("zoya"), space).pipe(
        Stream.tap(() => Deferred.succeed(first, undefined)),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(first);
      yield* remove("zoya");
      yield* (yield* AvalonRefreshHub.AvalonRefreshObserver).touch(orgId, "people");
      yield* TestClock.adjust("2 seconds");
      const ended = yield* Fiber.await(open);
      assert.isTrue(Exit.isFailure(ended));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a campaign shows as Clients shows it, never by its key", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* Clients.createParty([owner], {
        orgId,
        name: "Invented Harbour Fair lead",
        clientRequestId: "fair",
        prospect: true,
        source: "campaign:P-9",
      });
      const rows = (yield* AvalonSpaces.view(who("zoya"), space)).lists.find(
        (one) => one.list === "clients",
      )!.rows;
      const fair = rows.find((row) => row.values.title === "Invented Harbour Fair lead");
      assert.strictEqual(fair?.values.source, "Campaign");
      assert.notInclude(JSON.stringify(rows), "campaign:");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a member hands no client to someone else from a space", () =>
    Effect.gen(function* () {
      yield* seed;
      const owner = (name: string) =>
        Effect.map(
          AvalonSpaces.view(who(name), space),
          (view) =>
            view.lists
              .find((one) => one.list === "clients")!
              .fields.find((field) => field.name === "owner")?.writes,
        );
      assert.isTrue(yield* owner("rhea"));
      assert.isFalse(yield* owner("zoya"));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("a stored layout that no longer fits opens as the starter, and back works", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json,
          undo_to, set_by, via, set_at, why)
        VALUES (${orgId}, 'prospects', 'zoya', 1, '{"name":"Broken","version":1,"pages":[]}', 0,
          'person:zoya', 'rpc', 0, 'broken')`;
      const broken = yield* AvalonSpaces.view(who("zoya"), space);
      assert.strictEqual(broken.from, "starter");
      assert.strictEqual(broken.body.name, "Prospects");
      const blocked = yield* shape("zoya", {
        rev: 1,
        ops: [{ op: "name", name: "Do not overwrite" }],
      });
      assert.isFalse(blocked.ok);
      if (!blocked.ok) assert.match(blocked.errors[0]!.message, /restore/i);
      assert.isFalse((yield* shape("zoya", { restore: 1 })).ok);
      const back = yield* shape("zoya", { restore: 0 });
      assert.deepStrictEqual(back, { ok: true, rev: 2, receipt: "Back to the starter layout" });
      assert.isFalse((yield* shape("zoya", { undo: true })).ok);
      for (const [index, body] of [
        { ...broken.body, composed: false },
        { ...broken.body, pages: [{ id: "home", blocks: [{ id: "future", type: "futurePart" }] }] },
      ].entries()) {
        const rev = 3 + index;
        yield* sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json,
          undo_to, set_by, via, set_at, why)
          VALUES (${orgId}, 'prospects', 'zoya', ${rev}, ${JSON.stringify(body)}, 2,
          'person:zoya', 'rpc', 0, 'future')`;
        assert.isFalse(
          (yield* shape("zoya", { rev, ops: [{ op: "name", name: "Do not overwrite" }] })).ok,
        );
        assert.strictEqual((yield* AvalonSpaces.view(who("zoya"), space)).rev, rev);
      }
      assert.isTrue((yield* shape("zoya", { restore: 2 })).ok);
    }).pipe(Effect.provide(layer)),
  );
});

it.effect("a layout of deal slots alone reads deals with Deals on, and none with it off", () =>
  Effect.gen(function* () {
    yield* seed;
    const kept = new Set(["deal-figures", "deal-record"]);
    const starter = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
    const out = yield* shape("rhea", {
      ops: starter.body.pages
        .flatMap((page) => page.blocks)
        .filter((block) => !kept.has(block.id))
        .map((block) => ({ op: "remove" as const, part: block.id })),
      why: "Figures only",
    });
    assert.isTrue(out.ok);
    const lists = () =>
      AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" }).pipe(
        Effect.map((view) => view.lists.map((one) => one.list)),
      );
    const listed = Effect.map(AvalonSpaces.list(who("rhea"), orgId), ({ spaces }) =>
      spaces.some((space) => space.id === "prospects"),
    );
    assert.isTrue(yield* listed);
    assert.deepStrictEqual(yield* lists(), ["deals"]);
    const shell = yield* AvalonShell.AvalonShell;
    const { rev } = yield* shell.get(orgId);
    yield* shell.set(orgId, id("rhea"), rev, [{ id: "deals", on: false }]);
    assert.deepStrictEqual(yield* lists(), []);
    assert.isFalse(yield* listed);
    assert.isFalse(
      (yield* AvalonSpaces.catalogue(who("rhea"), orgId)).spaces.some(
        (space) => space.id === "prospects",
      ),
    );
    yield* shell.set(orgId, id("rhea"), rev + 1, [{ id: "deals", on: true }]);
    assert.isTrue(yield* listed);
  }).pipe(Effect.provide(layer)),
);

it.effect("a space shows nothing of a section the company switched off, and stays open", () =>
  Effect.gen(function* () {
    yield* seed;
    const shell = yield* AvalonShell.AvalonShell;
    const lists = (name: string) =>
      AvalonSpaces.view(who(name), { orgId, space: "prospects" }).pipe(
        Effect.map((view) => view.lists.map((one) => one.list)),
      );
    assert.deepStrictEqual(yield* lists("rhea"), ["clients", "deals"]);
    for (const [off, left] of [
      ["deals", ["clients"]],
      ["clients", []],
    ] as const) {
      const { rev } = yield* shell.get(orgId);
      yield* shell.set(orgId, id("rhea"), rev, [{ id: off, on: false }]);
      for (const name of ["rhea", "zoya"]) {
        assert.deepStrictEqual(yield* lists(name), [...left], `${name} without ${off}`);
        assert.deepStrictEqual(
          (yield* AvalonSpaces.catalogue(who(name), orgId)).sources.map((one) => one.list),
          [
            ...left,
            "work",
            ...(off === "clients" ? [] : ["projects"]),
            ...(name === "rhea" ? ["invoices"] : []),
          ],
        );
      }
    }
  }).pipe(Effect.provide(layer)),
);

it.effect("a space changes no client while Clients is switched off, and does once it's back", () =>
  Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    const shell = yield* AvalonShell.AvalonShell;
    const space = { orgId, space: "prospects" };
    const clients = sql<{ key: string; rev: number; title: string; state: string }>`SELECT key,
        rev, title, state FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'clients'
      ORDER BY key`;
    const { key, rev } = (yield* AvalonSpaces.view(who("rhea"), space)).lists.find(
      (one) => one.list === "clients",
    )!.rows[0]!;
    const changes = [
      {
        _tag: "add",
        list: "clients",
        values: { title: "Invented Harbour Cafe", kind: "prospect" },
        clientRequestId: "harbour",
      },
      { _tag: "edit", list: "clients", key, rev, values: { title: "Invented Kestrel Pilates" } },
      { _tag: "remove", list: "clients", key, rev },
    ] as const;
    const before = yield* clients;
    const shellRev = (yield* shell.get(orgId)).rev;
    yield* shell.set(orgId, id("rhea"), shellRev, [{ id: "clients", on: false }]);
    for (const name of ["rhea", "zoya"])
      for (const change of changes) {
        const error = yield* Effect.flip(AvalonSpaces.change(caller(name), { ...space, change }));
        assert.strictEqual(
          isChatError(error) ? error.message : String(error),
          "Clients is turned off for this company.",
          `${name} ${change._tag}`,
        );
      }
    assert.deepStrictEqual(yield* clients, before);
    yield* shell.set(orgId, id("rhea"), shellRev + 1, [{ id: "clients", on: true }]);
    const edited = yield* AvalonSpaces.change(caller("rhea"), { ...space, change: changes[1] });
    assert.strictEqual(edited.rev, rev + 1);
    yield* AvalonSpaces.change(caller("rhea"), { ...space, change: changes[0] });
    assert.sameMembers(
      (yield* clients).map((row) => row.title),
      [
        ...before.map((row) => (row.key === key ? "Invented Kestrel Pilates" : row.title)),
        "Invented Harbour Cafe",
      ],
    );
  }).pipe(Effect.provide(layer)),
);

describe("one rule for deal values", () => {
  it.effect(
    "a teammate without Money reads values and totals only on the deals he looks after, everywhere",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const listed = yield* Deals.deals(who("zoya"), { orgId });
        assert.deepStrictEqual(
          listed.deals
            .filter((deal) => deal.value !== undefined)
            .map((deal) => deal.title)
            .sort(),
          ["Invented loyalty cards", "Invented studio site"],
        );
        assert.deepStrictEqual(listed.open.values, [{ minor: 130_000, currency: "EUR" }]);
        assert.deepStrictEqual(listed.numbers?.open.values, [{ minor: 130_000, currency: "EUR" }]);
        const rheas = listed.deals.find((deal) => deal.title === "Invented bakery app")!;
        const page = yield* Deals.page(who("zoya"), { orgId, key: rheas.key });
        assert.isUndefined(page.deal.value);
        assert.isFalse(
          page.changes.some((change) => change.fields.some((f) => f.field === "value")),
        );
        const totals = yield* Deals.pipelineTotals(orgId, viewerOfPeople([id("zoya")]));
        assert.deepStrictEqual(totals.open.values, [{ minor: 130_000, currency: "EUR" }]);
        // Money, the owner level and a co-owner read every value, as before.
        for (const name of ["mira", "rhea", "meera"]) {
          const all = yield* Deals.deals(who(name), { orgId });
          assert.deepStrictEqual(all.open.values, [{ minor: 630_000, currency: "EUR" }], name);
        }
      }).pipe(Effect.provide(layer)),
  );
});

describe("no ceilings and full paging", () => {
  it.effect(
    "saves and loads a space with 9 pages, 30 blocks in one container, 10 filters, 6 actions and a body over 32 KB",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const thirtyBlocks = Array.from({ length: 30 }, (_, index) => ({
          id: `row-${index}`,
          type: "list",
          title: `Invented Block ${index} — ${"summary ".repeat(80).trim()}`,
          layout: "rows",
          source: {
            list: "clients",
            where: Array.from({ length: 10 }, (_, w) => ({
              field: "source",
              op: "not",
              value: `skip-${w}-${"v".repeat(30)}`,
            })),
          },
          columns: ["title", "source"],
        }));
        const saved = yield* shape("rhea", {
          ops: [
            ...Array.from({ length: 6 }, (_, index) => ({
              op: "page.add" as const,
              page: { id: `extra-${index}`, title: `Extra ${index}` },
            })),
            {
              op: "add" as const,
              into: "home",
              part: { id: "big-box", type: "container", blocks: thirtyBlocks },
            },
            {
              op: "add" as const,
              into: "home",
              part: {
                id: "six-actions",
                type: "actions",
                items: Array.from({ length: 6 }, (_, index) => ({
                  id: `act-${index}`,
                  label: `Add prospect ${index}`,
                  op: "record.add",
                  list: "clients",
                  ask: ["title"],
                  set: { kind: "prospect" },
                })),
              },
            },
          ],
        });
        assert.isTrue(saved.ok);
        const loaded = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
        assert.strictEqual(loaded.from, "mine");
        assert.strictEqual(loaded.body.pages.length, 9);
        assert.isAbove(new TextEncoder().encode(JSON.stringify(loaded.body)).length, 32_768);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("saves, loads and outlines a deeply nested container without stack overflow", () =>
    Effect.gen(function* () {
      yield* seed;
      let deep: Record<string, unknown> = { id: "leaf", type: "container", blocks: [] };
      for (let depth = 1; depth <= 250; depth += 1) {
        deep = { id: `level-${depth}`, type: "container", blocks: [deep] };
      }
      const saved = yield* shape("rhea", {
        ops: [{ op: "add", into: "home", part: deep }],
      });
      assert.isTrue(saved.ok);
      const loaded = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
      assert.strictEqual(loaded.from, "mine");
      const outline = avalonSpaceOutline(loaded, Date.parse(at));
      assert.isTrue(outline.parts.some((part) => part.id === "leaf"));
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "pages over 600+ seeded clients without a silent stop, and computes list and figure totals over all of them",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const baseTime = Date.parse(at);
        const bulk = Array.from({ length: 620 }, (_, index) => {
          const n = index + 1;
          return {
            org_id: orgId,
            record_id: `rec-bulk-${n}`,
            register_id: "clients",
            key: `CL-B${n}`,
            title: `Invented Prospect ${n}`,
            state: "open",
            owner_kind: "person",
            owner_id: "rhea",
            side: "ours",
            category: "prospect",
            sensitive: 0,
            confirmed: 1,
            notes: "",
            fields_json: "{}",
            rev: 1,
            created_by_kind: "person",
            created_by_id: "rhea",
            origin_key: `bulk-origin-${n}`,
            created_at: baseTime + n,
            updated_at: baseTime + n,
          };
        });
        const [firstBulk, ...restBulk] = bulk;
        yield* sql`INSERT INTO avalon_records ${sql.insert([firstBulk!, ...restBulk])}`;
        yield* scopesNamed(orgId);
        // 2 seeded prospects + 620 inserted = 622 prospects total.
        const view = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
        const clientsList = view.lists.find((one) => one.list === "clients")!;
        assert.strictEqual(clientsList.rows.length, 50);
        assert.strictEqual(clientsList.total, 622);
        assert.strictEqual(clientsList.more, 572);
        assert.isNotNull(clientsList.nextCursor);

        const listSummary = view.summaries?.find((one) => one.id === "prospects");
        const figureSummary = view.summaries?.find((one) => one.id === "prospect-count");
        assert.strictEqual(listSummary?.count, 622);
        assert.strictEqual(figureSummary?.count, 622);
        assert.deepStrictEqual(figureSummary?.sums, [{ amount: 622, currency: null }]);

        const outline = avalonSpaceOutline(view, baseTime);
        assert.strictEqual(outline.parts.find((one) => one.id === "prospects")?.count, 622);
        assert.strictEqual(outline.parts.find((one) => one.id === "prospect-count")?.value, "622");

        // Page through all matching rows via AvalonSpaces.rows until nextCursor is null.
        const seen = new Set<string>();
        let cursor: string | undefined;
        let hasMore = true;
        let pages = 0;
        while (hasMore) {
          const page = yield* AvalonSpaces.rows(who("rhea"), {
            orgId,
            space: "prospects",
            part: "prospects",
            limit: 100,
            ...(cursor === undefined ? {} : { cursor }),
          });
          assert.strictEqual(page.total, 622);
          for (const row of page.rows) seen.add(row.key);
          pages += 1;
          cursor = page.nextCursor ?? undefined;
          hasMore = page.nextCursor !== null;
        }
        assert.strictEqual(seen.size, 622);
        assert.strictEqual(pages, 7);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("stores a 500-character change note whole without truncation", () =>
    Effect.gen(function* () {
      yield* seed;
      const longNote = "Invented detailed rationale: " + "w".repeat(480);
      assert.isAbove(longNote.length, 500);
      const saved = yield* shape("rhea", {
        ops: [{ op: "name", name: "Prospects Hub" }],
        why: longNote,
      });
      assert.isTrue(saved.ok);
      const view = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
      assert.strictEqual(view.history[0]?.why, longNote);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "H3: opens record 51+ directly by link and computes record-page figures over all matching records",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const baseTime = Date.parse(at);
        const bulk = Array.from({ length: 120 }, (_, index) => {
          const n = index + 1;
          return {
            org_id: orgId,
            record_id: `rec-h3-${n}`,
            register_id: "clients",
            key: `CL-H${n}`,
            title: `Invented Linked Client ${n}`,
            state: "open",
            owner_kind: "person",
            owner_id: "rhea",
            side: "ours",
            category: "prospect",
            sensitive: 0,
            confirmed: 1,
            notes: "",
            fields_json: "{}",
            rev: 1,
            created_by_kind: "person",
            created_by_id: "rhea",
            origin_key: `h3-origin-${n}`,
            created_at: baseTime + n,
            updated_at: baseTime + n,
          };
        });
        const [firstBulk, ...restBulk] = bulk;
        yield* sql`INSERT INTO avalon_records ${sql.insert([firstBulk!, ...restBulk])}`;
        yield* scopesNamed(orgId);

        // Add a figure on the `prospect` record page counting all deals for `$param.key`.
        const addFig = yield* shape("rhea", {
          ops: [
            {
              op: "add",
              into: "prospect",
              part: {
                id: "prospect-deal-count",
                type: "figure",
                title: "Deals for this client",
                source: {
                  list: "deals",
                  where: [{ field: "party", op: "is", value: "$param.key" }],
                },
                agg: { op: "count" },
              },
            },
          ],
        });
        assert.isTrue(addFig.ok);

        // Seed 60 deals for CL-H1 (which is the oldest client, well past the first 50!).
        const bulkDeals = Array.from({ length: 60 }, (_, index) => {
          const n = index + 1;
          return {
            org_id: orgId,
            record_id: `rec-h3-deal-${n}`,
            register_id: "deals",
            key: `DL-H${n}`,
            title: `Invented Deal ${n}`,
            state: "open",
            owner_kind: "person",
            owner_id: "rhea",
            party_id: "rec-h3-1",
            side: "ours",
            category: null,
            sensitive: 0,
            confirmed: 1,
            notes: "",
            fields_json: JSON.stringify({
              stage: "new",
              value: { minor: 10_000, currency: "EUR" },
            }),
            rev: 1,
            created_by_kind: "person",
            created_by_id: "rhea",
            origin_key: `h3-deal-origin-${n}`,
            created_at: baseTime + n,
            updated_at: baseTime + n,
          };
        });
        const [firstDeal, ...restDeals] = bulkDeals;
        yield* sql`INSERT INTO avalon_records ${sql.insert([firstDeal!, ...restDeals])}`;
        yield* scopesNamed(orgId);

        // Open CL-H1 by link (it is outside the first 50 clients, which are newest-first CL-H120..CL-H71).
        const view = yield* AvalonSpaces.view(who("rhea"), {
          orgId,
          space: "prospects",
          openPage: "prospect",
          openKey: "CL-H1",
        });
        const firstPageKeys = new Set(
          view.lists.find((one) => one.list === "clients")!.rows.map((r) => r.key),
        );
        assert.isFalse(firstPageKeys.has("CL-H1"));
        const opened = view.opened?.find(
          (one) => one.list === "clients" && one.row.key === "CL-H1",
        );
        assert.isDefined(opened);
        assert.strictEqual(opened?.row.values.title, "Invented Linked Client 1");

        // Record-page figure counts all 60 deals for CL-H1, not just the first 50.
        const recordFig = view.summaries?.find((one) => one.id === "prospect-deal-count");
        assert.strictEqual(recordFig?.count, 60);
        assert.deepStrictEqual(recordFig?.sums, [{ amount: 60, currency: null }]);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "S3 & S4: pages a single board column via groupValue and builds truthful outlines with top titles and truncation notice",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const baseTime = Date.parse(at);
        const bulk = Array.from({ length: 80 }, (_, index) => {
          const n = index + 1;
          return {
            org_id: orgId,
            record_id: `rec-s4-${n}`,
            register_id: "clients",
            key: `CL-S${n}`,
            // Alphabetically first title sits at the oldest timestamp (outside raw first 50).
            title: n === 1 ? "AAA Invented First Alphabetical" : `ZZZ Invented Client ${n}`,
            state: "open",
            owner_kind: "person",
            owner_id: "rhea",
            side: "ours",
            category: "prospect",
            sensitive: 0,
            confirmed: 1,
            notes: "",
            fields_json: "{}",
            rev: 1,
            created_by_kind: "person",
            created_by_id: "rhea",
            origin_key: `s4-origin-${n}`,
            created_at: baseTime + n,
            updated_at: baseTime + n,
          };
        });
        const [firstBulk, ...restBulk] = bulk;
        yield* sql`INSERT INTO avalon_records ${sql.insert([firstBulk!, ...restBulk])}`;
        yield* scopesNamed(orgId);

        // Sort prospects list alphabetically by title asc.
        const sorted = yield* shape("rhea", {
          ops: [
            {
              op: "set",
              part: "prospects",
              props: {
                source: {
                  list: "clients",
                  where: [{ field: "kind", op: "is", value: "prospect" }],
                  sort: { field: "title", dir: "asc" },
                },
              },
            },
          ],
        });
        assert.isTrue(sorted.ok);
        // Item 8: web view omits sampleRows & missing, while agent outline view includes them.
        const webView = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
        assert.isNumber(webView.seq);
        assert.isTrue(
          webView.summaries?.every((s) => s.sampleRows === undefined && s.missing === undefined),
        );
        const rheaViewer = yield* AvalonSpaces.viewerFor(who("rhea"), orgId);
        const { view: outlineView } = yield* AvalonSpaces.viewWithMeta(
          who("rhea"),
          { orgId, space: "prospects" },
          rheaViewer,
          true,
        );
        const outline = avalonSpaceOutline(outlineView, baseTime);
        // Real top title under alphabetical sort appears even though CL-S1 is outside raw page 1.
        assert.include(outline.text, "AAA Invented First Alphabetical");
        assert.include(outline.text, "showing first 3 of 82");

        // Board column paging via groupValue.
        const colPage = yield* AvalonSpaces.rows(who("rhea"), {
          orgId,
          space: "prospects",
          part: "pipeline",
          groupValue: "new",
          limit: 2,
        });
        assert.strictEqual(colPage.total, 3);
        assert.strictEqual(colPage.rows.length, 2);
        assert.strictEqual(colPage.nextCursor, "o:2");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "S5: skips writing a duplicate revision when a change produces an identical layout",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const first = yield* shape("rhea", {
          ops: [{ op: "name", name: "Prospects" }],
        });
        assert.isTrue(first.ok);
        assert.strictEqual(first.rev, 0);
        const [{ count: beforeCount } = { count: -1 }] = yield* sql<{ count: number }>`
        SELECT COUNT(*) AS count FROM avalon_space_shapes WHERE org_id = ${orgId} AND person_id = 'rhea'`;
        assert.strictEqual(beforeCount, 0);

        const renamed = yield* shape("rhea", {
          ops: [{ op: "name", name: "My Prospects" }],
        });
        assert.isTrue(renamed.ok);
        assert.strictEqual(renamed.rev, 1);

        const sameAgain = yield* shape("rhea", {
          ops: [{ op: "name", name: "My Prospects" }],
          why: "No-op rename with custom note",
        });
        assert.isTrue(sameAgain.ok);
        assert.strictEqual(sameAgain.rev, 1);
        if (sameAgain.ok) assert.strictEqual(sameAgain.receipt, "No change");
        const [{ count: afterCount } = { count: -1 }] = yield* sql<{ count: number }>`
        SELECT COUNT(*) AS count FROM avalon_space_shapes WHERE org_id = ${orgId} AND person_id = 'rhea'`;
        assert.strictEqual(afterCount, 1);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "Round 3: undo skips duplicate earlier revisions and back-to-starter stores no duplicate null rows",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const r1 = yield* shape("rhea", { ops: [{ op: "name", name: "First Name" }] });
        assert.isTrue(r1.ok);
        const r2 = yield* shape("rhea", { ops: [{ op: "name", name: "Second Name" }] });
        assert.isTrue(r2.ok);
        // Simulate a legacy duplicate revision 3 with the same body as rev 2 pointing undoTo -> 2.
        const [rev2Row] = yield* sql<{ body: string | null }>`SELECT body_json AS body
          FROM avalon_space_shapes WHERE org_id = ${orgId} AND person_id = 'rhea' AND rev = 2`;
        yield* sql`INSERT INTO avalon_space_shapes
            (org_id, space_id, person_id, rev, body_json, undo_to, set_by, via, set_at, why)
          VALUES (${orgId}, 'prospects', 'rhea', 3, ${rev2Row!.body}, 2, 'person:rhea', 'rpc', 1, 'dup')`;

        // Undo from rev 3 must walk past identical rev 2 and land on "First Name" (rev 1's body).
        const undone = yield* shape("rhea", { undo: true });
        assert.isTrue(undone.ok);
        assert.strictEqual(undone.rev, 4);
        assert.strictEqual(
          (yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" })).body.name,
          "First Name",
        );

        // Restoring starter (0) writes one null row; restoring 0 again is a no-op (no duplicate null).
        const toStarter = yield* shape("rhea", { restore: 0 });
        assert.isTrue(toStarter.ok);
        assert.strictEqual(toStarter.rev, 5);
        const toStarterAgain = yield* shape("rhea", { restore: 0 });
        assert.isTrue(toStarterAgain.ok);
        assert.strictEqual(toStarterAgain.rev, 5);
        if (toStarterAgain.ok) assert.strictEqual(toStarterAgain.receipt, "No change");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "Round 3: today filters advance past midnight without writes, deal stage changes clear cache, and cache evicts stale org entries",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        // Set TestClock to 2026-12-09.
        const dec09 = Date.parse("2026-12-09T12:00:00.000Z");
        yield* TestClock.setTime(dec09);
        // Give one deal an expected date of 2026-12-10 (after Dec 09, before Dec 12).
        const partyKey = (yield* Clients.createParty([owner], {
          orgId,
          name: "Invented Clock Co",
          clientRequestId: "clock-party",
          prospect: true,
        })).key;
        yield* Deals.create([owner], {
          orgId,
          party: partyKey,
          title: "Invented Timed Deal",
          clientRequestId: "clock-deal",
          value: { minor: 50_000, currency: "EUR" },
          owner: { _tag: "person", personId: id("rhea") },
          expectedOn: "2026-12-10",
        });
        const added = yield* shape("rhea", {
          ops: [
            {
              op: "add",
              into: "home",
              part: {
                id: "future-deals",
                type: "figure",
                title: "Expected after today",
                source: {
                  list: "deals",
                  where: [{ field: "expected", op: "after", value: "today" }],
                },
                agg: { op: "count" },
              },
            },
          ],
        });
        assert.isTrue(added.ok);

        const vDec09 = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
        assert.strictEqual(vDec09.summaries?.find((s) => s.id === "future-deals")?.count, 1);

        // Advance clock 3 days to 2026-12-12 with NO writes -> count must drop to 0.
        yield* TestClock.setTime(Date.parse("2026-12-12T12:00:00.000Z"));
        const vDec12 = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
        assert.strictEqual(vDec12.summaries?.find((s) => s.id === "future-deals")?.count, 0);

        // Item 10: changing deal stages in avalon_registers clears the cache immediately.
        const beforeStages = vDec12.lists
          .find((l) => l.list === "deals")
          ?.fields.find((f) => f.name === "stage")
          ?.options?.map((o) => o.name);
        assert.isDefined(beforeStages);
        const [reg] = yield* sql<{ def: string | null }>`SELECT definition_json AS def
          FROM avalon_registers WHERE org_id = ${orgId} AND register_id = 'deals'`;
        const parsed = reg?.def ? (JSON.parse(reg.def) as Record<string, unknown>) : {};
        const nextStages = [
          { id: "new", name: "Invented Custom Stage" },
          { id: "won", name: "Won" },
        ];
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
          VALUES (${orgId}, 'deals', 'Deals', 'DL', 1, 0, ${JSON.stringify({ ...parsed, stages: nextStages })})
          ON CONFLICT (org_id, register_id) DO UPDATE SET definition_json = excluded.definition_json`;
        yield* scopesNamed(orgId);
        const afterStageView = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
        const afterStages = afterStageView.lists
          .find((l) => l.list === "deals")
          ?.fields.find((f) => f.name === "stage")
          ?.options?.map((o) => o.name);
        assert.include(afterStages ?? [], "Invented Custom Stage");

        // Item 3: cache evicts older org entries when the company's token moves.
        yield* AvalonSpaces.view(who("zoya"), { orgId, space: "prospects" });
        yield* AvalonSpaces.view(who("mira"), { orgId, space: "prospects" });
        assert.isAtLeast(AvalonSpaces.cachedViewerCount(sql), 3);
        yield* Clients.createParty([owner], {
          orgId,
          name: "Invented Eviction Trigger",
          clientRequestId: "evict-party",
          prospect: true,
        });
        yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
        // Only Rhea's fresh entry remains for this org; Zoya and Mira's older-token entries were dropped.
        assert.strictEqual(AvalonSpaces.cachedViewerCount(sql), 1);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "Round 3: AvalonSpaces.rows with sinceSeq returns only changed/removed rows in delta",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const v1 = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "prospects" });
        const seq1 = v1.seq!;
        // Create one new prospect -> bumps seq by 1.
        const added = yield* Clients.createParty([owner], {
          orgId,
          name: "Invented Delta Prospect",
          clientRequestId: "delta-1",
          prospect: true,
        });
        const deltaPage = yield* AvalonSpaces.rows(who("rhea"), {
          orgId,
          space: "prospects",
          part: "prospects",
          limit: 50,
          sinceSeq: seq1,
          sinceStamp: v1.stamp,
        });
        assert.isDefined(deltaPage.delta);
        assert.deepStrictEqual(deltaPage.rows, []);
        assert.strictEqual(deltaPage.delta!.updated.length, 1);
        assert.strictEqual(deltaPage.delta!.updated[0]!.row.key, added.key);
        assert.deepStrictEqual(deltaPage.delta!.removed, []);
      }).pipe(Effect.provide(layer)),
  );
});

describe("round four: what an open page is sent", () => {
  const space = { orgId, space: "prospects" } as const;
  const rowsFor = (name: string, input: Omit<AvalonSpaceRowsInput, "orgId" | "space">) =>
    AvalonSpaces.rows(who(name), { orgId, space: "prospects", ...input });
  /** Everything a list holds for this reader, page by page. */
  const allRows = (name: string, part: string) =>
    Effect.gen(function* () {
      const held: Array<AvalonSpaceRow> = [];
      let cursor: string | undefined;
      let first: AvalonSpaceRowsResult | undefined;
      do {
        const page = yield* rowsFor(name, {
          part,
          limit: 100,
          ...(cursor === undefined ? {} : { cursor }),
        });
        first ??= page;
        held.push(...page.rows);
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return { rows: held, seq: first!.seq!, stamp: first!.stamp };
    });
  /** What a page does with a delta: the web's `applySpaceRowsDelta`, in short. */
  const applied = (
    held: ReadonlyArray<AvalonSpaceRow>,
    result: AvalonSpaceRowsResult,
    size: number,
  ) => {
    const drop = new Set([
      ...result.delta!.removed,
      ...result.delta!.updated.map((u) => u.row.key),
    ]);
    const next = held.filter((row) => !drop.has(row.key));
    for (const one of result.delta!.updated)
      next.splice(Math.min(one.index, next.length), 0, one.row);
    return next.slice(0, size);
  };
  const prospects = (count: number) =>
    Effect.forEach(
      Array.from({ length: count }, (_, index) => index),
      (index) =>
        Clients.createParty([owner], {
          orgId,
          name: `Invented Prospect ${String(index).padStart(3, "0")}`,
          clientRequestId: `many-${index}`,
          prospect: true,
        }),
    );
  const rename = (key: string, name: string) =>
    Effect.gen(function* () {
      const party = (yield* Clients.party([owner], { orgId, key })).party;
      yield* Clients.updateParty([owner], { orgId, key, rev: party.rev, name });
    });
  const zoned = (zone: string) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
          dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
        VALUES (${orgId}, ${zone}, '09:00', '18:00', '02:00', 1, 1, '10:00', '{}')`;
    });
  const expectedAfterToday = Effect.gen(function* () {
    const partyKey = (yield* Clients.createParty([owner], {
      orgId,
      name: "Invented Clock Co",
      clientRequestId: "clock-party",
      prospect: true,
    })).key;
    yield* Deals.create([owner], {
      orgId,
      party: partyKey,
      title: "Invented Timed Deal",
      clientRequestId: "clock-deal",
      value: { minor: 50_000, currency: "EUR" },
      owner: { _tag: "person", personId: id("rhea") },
      expectedOn: "2026-12-10",
    });
    const added = yield* shape("rhea", {
      ops: [
        {
          op: "add",
          into: "home",
          part: {
            id: "future-deals",
            type: "figure",
            title: "Expected after today",
            source: { list: "deals", where: [{ field: "expected", op: "after", value: "today" }] },
            agg: { op: "count" },
          },
        },
      ],
    });
    assert.isTrue(added.ok);
  });
  const futureCount = (view: {
    readonly summaries?: ReadonlyArray<{ id: string; count?: number }>;
  }) => view.summaries?.find((one) => one.id === "future-deals")?.count;

  it.effect("A: a reader scrolled past 100 rows is kept current by delta over all they hold", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* prospects(150);
      const before = yield* allRows("rhea", "prospects");
      assert.isAbove(before.rows.length, 140);
      // The request decodes with a window past any page size.
      const input = yield* decodeRowsInput({
        orgId,
        space: "prospects",
        part: "prospects",
        sinceSeq: before.seq,
        sinceStamp: before.stamp,
        window: before.rows.length,
      });
      const deep = before.rows[120]!.key;
      yield* rename(deep, "Invented Prospect renamed far down");
      const result = yield* AvalonSpaces.rows(who("rhea"), input);
      assert.isDefined(result.delta);
      assert.deepStrictEqual(result.rows, []);
      const after = yield* allRows("rhea", "prospects");
      assert.deepStrictEqual(
        applied(before.rows, result, before.rows.length).map((row) => [row.key, row.values.title]),
        after.rows.map((row) => [row.key, row.values.title]),
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "A2: rows sent again for a held window past a page come a page at a time, and the cursor reaches every row",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* prospects(150);
        const before = yield* allRows("rhea", "prospects");
        assert.isAbove(before.rows.length, 140);
        const first = yield* rowsFor("rhea", {
          part: "prospects",
          sinceSeq: before.seq,
          sinceStamp: "an older stamp",
          window: before.rows.length,
        });
        assert.isUndefined(first.delta);
        assert.strictEqual(first.rows.length, 100);
        assert.strictEqual(first.nextCursor, "o:100");
        const held = [...first.rows];
        let cursor = first.nextCursor ?? undefined;
        while (cursor !== undefined) {
          const page = yield* rowsFor("rhea", { part: "prospects", cursor, limit: 100 });
          held.push(...page.rows);
          cursor = page.nextCursor ?? undefined;
        }
        assert.deepStrictEqual(
          held.map((row) => row.key),
          before.rows.map((row) => row.key),
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "B and J: a client made confidential, or Money switched off, sends the rows again and names no hidden key",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const warm = yield* allRows("zoya", "prospects");
        const moved = warm.rows[0]!.key;
        const [beforeMove] = yield* sql<{
          scope: string;
        }>`SELECT scope_id AS scope FROM avalon_records WHERE org_id=${orgId} AND key=${moved}`;
        yield* sql`UPDATE avalon_records SET scope_id='owners' WHERE org_id=${orgId} AND key=${moved}`;
        const narrowed = yield* rowsFor("zoya", {
          part: "prospects",
          sinceSeq: warm.seq,
          sinceStamp: warm.stamp,
          window: warm.rows.length,
        });
        assert.isUndefined(narrowed.delta);
        assert.notInclude(JSON.stringify(narrowed), moved);
        yield* sql`UPDATE avalon_records SET scope_id=${beforeMove!.scope} WHERE org_id=${orgId} AND key=${moved}`;
        // Confidential: Zoya held the prospect; now she may not see it, so it is never named.
        const held = yield* allRows("zoya", "prospects");
        const hidden = held.rows.find((row) => row.values.title === "Invented Kestrel Yoga")!.key;
        const party = (yield* Clients.party([owner], { orgId, key: hidden })).party;
        yield* Clients.updateParty([owner], {
          orgId,
          key: hidden,
          rev: party.rev,
          sensitive: true,
        });
        const afterLabel = yield* rowsFor("zoya", {
          part: "prospects",
          sinceSeq: held.seq,
          sinceStamp: held.stamp,
          window: held.rows.length,
        });
        assert.isUndefined(afterLabel.delta);
        assert.notInclude(JSON.stringify(afterLabel), hidden);
        assert.isAbove(afterLabel.rows.length, 0);
        // A new confidential prospect she never saw is never named either.
        const before = yield* allRows("zoya", "prospects");
        const secret = (yield* Clients.createParty([owner], {
          orgId,
          name: "Invented Quiet Prospect",
          clientRequestId: "quiet",
          prospect: true,
          sensitive: true,
        })).key;
        const afterNew = yield* rowsFor("zoya", {
          part: "prospects",
          sinceSeq: before.seq,
          sinceStamp: before.stamp,
          window: before.rows.length,
        });
        assert.notInclude(JSON.stringify(afterNew), secret);

        // Money: Mira read every deal's value; switched off, she reads none she doesn't look after.
        const money = yield* allRows("mira", "pipeline");
        assert.isTrue(money.rows.some((row) => row.values.value !== null));
        yield* sql`UPDATE avalon_people SET sees_money = 0 WHERE person_id = 'mira'`;
        yield* scopesNamed(orgId);
        const noMoney = yield* rowsFor("mira", {
          part: "pipeline",
          sinceSeq: money.seq,
          sinceStamp: money.stamp,
          window: money.rows.length,
        });
        assert.isUndefined(noMoney.delta);
        assert.strictEqual(noMoney.rows.length, money.rows.length);
        assert.isTrue(noMoney.rows.every((row) => row.values.value === null));
      }).pipe(Effect.provide(layer)),
  );

  it.effect("C: a write to records no space reads sends an open page nothing", () =>
    Effect.gen(function* () {
      yield* seed;
      const sent = yield* Ref.make(0);
      const first = yield* Deferred.make<void>();
      yield* AvalonSpaces.subscribe(who("rhea"), space).pipe(
        Stream.tap(() => Ref.update(sent, (n) => n + 1)),
        Stream.tap(() => Deferred.succeed(first, undefined)),
        Stream.runDrain,
        Effect.forkChild,
      );
      yield* Deferred.await(first);
      const seqBefore = (yield* AvalonSpaces.view(who("rhea"), space)).seq;
      yield* Work.create([owner], { orgId, clientRequestId: "unrelated", title: "Invented chore" });
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual(yield* Ref.get(sent), 1);
      assert.strictEqual((yield* AvalonSpaces.view(who("rhea"), space)).seq, seqBefore);
      // A prospect is something the page shows: that one is sent.
      yield* Clients.createParty([owner], {
        orgId,
        name: "Invented Shown Prospect",
        clientRequestId: "shown",
        prospect: true,
      });
      yield* TestClock.adjust("2 seconds");
      assert.strictEqual(yield* Ref.get(sent), 2);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("H: an open page's today figures move at the company's midnight with no write", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* zoned("UTC");
      yield* TestClock.setTime(Date.parse("2026-12-09T12:00:00.000Z"));
      yield* expectedAfterToday;
      const counts = yield* Ref.make<Array<number | undefined>>([]);
      const first = yield* Deferred.make<void>();
      yield* AvalonSpaces.subscribe(who("rhea"), space).pipe(
        Stream.tap((view) => Ref.update(counts, (all) => [...all, futureCount(view)])),
        Stream.tap(() => Deferred.succeed(first, undefined)),
        Stream.runDrain,
        Effect.forkChild,
      );
      yield* Deferred.await(first);
      assert.deepStrictEqual(yield* Ref.get(counts), [1]);
      yield* TestClock.adjust("6 hours");
      assert.deepStrictEqual(yield* Ref.get(counts), [1]);
      yield* TestClock.adjust("6 hours");
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* Ref.get(counts), [1, 0]);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("I: today is the company's day, not the server's: +5:30 and -5:00", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* zoned("Asia/Kolkata");
      yield* TestClock.setTime(Date.parse("2026-12-09T18:00:00.000Z"));
      yield* expectedAfterToday;
      // 23:30 on the 9th in Kolkata: the deal is still after today.
      const previousDay = yield* AvalonSpaces.view(who("rhea"), space);
      assert.strictEqual(futureCount(previousDay), 1);
      assert.strictEqual(previousDay.dayEndsAt, Date.parse("2026-12-09T18:30:00Z"));
      // 00:01 on the 10th there, still the 9th in UTC: it is today now.
      yield* TestClock.setTime(Date.parse("2026-12-09T18:31:00.000Z"));
      const nextDay = yield* AvalonSpaces.view(who("rhea"), space);
      assert.strictEqual(futureCount(nextDay), 0);
      assert.strictEqual(nextDay.dayEndsAt, Date.parse("2026-12-10T18:30:00Z"));
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_trigger_settings SET time_zone = 'America/New_York' WHERE org_id = ${orgId}`;
      // 23:30 on the 9th in New York, already the 10th in UTC: still after today there.
      yield* TestClock.setTime(Date.parse("2026-12-10T04:30:00.000Z"));
      assert.strictEqual(futureCount(yield* AvalonSpaces.view(who("rhea"), space)), 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("K: one company's readers never push out another's, and a key read is its own", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const other = AvalonOrgId.make("org-other");
      yield* sql`INSERT INTO avalon_orgs VALUES (${other}, 'Invented Other Co', ${at})`;
      for (let index = 0; index < 70; index += 1)
        yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
          VALUES (${`other-${index}`}, ${other}, ${`other${index}`}, 'Invented Other', ${at},
            ${index === 0 ? "owner" : null})`;
      yield* scopesNamed(orgId);
      for (const name of ["rhea", "zoya", "mira"]) yield* AvalonSpaces.view(who(name), space);
      assert.strictEqual(AvalonSpaces.cachedViewerCount(sql, orgId), 3);
      for (let index = 0; index < 70; index += 1)
        yield* AvalonSpaces.view(
          [{ _tag: "person", orgId: other, personId: id(`other-${index}`) }],
          {
            orgId: other,
            space: "prospects",
          },
        );
      assert.strictEqual(AvalonSpaces.cachedViewerCount(sql, orgId), 3);
      assert.isAtMost(AvalonSpaces.cachedViewerCount(sql, other), 64);

      // An owner read through a coding agent's key never shares the owner's own rows.
      yield* Clients.createParty([owner], {
        orgId,
        name: "Invented Labelled Prospect",
        clientRequestId: "labelled",
        prospect: true,
        sensitive: true,
      });
      const titles = (viewer: Parameters<typeof AvalonSpaces.viewWithMeta>[2]) =>
        Effect.map(AvalonSpaces.viewWithMeta(who("rhea"), space, viewer), ({ view }) =>
          view.lists.find((one) => one.list === "clients")!.rows.map((row) => row.values.title),
        );
      assert.include(yield* titles(AVALON_OWNER_LEVEL), "Invented Labelled Prospect");
      assert.notInclude(
        yield* titles(keyedViewer(AVALON_OWNER_LEVEL)),
        "Invented Labelled Prospect",
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("T3: a shared view edits a deal only when everyone in it looks after it", () =>
    Effect.gen(function* () {
      yield* seed;
      const canEdit = (people: ReadonlyArray<string>) =>
        Effect.map(
          AvalonSpaces.viewWithMeta(who("zoya"), space, viewerOfPeople(people.map(id))),
          ({ view }) =>
            view.lists
              .find((one) => one.list === "deals")!
              .rows.filter((row) => row.can.edit)
              .map((row) => row.values.title)
              .sort(),
        );
      assert.deepStrictEqual(yield* canEdit(["zoya"]), [
        "Invented loyalty cards",
        "Invented studio site",
      ]);
      assert.deepStrictEqual(yield* canEdit(["zoya", "mira"]), []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("T4: a revision is parsed once and every view of it reuses that", () =>
    Effect.gen(function* () {
      yield* seed;
      assert.isTrue((yield* shape("rhea", { ops: [{ op: "name", name: "Invented Mine" }] })).ok);
      const one = yield* AvalonSpaces.view(who("rhea"), space);
      const two = yield* AvalonSpaces.view(who("rhea"), space);
      assert.strictEqual(one.body, two.body);
      // A new revision is parsed afresh.
      assert.isTrue((yield* shape("rhea", { ops: [{ op: "name", name: "Invented Again" }] })).ok);
      const three = yield* AvalonSpaces.view(who("rhea"), space);
      assert.notStrictEqual(three.body, two.body);
      assert.strictEqual(three.body.name, "Invented Again");
      // Undo lands on the earlier text, whole.
      assert.isTrue((yield* shape("rhea", { undo: true })).ok);
      assert.strictEqual((yield* AvalonSpaces.view(who("rhea"), space)).body.name, "Invented Mine");
    }).pipe(Effect.provide(layer)),
  );
});

describe("Prospects for a company with a fixed list of clients", () => {
  const space = { orgId, space: "prospects" } as const;
  // Invented: Rhea owns, Zoya sells (Clients on), Dev builds (no Clients); one plain client.
  const seedPlain = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Quarrystone', ${at})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
        ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, NULL),
        ('dev', ${orgId}, 'dev', 'Dev', ${at}, NULL)`;
    yield* scopesNamed(orgId);
    yield* sql`UPDATE avalon_people SET sees_clients = 1 WHERE person_id = 'zoya'`;
    yield* scopesNamed(orgId);
    return yield* Clients.createParty([owner], {
      orgId,
      name: "Invented Harbour Clinic",
      clientRequestId: "harbour",
    });
  });
  const listed = (name: string) =>
    AvalonSpaces.list(who(name), orgId).pipe(
      Effect.map(({ spaces }) => spaces.some((one) => one.id === "prospects")),
    );
  const docked = (name: string) =>
    AvalonSpaces.list(who(name), orgId).pipe(
      Effect.map(({ spaces }) => spaces.find((one) => one.id === "prospects")?.dock === true),
    );
  const reason = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.flip,
      Effect.map((error) => (isChatError(error) ? error.reason : String(error))),
    );

  it.effect(
    "lists Prospects out of the dock until the first prospect or deal, only to who sees Clients",
    () =>
      Effect.gen(function* () {
        const harbour = yield* seedPlain;
        // Empty, it is still listed to find and pin, but not docked; Dev, without Clients, gets none.
        for (const name of ["rhea", "zoya"]) {
          assert.isTrue(yield* listed(name), name);
          assert.isFalse(yield* docked(name), name);
        }
        assert.isFalse(yield* listed("dev"));
        assert.strictEqual(
          yield* reason(AvalonSpaces.view(who("dev"), { ...space, homeOnly: true })),
          "not_found",
        );
        assert.deepStrictEqual((yield* AvalonSpaces.view(who("dev"), space)).lists, []);
        assert.strictEqual(
          yield* reason(
            AvalonSpaces.setBar(who("dev"), {
              orgId,
              scope: "personal",
              rev: 0,
              tabs: ["space:prospects"],
            }),
          ),
          "invalid_state",
        );
        const pinned = yield* AvalonSpaces.setBar(who("rhea"), {
          orgId,
          scope: "personal",
          rev: 0,
          tabs: ["space:prospects"],
        });
        assert.deepStrictEqual(pinned.personal.tabs, ["space:prospects"]);
        // Their agent finds it too, out of the dock, to bring in when asked.
        const offered = (yield* AvalonSpaces.catalogue(who("zoya"), orgId)).spaces.find(
          (one) => one.id === "prospects",
        );
        assert.deepInclude(offered, { dock: false, rev: 0 });

        // The first prospect docks it for whoever can see it, and Clients leaves it out.
        const first = yield* Clients.createParty([owner], {
          orgId,
          name: "Invented Fernhill Bakery",
          clientRequestId: "fernhill",
          prospect: true,
        });
        assert.isTrue(yield* docked("rhea"));
        assert.isTrue(yield* docked("zoya"));
        assert.isFalse(yield* listed("dev"));
        const plain = yield* Clients.parties([owner], { orgId, withoutProspects: true });
        assert.deepStrictEqual(
          plain.parties.map((one) => one.key),
          [harbour.key],
        );
        const only = yield* Clients.parties([owner], { orgId, prospect: true });
        assert.deepStrictEqual(
          only.parties.map((one) => one.key),
          [first.key],
        );

        // Made a client, it takes Prospects with it; a deal alone brings it back.
        yield* Clients.updateParty([owner], {
          orgId,
          key: first.key,
          rev: first.rev,
          prospect: false,
        });
        assert.isFalse(yield* docked("rhea"));
        yield* Deals.create([owner], {
          orgId,
          party: harbour.key,
          title: "Invented clinic renewal",
          clientRequestId: "renewal",
        });
        assert.isTrue(yield* docked("rhea"));
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "an agent asked to bring Prospects in does, for that person only, and it stays the starter",
    () =>
      Effect.gen(function* () {
        yield* seedPlain;
        const done = yield* shape("zoya", { ops: [{ op: "dock", show: true }] });
        assert.isTrue(done.ok);
        assert.isTrue(yield* docked("zoya"));
        assert.isFalse(yield* docked("rhea"));
        const view = yield* AvalonSpaces.view(who("zoya"), space);
        assert.strictEqual(view.from, "starter");
        // A second ask changes nothing more.
        const again = yield* shape("zoya", { ops: [{ op: "dock", show: true }] });
        assert.deepInclude(again, { ok: true, receipt: "No change" });
        const out = yield* shape("zoya", { rev: view.rev, ops: [{ op: "dock", show: false }] });
        assert.deepInclude(out, {
          ok: true,
          receipt: "prospects show in Clients; the bottom bar is unchanged",
        });
        assert.isFalse(yield* docked("zoya"));
      }).pipe(Effect.provide(layer)),
  );
});

describe("the starter Prospects adds and closes deals the way Deals does", () => {
  const space = { orgId, space: "prospects" } as const;
  it.effect("offers New deal to whoever reads deals, and opens a deal as the whole deal", () =>
    Effect.gen(function* () {
      yield* seed;
      const view = yield* AvalonSpaces.view(who("zoya"), space);
      assert.include(view.can.add, "deals");
      const home = view.body.pages.find((page) => page.id === "home")!;
      const add = home.blocks.find((block) => block.id === "add");
      assert.deepStrictEqual(
        add?.type === "actions" ? add.items.map((item) => [item.id, item.list]) : [],
        [
          ["new-prospect", "clients"],
          ["new-deal", "deals"],
        ],
      );
      const deal = view.body.pages.find((page) => page.id === "deal")!;
      assert.deepStrictEqual(deal.blocks, [{ type: "slot", id: "deal-record", slot: "deal" }]);
      // The outline says nothing about a part the screens can't draw.
      const outline = avalonSpaceOutline(view, Date.parse(at));
      assert.isFalse(outline.warnings.some((line) => line.startsWith("[deal-record]")));
      // Dev reads no deals, so he is offered no deal to add.
      const dev = yield* AvalonSpaces.view(who("dev"), space);
      assert.notInclude(dev.can.add, "deals");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("moves a deal to Won or Lost only through Deals, as the person may", () =>
    Effect.gen(function* () {
      yield* seed;
      const deals = yield* Deals.deals(who("rhea"), { orgId });
      const zoyas = deals.deals.find((one) => one.title === "Invented studio site")!;
      const rheas = deals.deals.find((one) => one.title === "Invented bakery app")!;
      // Zoya looks after the studio site: she may mark it lost, with the reason Deals asks for.
      const lost = yield* Deals.move(who("zoya"), {
        orgId,
        key: zoyas.key,
        rev: zoyas.rev,
        to: { _tag: "lost", reason: "Invented: went with a cheaper studio" },
      });
      assert.strictEqual(lost.deal.state, "lost");
      // Not Rhea's: the same check refuses her.
      const refused = yield* Deals.move(who("zoya"), {
        orgId,
        key: rheas.key,
        rev: rheas.rev,
        to: { _tag: "won" },
      }).pipe(Effect.flip);
      assert.isTrue(isChatError(refused));
      // The space reads open deals, so the lost one leaves its pipeline.
      const view = yield* AvalonSpaces.view(who("zoya"), space);
      const open = view.lists.find((one) => one.list === "deals")!;
      assert.notInclude(
        open.rows.map((row) => row.key),
        zoyas.key,
      );
    }).pipe(Effect.provide(layer)),
  );
});

describe("Looked after by scopes deals and their visible prospects", () => {
  const space = { orgId, space: "prospects" } as const;
  const zoya = { _tag: "person" as const, personId: id("zoya") };
  const dealTitles = (view: {
    readonly lists: ReadonlyArray<{ list: string; rows: ReadonlyArray<AvalonSpaceRow> }>;
  }) =>
    view.lists
      .find((one) => one.list === "deals")!
      .rows.map((row) => row.values.title)
      .sort();

  it.effect("the view, its totals and its pages hold only that person's deals", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* Clients.createParty([owner], {
        orgId,
        name: "Elsewhere",
        prospect: true,
        clientRequestId: "unrelated",
      });
      yield* Clients.createParty(who("zoya"), {
        orgId,
        name: "No deals yet",
        prospect: true,
        clientRequestId: "own",
      });
      const all = yield* AvalonSpaces.view(who("rhea"), space);
      assert.deepStrictEqual(dealTitles(all), [
        "Invented bakery app",
        "Invented loyalty cards",
        "Invented studio site",
      ]);
      const narrowed = yield* AvalonSpaces.view(who("rhea"), { ...space, narrow: { owner: zoya } });
      assert.deepStrictEqual(dealTitles(narrowed), [
        "Invented loyalty cards",
        "Invented studio site",
      ]);
      // The same visible prospect can be in both people's views without changing owners.
      const pipeline = narrowed.summaries?.find((one) => one.id === "open-value");
      assert.deepStrictEqual(pipeline?.sums, [{ amount: 130_000, currency: "EUR" }]);
      assert.strictEqual(all.lists.find((one) => one.list === "clients")?.rows.length, 4);
      const prospects = narrowed.lists.find((one) => one.list === "clients")!.rows;
      assert.deepStrictEqual(prospects.map((row) => row.values.title).sort(), [
        "Invented Kestrel Yoga",
        "Invented Tidewater Bakery",
        "No deals yet",
      ]);
      assert.strictEqual(
        prospects.find((row) => row.values.title === "Invented Tidewater Bakery")?.values.owner,
        "person:rhea",
      );
      assert.strictEqual(narrowed.summaries?.find((one) => one.id === "prospect-count")?.count, 3);
      const people = yield* AvalonSpaces.rows(who("rhea"), {
        ...space,
        part: "prospects",
        narrow: { owner: zoya },
      });
      assert.strictEqual(people.total, 3);
      const search = (prospectSearch: string) =>
        AvalonSpaces.rows(who("rhea"), {
          ...space,
          part: "prospects",
          narrow: { owner: zoya },
          prospectSearch,
          limit: 1,
        });
      assert.strictEqual((yield* search("Elsewhere")).total, 0);
      assert.strictEqual((yield* search("DEALS")).rows[0]?.values.title, "No deals yet");
      assert.strictEqual((yield* search("invented")).total, 2);
      assert.strictEqual(people.stamp, narrowed.stamp);
      // A page of the pipeline narrowed the same way; the whole view is untouched by it after.
      const page = yield* AvalonSpaces.rows(who("rhea"), {
        ...space,
        part: "pipeline",
        narrow: { owner: zoya },
      });
      assert.strictEqual(page.total, 2);
      const again = yield* AvalonSpaces.view(who("rhea"), space);
      assert.deepStrictEqual(dealTitles(again), dealTitles(all));
      // Narrowing never widens: Dev reads no deals, narrowed or not.
      const dev = yield* AvalonSpaces.view(who("dev"), { ...space, narrow: { owner: zoya } });
      assert.isUndefined(dev.lists.find((one) => one.list === "deals"));
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a page read from one person's stamp, narrowed to another, is the other's rows, not an empty delta",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const rhea = { _tag: "person" as const, personId: id("rhea") };
        const theirs = yield* AvalonSpaces.rows(who("rhea"), {
          ...space,
          part: "pipeline",
          narrow: { owner: zoya },
        });
        // Same records, same moment: only the choice changed.
        const mine = yield* AvalonSpaces.rows(who("rhea"), {
          ...space,
          part: "pipeline",
          narrow: { owner: rhea },
          sinceSeq: theirs.seq,
          sinceStamp: theirs.stamp,
          window: 50,
        });
        assert.notStrictEqual(mine.stamp, theirs.stamp);
        assert.isUndefined(mine.delta);
        assert.deepStrictEqual(
          mine.rows.map((row) => row.values.title),
          ["Invented bakery app"],
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect("only someone in this company narrows anything; anyone else is refused first", () =>
    Effect.gen(function* () {
      yield* seed;
      for (const owner of [
        { _tag: "person" as const, personId: id("nobody-here") },
        { _tag: "agent" as const, agentId: AvalonAgentId.make("no-such-agent") },
      ]) {
        assert.deepInclude(
          yield* Effect.flip(AvalonSpaces.view(who("rhea"), { ...space, narrow: { owner } })),
          { reason: "invalid_state" },
        );
        assert.deepInclude(
          yield* Effect.flip(
            AvalonSpaces.rows(who("rhea"), { ...space, part: "pipeline", narrow: { owner } }),
          ),
          { reason: "invalid_state" },
        );
      }
      // Someone real with no deals narrows to none.
      const mira = yield* AvalonSpaces.view(who("rhea"), {
        ...space,
        narrow: { owner: { _tag: "person", personId: id("mira") } },
      });
      assert.deepStrictEqual(dealTitles(mira), []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "Deals' figures narrow with it only when asked, and the phone's read is unchanged",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const whole = yield* Deals.deals(who("rhea"), { orgId });
        assert.deepStrictEqual(whole.numbers?.open.values, [{ minor: 630_000, currency: "EUR" }]);
        // The list's own owner filter narrows the list, never its figures, as before.
        const listed = yield* Deals.deals(who("rhea"), { orgId, owner: zoya });
        assert.deepStrictEqual(listed.numbers?.open.values, [{ minor: 630_000, currency: "EUR" }]);
        assert.strictEqual(listed.deals.length, 2);
        // Figures only: no deals, every figure narrowed, sources left out.
        const figures = yield* Deals.deals(who("rhea"), { orgId, figuresOnly: true, owner: zoya });
        assert.deepStrictEqual(figures.deals, []);
        assert.strictEqual(figures.more, 0);
        assert.deepStrictEqual(figures.numbers?.open.values, [{ minor: 130_000, currency: "EUR" }]);
        assert.deepStrictEqual(
          figures.numbers?.people.map((one) => one.owner),
          [zoya],
        );
        assert.notProperty(figures.numbers ?? {}, "sources");
        assert.isDefined(figures.concerns);
        // A teammate narrowed to someone else: their week is not hers to count, so none is said.
        const rheaDeals = yield* Deals.deals(who("zoya"), {
          orgId,
          figuresOnly: true,
          owner: { _tag: "person", personId: id("rhea") },
        });
        assert.isDefined(rheaDeals.numbers);
        assert.notProperty(rheaDeals.numbers ?? {}, "week");
        // Her own, she keeps.
        const hers = yield* Deals.deals(who("zoya"), { orgId, figuresOnly: true, owner: zoya });
        assert.property(hers.numbers ?? {}, "week");
        // Nobody's deals: no figures at all.
        const nobody = yield* Deals.deals(who("rhea"), {
          orgId,
          figuresOnly: true,
          owner: { _tag: "person", personId: id("meera") },
        });
        assert.isUndefined(nobody.numbers);
        // A teammate narrowed to someone else gets no row of their own at zero.
        const zoyaSees = yield* Deals.deals(who("zoya"), {
          orgId,
          figuresOnly: true,
          owner: { _tag: "person", personId: id("rhea") },
        });
        assert.deepStrictEqual(zoyaSees.numbers?.people ?? [], []);
        // Without Money she still reads no value on Rhea's deal.
        assert.deepStrictEqual(zoyaSees.numbers?.open.values ?? [], []);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("the starter carries Looked after by, the figures and What we hear as slots", () =>
    Effect.gen(function* () {
      yield* seed;
      const view = yield* AvalonSpaces.view(who("zoya"), space);
      const home = view.body.pages.find((page) => page.id === "home")!;
      const slots = home.blocks.flatMap((block) =>
        block.type === "slot" ? [[block.id, block.slot]] : [],
      );
      assert.deepStrictEqual(slots, [
        ["deal-filters", "dealFilters"],
        ["closed-deals", "closedDeals"],
        ["deal-figures", "dealFigures"],
        ["what-we-hear", "dealConcerns"],
      ]);
      const outline = avalonSpaceOutline(view, Date.parse(at));
      assert.isFalse(
        outline.warnings.some((line) => /deal-filters|deal-figures|what-we-hear/.test(line)),
      );
      const catalogue = yield* AvalonSpaces.catalogue(who("zoya"), orgId);
      assert.includeMembers(
        catalogue.slots.map((one) => one.id),
        ["dealFilters", "dealFigures", "dealConcerns"],
      );
    }).pipe(Effect.provide(layer)),
  );
});

describe("team starter and personal layouts", () => {
  it.effect(
    "a named team space reads live records without copying private layouts or widening access",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES ('zoya-session', ${orgId}, 'zoya', 0)`;
        const space = "team-90abcdef12345678";
        const create = {
          orgId,
          space: "prospects",
          team: true as const,
          rev: 0,
          create: { id: space, name: "Wholesale" },
        };
        const view = (name: string) => AvalonSpaces.view(who(name), { orgId, space });
        yield* shape("rhea", { ops: [{ op: "name", name: "Personal leads" }] });
        yield* Effect.flip(AvalonSpaces.shape(caller("zoya"), create));
        assert.isTrue((yield* AvalonSpaces.shape(caller("rhea"), create)).ok);
        yield* Effect.flip(AvalonSpaces.shape(caller("rhea"), create));
        const added = yield* view("zoya");
        assert.strictEqual(added.body.name, "Wholesale");
        assert.deepStrictEqual(
          added.lists,
          (yield* AvalonSpaces.view(who("zoya"), { orgId, space: "prospects" })).lists,
        );
        assert.isFalse(
          (yield* AvalonSpaces.list(who("dev"), orgId)).spaces.some((item) => item.id === space),
        );
        const picked = yield* AvalonSpaces.setBar(who("rhea"), {
          orgId,
          scope: "team",
          rev: 0,
          tabs: ["space:" + space],
        });
        assert.deepStrictEqual(picked.team.tabs, ["space:" + space]);
        const team = { orgId, space, team: true as const };
        yield* AvalonSpaces.shape(caller("rhea"), {
          ...team,
          rev: 1,
          editor: { rev: 0, personId: id("zoya"), grant: true },
        });
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("zoya"), {
            ...team,
            rev: 1,
            ops: [{ op: "name", name: "Shops" }],
          })).ok,
        );
        assert.strictEqual((yield* view("rhea")).body.name, "Shops");
        yield* sql`UPDATE avalon_session_bindings SET revoked_at=1 WHERE session_id='zoya-session'`;
        assert.isFalse((yield* view("zoya")).team?.edit);
        yield* Effect.flip(AvalonSpaces.shape(caller("zoya"), { ...team, rev: 2, undo: true }));
        yield* Effect.flip(AvalonSpaces.shape(caller("zoya"), { ...team, rev: 2, archive: true }));
        yield* AvalonSpaces.shape(caller("rhea"), {
          ...team,
          rev: 2,
          field: { _tag: "add", list: "clients", kind: "step", label: "Review" },
        });
        const beforeArchive = yield* view("rhea");
        const field = beforeArchive.team!.fields![0]!;
        const { key, rev } = beforeArchive.lists.find((one) => one.list === "clients")!.rows[0]!;
        yield* AvalonSpaces.shape(caller("rhea"), { ...team, rev: 3, archive: true });
        yield* Effect.flip(
          AvalonSpaces.change(caller("rhea"), {
            orgId,
            space,
            change: { _tag: "edit", list: "clients", key, rev, values: { [field.name]: "Done" } },
          }),
        );
        const deal = beforeArchive.lists.find((one) => one.list === "deals")!.rows[0]!;
        const writes = Effect.forEach(
          [
            { _tag: "edit", list: "clients", key, rev, values: { title: "New name" } },
            {
              _tag: "edit",
              list: "deals",
              key: deal.key,
              rev: deal.rev,
              values: { stage: "in-talks" },
            },
          ] as const,
          (change) =>
            AvalonSpaces.change(caller("rhea"), { orgId, space, change }).pipe(
              Effect.match({
                onSuccess: () => "saved",
                onFailure: (error) => (isChatError(error) ? error.reason : "unexpected"),
              }),
            ),
        );
        assert.deepStrictEqual(yield* writes, ["not_allowed", "not_allowed"]);
        yield* Effect.flip(view("zoya"));
        assert.deepStrictEqual((yield* AvalonSpaces.list(who("zoya"), orgId)).bar.team.tabs, []);
        const changedBar = yield* AvalonSpaces.setBar(who("rhea"), {
          orgId,
          scope: "team",
          rev: picked.team.rev,
          tabs: ["tasks"],
        });
        assert.deepStrictEqual(changedBar.team.tabs, ["tasks"]);
        yield* AvalonSpaces.shape(caller("rhea"), { ...team, rev: 4, archive: false });
        assert.deepStrictEqual((yield* AvalonSpaces.list(who("zoya"), orgId)).bar.team.tabs, [
          "tasks",
          "space:" + space,
        ]);
        assert.deepStrictEqual(yield* writes, ["saved", "saved"]);
        assert.strictEqual((yield* view("zoya")).body.name, "Shops");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "only an owner delegates; editor changes never overwrite a personal layout or widen record access",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const view = (name: string) => AvalonSpaces.view(who(name), { orgId, space: "prospects" });
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES ('zoya-session', ${orgId}, 'zoya', 0)`;
        const rename = (name: string) => [{ op: "name" as const, name }];
        const team = { team: true as const, rev: 0 };
        const edit = { ...team, ops: rename("New business") };
        const reason = (error: unknown) => (isChatError(error) ? error.reason : "unexpected");
        const grant = { ...team, editor: { rev: 0, personId: id("zoya"), grant: true } };
        assert.strictEqual(reason(yield* Effect.flip(shape("zoya", edit))), "not_allowed");
        assert.isTrue((yield* shape("rhea", grant)).ok);
        assert.isTrue((yield* view("zoya")).team?.edit);
        assert.isUndefined((yield* view("zoya")).team?.editors);
        assert.isTrue(
          (yield* shape("rhea", {
            ...team,
            editor: { rev: 1, personId: id("zoya"), grant: false },
          })).ok,
        );
        const retry = yield* shape("rhea", grant);
        assert.isFalse(retry.ok);
        if (!retry.ok) assert.strictEqual(retry.errors[0]?.code, "stale");
        assert.isFalse((yield* view("zoya")).team?.edit);
        assert.strictEqual((yield* view("rhea")).team?.editorRev, 2);
        assert.isTrue(
          (yield* shape("rhea", {
            ...team,
            editor: { ...grant.editor, rev: 2 },
          })).ok,
        );
        assert.strictEqual(
          reason(
            yield* Effect.flip(
              shape("zoya", { ...team, editor: { rev: 0, personId: id("dev"), grant: true } }),
            ),
          ),
          "not_allowed",
        );
        assert.isTrue((yield* shape("mira", { ops: rename("My leads") })).ok);
        const before = yield* view("dev");
        assert.isTrue((yield* shape("zoya", edit)).ok);
        assert.strictEqual((yield* view("rhea")).body.name, "New business");
        assert.strictEqual((yield* view("mira")).body.name, "My leads");
        assert.deepStrictEqual((yield* view("dev")).lists, before.lists);
        assert.isFalse((yield* shape("rhea", edit)).ok);
        assert.isTrue((yield* shape("mira", { restore: 0 })).ok);
        assert.strictEqual((yield* view("mira")).body.name, "New business");
        assert.isTrue(
          (yield* shape("rhea", {
            team: true,
            rev: 1,
            editor: { rev: 3, personId: id("zoya"), grant: false },
          })).ok,
        );
        assert.strictEqual(
          reason(yield* Effect.flip(shape("zoya", { team: true, rev: 1, undo: true }))),
          "not_allowed",
        );
        assert.isTrue((yield* shape("rhea", { team: true, rev: 1, undo: true })).ok);
        assert.strictEqual((yield* view("mira")).body.name, "Prospects");
      }).pipe(Effect.provide(layer)),
  );
});

it.effect(
  "Tasks reads the same work record through the viewer’s live scope, not a Space copy",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const task = yield* Work.create([owner], {
        orgId,
        clientRequestId: "secret",
        title: "A private task",
      });
      const input = { orgId, space: "tasks" };
      const page = yield* AvalonSpaces.view(who("rhea"), input);
      assert.strictEqual(page.lists[0]?.rows[0]?.key, task.key);
      assert.strictEqual(page.lists[0]?.rows[0]?.rev, task.rev);
      assert.isFalse(
        (yield* AvalonSpaces.rows(who("dev"), { ...input, part: "entries" })).rows.some(
          (row) => row.key === task.key,
        ),
      );
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("rhea"), {
          ...input,
          ops: [{ op: "set", part: "entries", props: { layout: "table" } }],
        })).ok,
      );
      assert.strictEqual(
        (yield* AvalonSpaces.view(who("rhea"), input)).lists[0]?.rows[0]?.key,
        task.key,
      );
      assert.strictEqual((yield* AvalonSpaces.view(who("dev"), input)).from, "starter");
      const listed = (name: string) =>
        Effect.map(AvalonSpaces.list(who(name), orgId), ({ spaces }) =>
          spaces.find((item) => item.id === input.space),
        );
      assert.isTrue((yield* listed("rhea"))?.customized);
      assert.isUndefined((yield* listed("dev"))?.customized);
      const team = { ...input, team: true as const };
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("rhea"), {
          ...team,
          rev: 0,
          ops: [{ op: "name", name: "Team work" }],
        })).ok,
      );
      assert.isTrue((yield* listed("dev"))?.customized);
      assert.strictEqual((yield* listed("dev"))?.name, "Team work");
      assert.strictEqual((yield* listed("rhea"))?.name, "Tasks");
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("rhea"), { ...team, rev: 1, undo: true })).ok,
      );
      assert.isUndefined((yield* listed("dev"))?.customized);
      assert.isTrue((yield* listed("rhea"))?.customized);
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("rhea"), {
          ...team,
          rev: 2,
          field: { _tag: "add", list: "work", kind: "step", label: "Check proof" },
        })).ok,
      );
      const withStep = yield* listed("dev");
      assert.isUndefined(withStep?.customized);
      assert.deepStrictEqual(withStep?.fieldPages, [{ list: "work", page: "entry" }]);
      const hidden = yield* AvalonSpaces.shape(caller("rhea"), {
        ...team,
        rev: 3,
        ops: [
          { op: "add", into: "entry", part: { type: "container", id: "group", blocks: [] } },
          { op: "move", part: "details", into: "group" },
          { op: "set", part: "group", props: { hidden: true } },
        ],
      });
      assert.isTrue(hidden.ok);
      // Both clients subscribe to the first field page advertised for a record.
      assert.isUndefined((yield* listed("dev"))?.fieldPages);
      assert.deepStrictEqual((yield* listed("rhea"))?.fieldPages, withStep?.fieldPages);
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("rhea"), {
          ...team,
          rev: hidden.rev,
          ops: [{ op: "set", part: "group", props: { hidden: false } }],
        })).ok,
      );
      assert.deepStrictEqual((yield* listed("dev"))?.fieldPages, withStep?.fieldPages);

      assert.isTrue((yield* listed("rhea"))?.customized);
    }).pipe(Effect.provide(layer)),
);

it.effect("hidden groups keep editable fields but do not stream their records", () =>
  Effect.gen(function* () {
    yield* seed;
    const task = yield* Work.create([owner], {
      orgId,
      clientRequestId: "quiet",
      title: "Invented private work",
    });
    const added = yield* shape("rhea", {
      rev: 0,
      ops: [
        {
          op: "add",
          into: "home",
          part: {
            type: "container",
            id: "group",
            blocks: [
              {
                type: "list",
                id: "jobs",
                layout: "rows",
                source: { list: "work" },
                columns: ["title"],
              },
            ],
          },
        },
      ],
    });
    assert.isTrue(added.ok);
    const read = () => AvalonSpaces.view([owner], { orgId, space: "prospects", homeOnly: true });
    const jobs = (view: AvalonSpaceView) => view.lists.find((one) => one.list === "work")!;
    const visible = yield* read();
    assert.strictEqual(jobs(visible).rows[0]?.key, task.key);
    const hidden = yield* shape("rhea", {
      rev: added.rev,
      ops: [{ op: "set", part: "group", props: { hidden: true } }],
    });
    assert.isTrue(hidden.ok);
    const quiet = yield* read();
    assert.deepStrictEqual(jobs(quiet).fields, jobs(visible).fields);
    assert.deepStrictEqual(jobs(quiet).rows, []);
    assert.strictEqual(jobs(quiet).more, 0);
    assert.isUndefined(jobs(quiet).total);
    assert.notInclude(JSON.stringify(quiet), "Invented private work");
    assert.deepStrictEqual(
      quiet.lists.filter((one) => one.list !== "work"),
      visible.lists.filter((one) => one.list !== "work"),
    );
    assert.isTrue((yield* shape("rhea", { rev: hidden.rev, undo: true })).ok);
    assert.deepStrictEqual(jobs(yield* read()), jobs(visible));
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "pages the open Tasks starter, includes a later record by key and refreshes the whole requested prefix",
  () =>
    Effect.gen(function* () {
      yield* seed;
      yield* Work.create([owner], { orgId, clientRequestId: "work", title: "First" });
      const sql = yield* SqlClient.SqlClient;
      yield* sql`WITH RECURSIVE many(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM many WHERE n<5000)
    INSERT INTO avalon_records (org_id,record_id,register_id,key,title,state,owner_kind,owner_id,side,category,sensitive,confirmed,notes,fields_json,rev,created_by_kind,created_by_id,origin_key,created_at,updated_at)
    SELECT ${orgId}, 'work-'||n, 'work', 'W-'||(n+1),'Example '||n,CASE WHEN n%2=0 THEN 'done' ELSE 'open' END,
      'person','rhea','ours','task',0,1,'','{}',1,'person','rhea','example-'||n,n,n FROM many`;
      yield* sql`UPDATE avalon_records SET notes='Confirm the appointment before sending.', urgent=1, steps_json='[{"title":"Verify time","done":true}]' WHERE org_id=${orgId} AND key='W-2'`;
      const input = { orgId, space: "tasks", part: "entries" };
      const view = yield* AvalonSpaces.view([owner], {
        ...input,
        openPage: "entry",
        openKey: "W-2",
      });
      assert.lengthOf(view.lists[0]!.rows, 50);
      assert.strictEqual(view.lists[0]?.total, 2501);
      assert.strictEqual(view.summaries?.[0]?.count, 2501);
      assert.strictEqual(view.opened?.[0]?.row.key, "W-2");
      assert.strictEqual(view.opened?.[0]?.brief, "Confirm the appointment before sending.");
      assert.isTrue(view.opened?.[0]?.urgent);
      assert.deepStrictEqual(view.opened?.[0]?.checklist, [{ title: "Verify time", done: true }]);
      assert.isFalse(JSON.stringify(view.lists).includes("Verify time"));
      assert.isFalse(JSON.stringify(view.lists).includes("Confirm the appointment"));
      assert.isUndefined(
        (yield* AvalonSpaces.view(who("dev"), { ...input, openPage: "entry", openKey: "W-2" }))
          .opened?.[0],
      );
      const two = yield* AvalonSpaces.rows([owner], { ...input, cursor: "o:50" });
      assert.strictEqual(two.nextCursor, "o:100");
      const refresh = yield* AvalonSpaces.rows([owner], {
        ...input,
        sinceSeq: two.seq,
        window: 100,
        limit: 50,
      });
      assert.deepStrictEqual(refresh.rows, [...view.lists[0]!.rows, ...two.rows]);
      yield* AvalonSpaces.shape(caller("rhea"), {
        ...input,
        ops: [{ op: "set", part: "entries", props: { layout: "table" } }],
      });
      const personal = yield* AvalonSpaces.view([owner], input);
      assert.equal(personal.from, "mine");
      assert.strictEqual(personal.lists[0]?.total, 2501);
      assert.deepStrictEqual(
        (yield* AvalonSpaces.rows([owner], { ...input, cursor: "o:50" })).rows,
        two.rows,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("task records and boards use the holder's Work permissions, revision and audit", () =>
  Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES ('dev-session', ${orgId}, 'dev', 0), ('zoya-session', ${orgId}, 'zoya', 0)`;
    const task = yield* Work.create([owner], {
      orgId,
      title: "Initial draft",
      clientRequestId: "proof",
      owner: { _tag: "person", personId: id("dev") },
      alsoOn: [{ _tag: "person", personId: id("zoya") }],
    });
    const space = { orgId, space: "tasks" };
    const view = (name: string) =>
      AvalonSpaces.view(who(name), space).pipe(
        Effect.map((result) => result.lists.find((list) => list.list === "work")!),
      );
    const source = yield* view("dev");
    assert.sameMembers(
      source.fields.filter((f) => f.writes).map((f) => f.name),
      ["title", "state"],
    );
    assert.isTrue(source.rows.find((row) => row.key === task.key)?.can.edit);
    assert.isFalse((yield* view("zoya")).rows.find((row) => row.key === task.key)?.can.edit);
    const edit = (name: string, rev: number, values: Record<string, string>) =>
      AvalonSpaces.change(caller(name), {
        ...space,
        change: { _tag: "edit", list: "work", key: task.key, rev, values },
      });
    yield* Effect.flip(edit("zoya", task.rev, { state: "done" }));
    yield* Effect.flip(edit("dev", task.rev, { state: "dropped" }));
    yield* Effect.flip(edit("dev", task.rev, { title: "Spoof", owner: "person:zoya" }));
    yield* Effect.flip(
      edit("dev", task.rev, { state: "done" }).pipe(Effect.provideService(CodingAgentCall, "key")),
    );
    const renamed = yield* edit("dev", task.rev, { title: "Review proof" });
    yield* Effect.flip(edit("dev", task.rev, { state: "done" }));
    const done = yield* edit("dev", renamed.rev, { state: "done" });
    const back = yield* edit("dev", done.rev, { state: "open" });
    assert.strictEqual(back.rev, task.rev + 3);
    assert.strictEqual(
      (yield* view("dev")).rows.find((row) => row.key === task.key)?.values.title,
      "Review proof",
    );
    const successes = yield* sql`SELECT actor_id FROM avalon_operations
      WHERE org_id = ${orgId} AND operation = 'work.update' AND status = 'ok'`;
    assert.deepStrictEqual(
      successes.map((row) => row.actor_id),
      ["dev", "dev", "dev"],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a team field uses the existing record revision and survives retire, restore and a personal layout",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const space = { orgId, space: "tasks" };
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES ('dev-session', ${orgId}, 'dev', 0), ('zoya-session', ${orgId}, 'zoya', 0)`;
      const task = yield* Work.create([owner], {
        orgId,
        title: "Proof",
        clientRequestId: "proof",
        owner: { _tag: "person", personId: id("dev") },
        alsoOn: [{ _tag: "person", personId: id("zoya") }],
      });
      const view = () => AvalonSpaces.view([owner], space);
      const team = { ...space, team: true as const, rev: 0 };
      const add = {
        ...team,
        field: {
          _tag: "add" as const,
          list: "work" as const,
          kind: "choice" as const,
          label: "Print finish",
          choices: ["Matte", "Gloss"],
        },
      };
      yield* Effect.flip(AvalonSpaces.shape(caller("zoya"), add));
      yield* AvalonSpaces.shape(caller("rhea"), {
        ...team,
        editor: { rev: 0, personId: id("zoya"), grant: true },
      });
      yield* AvalonSpaces.shape(caller("rhea"), {
        ...space,
        ops: [{ op: "name", name: "My view" }],
      });
      assert.isTrue((yield* AvalonSpaces.shape(caller("zoya"), add)).ok);
      const before = yield* view();
      assert.strictEqual(before.body.name, "My view");
      const field = before.team!.fields![0]!;
      const assigned = yield* AvalonSpaces.view(who("dev"), space);
      assert.isFalse(assigned.team!.edit);
      assert.isTrue(assigned.lists[0]!.rows[0]!.can.edit);
      assert.isTrue(assigned.lists[0]!.fields.find((one) => one.name === field.name)?.writes);
      assert.isFalse((yield* AvalonSpaces.view(who("zoya"), space)).lists[0]!.rows[0]!.can.edit);
      const write = (name: string, value: string, rev = task.rev, actor = "rhea") =>
        AvalonSpaces.change(caller(actor), {
          ...space,
          change: { _tag: "edit", list: "work", key: task.key, rev, values: { [name]: value } },
        });
      yield* Effect.flip(write(field.name, "Other", task.rev, "dev"));
      yield* Effect.flip(write(field.name, "Gloss", task.rev, "zoya"));
      yield* Effect.flip(write(field.name, "Gloss", task.rev, "mira"));
      yield* Effect.flip(
        write(field.name, "Gloss", task.rev, "dev").pipe(
          Effect.provideService(CodingAgentCall, "dev-key"),
        ),
      );
      yield* Effect.flip(write("xSpace00000000000000", "Gloss"));
      const changed = yield* write(field.name, "Gloss", task.rev, "dev");
      assert.strictEqual(changed.rev, task.rev + 1);
      yield* Effect.flip(write(field.name, "Matte"));
      const entry = () => view().pipe(Effect.map((result) => result.lists[0]!.rows[0]!));
      assert.strictEqual((yield* entry()).values[field.name], "Gloss");
      const rollback = (rev: number, action: { undo: true } | { restore: 0 }) =>
        AvalonSpaces.shape(caller("rhea"), { ...team, rev, ...action });
      for (const [rev, action] of [
        [1, { undo: true }],
        [3, { restore: 0 }],
      ] as const) {
        assert.isTrue((yield* rollback(rev, action)).ok);
        assert.isUndefined((yield* entry()).values[field.name]);
        assert.deepInclude((yield* view()).team!.fields![0]!, { name: field.name, retired: true });
        assert.isFalse((yield* AvalonSpaces.shape(caller("rhea"), { ...add, rev: rev + 1 })).ok);
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            ...team,
            rev: rev + 1,
            field: { _tag: "retire", name: field.name, retired: false },
          })).ok,
        );
        assert.strictEqual((yield* entry()).values[field.name], "Gloss");
      }
      const retire = {
        ...team,
        rev: 5,
        field: { _tag: "retire" as const, name: field.name, retired: true },
      };
      assert.isTrue((yield* AvalonSpaces.shape(caller("zoya"), retire)).ok);
      assert.isUndefined((yield* entry()).values[field.name]);
      yield* Effect.flip(write(field.name, "Matte", changed.rev));
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("rhea"), { ...team, rev: 6, undo: true })).ok,
      );
      assert.strictEqual((yield* entry()).values[field.name], "Gloss");
      const step = yield* AvalonSpaces.shape(caller("rhea"), {
        ...team,
        rev: 7,
        field: { _tag: "add", list: "work", kind: "step", label: "Check proof" },
      });
      assert.isTrue(step.ok);
      const stepName = (yield* view()).team!.fields![1]!.name;
      const done = yield* write(stepName, "Done", changed.rev, "dev");
      assert.strictEqual((yield* entry()).values[stepName], "Done");
      assert.strictEqual((yield* entry()).values.state, "open");
      yield* sql`UPDATE avalon_session_bindings SET revoked_at = 1 WHERE session_id = 'dev-session'`;
      yield* Effect.flip(write(stepName, "To do", done.rev, "dev"));
      yield* write(stepName, "To do", done.rev);
      assert.strictEqual((yield* entry()).values[stepName], "To do");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "space steps follow CRM keepers and project leads, never a reader or an issued invoice",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES ('mira-session', ${orgId}, 'mira', 0), ('zoya-session', ${orgId}, 'zoya', 0)`;
      const lead = { _tag: "person" as const, personId: id("mira") };
      yield* Clients.createParty([owner], {
        orgId,
        name: "Invented Summit",
        owner: lead,
        clientRequestId: "summit",
      });
      const project = yield* Clients.createProject([owner], {
        orgId,
        name: "Invented Route",
        notes: "Lead-only estimate",
        owner: lead,
        clientRequestId: "route",
      });
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
        VALUES (${orgId}, 'invoices', 'Invoices', 'INV', 0, 0, ${JSON.stringify(presetDefinition("invoices", "EUR"))})`;
      const records = yield* AvalonRecords.AvalonRecords;
      for (const state of ["open", "waiting"] as const) {
        yield* records.create(orgId, Work.ownerWriter(owner), {
          list: "invoices",
          originKey: state,
          title: state,
          state,
          owner: { _tag: "person", personId: id("rhea") },
          projectId: project.recordId,
          amount: { minor: 20000, currency: "EUR" },
        });
      }
      for (const [space, list, title, holder, other] of [
        ["clients", "clients", "Invented Summit", "mira", "zoya"],
        ["prospects", "deals", "Invented studio site", "zoya", "mira"],
        ["projects", "projects", "Invented Route", "mira", "zoya"],
        ["money", "invoices", "open", "mira", "zoya"],
      ] as const) {
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space,
            team: true,
            rev: 0,
            field: { _tag: "add", list, kind: "step", label: "Check spelling" },
          })).ok,
        );
        const view = yield* AvalonSpaces.view(who(holder), { orgId, space });
        const name = view.team!.fields![0]!.name;
        const source = view.lists.find((one) => one.list === list)!;
        const row = source.rows.find((one) => one.values.title === title)!;
        assert.isTrue(source.fields.find((one) => one.name === name)?.writes, list);
        assert.isTrue(row.can.edit, list);
        const tick = (person: string, { key, rev }: AvalonSpaceRow) =>
          AvalonSpaces.change(caller(person), {
            orgId,
            space,
            change: { _tag: "edit", list, key, rev, values: { [name]: "Done" } },
          });
        yield* Effect.flip(tick(other, row));
        assert.strictEqual((yield* tick(holder, row)).rev, row.rev + 1);
        yield* sql`UPDATE avalon_session_bindings SET revoked_at=1 WHERE person_id=${holder} AND org_id=${orgId}`;
        yield* Effect.flip(tick(holder, { ...row, rev: row.rev + 1 }));
        if (list === "projects") {
          const again = yield* AvalonSpaces.view(who(holder), { orgId, space });
          const project = again.lists.flatMap((one) => one.rows).find((one) => one.key === row.key);
          assert.isFalse(project?.can.edit);
        }
        yield* sql`UPDATE avalon_session_bindings SET revoked_at=NULL WHERE person_id=${holder} AND org_id=${orgId}`;
        if (list === "projects") {
          const input = { orgId, space, openPage: "entry", openKey: row.key };
          assert.strictEqual(
            (yield* AvalonSpaces.view(who(holder), input)).opened?.[0]?.brief,
            "Lead-only estimate",
          );
          assert.isUndefined((yield* AvalonSpaces.view(who(other), input)).opened?.[0]?.brief);
        }
        if (list === "invoices") {
          const issued = source.rows.find((one) => one.values.title === "waiting")!;
          const opened = (key: string) =>
            AvalonSpaces.view(who(holder), { orgId, space, openPage: "entry", openKey: key });
          const detail = (yield* opened(issued.key)).opened?.[0];
          assert.strictEqual(detail?.project, "Invented Route");
          assert.deepStrictEqual(detail?.balance, { minor: 20000, currency: "EUR" });
          assert.isUndefined((yield* opened(row.key)).opened?.[0]?.balance);
          assert.isFalse(issued.can.edit);
          yield* Effect.flip(tick(holder, issued));
        }
      }
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "opened work records gate parent client, project and milestone titles on access, lead role and the Clients section",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const person = (name: string) => ({ _tag: "person" as const, personId: id(name) });
      const harbor = yield* Clients.createParty([owner], {
        orgId,
        name: "Invented Harbor Co",
        clientRequestId: "harbor-co",
      });
      const cedar = yield* Clients.createParty([owner], {
        orgId,
        name: "Invented Cedar Labs",
        clientRequestId: "cedar-labs",
      });
      const privateClient = yield* Clients.createParty([owner], {
        orgId,
        name: "Invented Private Client",
        sensitive: true,
        clientRequestId: "private-client",
      });
      const ledProject = yield* Clients.createProject([owner], {
        orgId,
        name: "Invented Harbor Build",
        party: harbor.key,
        owner: person("dev"),
        members: [person("zoya")],
        clientRequestId: "harbor-build",
      });
      const sideProject = yield* Clients.createProject([owner], {
        orgId,
        name: "Invented Side Project",
        party: harbor.key,
        owner: person("rhea"),
        members: [person("dev")],
        clientRequestId: "side-project",
      });
      const cedarProject = yield* Clients.createProject([owner], {
        orgId,
        name: "Invented Cedar Audit",
        party: cedar.key,
        owner: person("rhea"),
        members: [person("dev")],
        clientRequestId: "cedar-audit",
      });
      const sensitiveLedProject = yield* Clients.createProject([owner], {
        orgId,
        name: "Invented Stealth Build",
        party: harbor.key,
        owner: person("dev"),
        sensitive: true,
        clientRequestId: "stealth-build",
      });
      const records = yield* AvalonRecords.AvalonRecords;
      const phaseOne = yield* Work.create([owner], {
        orgId,
        list: "milestones",
        title: "Invented Phase One",
        project: ledProject.key,
        clientRequestId: "phase-one",
      });
      const secretPhase = (yield* records.create(orgId, Work.ownerWriter(owner), {
        list: "milestones",
        originKey: "secret-phase",
        title: "Invented Secret Phase",
        owner: person("rhea"),
        projectId: ledProject.recordId,
        sensitive: true,
      })).row;
      const sideMilestone = yield* Work.create([owner], {
        orgId,
        list: "milestones",
        title: "Invented Side Milestone",
        project: sideProject.key,
        clientRequestId: "side-milestone",
      });
      const stealthMilestone = (yield* records.create(orgId, Work.ownerWriter(owner), {
        list: "milestones",
        originKey: "stealth-milestone",
        title: "Invented Stealth Milestone",
        owner: person("rhea"),
        projectId: sensitiveLedProject.recordId,
      })).row;
      const stealthTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
        originKey: "stealth-task",
        title: "Prepare stealth build",
        projectId: sensitiveLedProject.recordId,
        owner: person("dev"),
        fields: { milestone: stealthMilestone.key },
      })).row;
      const ledTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
        originKey: "led-task",
        title: "Ship phase one",
        notes: "Check harbour specs",
        partyId: harbor.recordId,
        projectId: ledProject.recordId,
        owner: person("zoya"),
        fields: { milestone: phaseOne.key },
      })).row;
      const secretMilestoneTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
        originKey: "secret-milestone-task",
        title: "Private phase check",
        partyId: harbor.recordId,
        projectId: ledProject.recordId,
        owner: person("dev"),
        fields: { milestone: secretPhase.key },
      })).row;
      const memberPlainTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
        originKey: "member-plain-task",
        title: "Build side module",
        partyId: harbor.recordId,
        projectId: sideProject.recordId,
        owner: person("dev"),
        fields: { milestone: sideMilestone.key },
      })).row;
      const outsideTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
        originKey: "outside-task",
        title: "Review side copy",
        partyId: harbor.recordId,
        projectId: sideProject.recordId,
        owner: person("mira"),
        fields: { milestone: sideMilestone.key },
      })).row;
      const sensitivePartyTask = yield* Work.create([owner], {
        orgId,
        title: "Prepare confidential brief",
        party: privateClient.key,
        owner: person("zoya"),
        clientRequestId: "sensitive-party-task",
      });
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
        VALUES (${orgId}, 'invoices', 'Invoices', 'INV', 0, 0, ${JSON.stringify(presetDefinition("invoices", "EUR"))})`;
      const invoice = (yield* records.create(orgId, Work.ownerWriter(owner), {
        list: "invoices",
        originKey: "harbor-inv",
        title: "Harbor invoice",
        state: "waiting",
        team: true,
        owner: person("rhea"),
        partyId: harbor.recordId,
        projectId: ledProject.recordId,
        amount: { minor: 45_000, currency: "EUR" },
      })).row;

      const openIn = (name: string, space: "tasks" | "projects" | "money", key: string) =>
        Effect.map(
          AvalonSpaces.view(who(name), { orgId, space, openPage: "entry", openKey: key }),
          (view) => view.opened?.[0],
        );

      // Owner sees full parent and milestone detail on a task.
      const ownerLed = yield* openIn("rhea", "tasks", ledTask.key);
      assert.strictEqual(ownerLed?.brief, "Check harbour specs");
      assert.strictEqual(ownerLed?.project, "Invented Harbor Build");
      assert.strictEqual(ownerLed?.party, "Invented Harbor Co");
      assert.strictEqual(ownerLed?.milestone, "Invented Phase One");

      // Its lead without the Clients switch sees the project and its unlabelled milestone, no client.
      const leadView = yield* openIn("dev", "tasks", ledTask.key);
      assert.strictEqual(leadView?.project, "Invented Harbor Build");
      assert.isUndefined(leadView?.party);
      assert.strictEqual(leadView?.milestone, "Invented Phase One");

      // Project lead never sees a sensitive milestone on their led project.
      const leadSecretMs = yield* openIn("dev", "tasks", secretMilestoneTask.key);
      assert.strictEqual(leadSecretMs?.project, "Invented Harbor Build");
      assert.isUndefined(leadSecretMs?.party);
      assert.isUndefined(leadSecretMs?.milestone);
      assert.strictEqual(
        (yield* openIn("rhea", "tasks", secretMilestoneTask.key))?.milestone,
        "Invented Secret Phase",
      );

      // Leading is a label: anyone on a project, a task holder included, reads it as its lead does,
      // with its unlabelled milestone; its client by name only with their own Clients switch.
      for (const [name, key, project, party, milestone] of [
        ["zoya", ledTask.key, "Invented Harbor Build", "Invented Harbor Co", "Invented Phase One"],
        ["dev", memberPlainTask.key, "Invented Side Project", undefined, "Invented Side Milestone"],
        [
          "mira",
          outsideTask.key,
          "Invented Side Project",
          "Invented Harbor Co",
          "Invented Side Milestone",
        ],
      ] as const) {
        const opened = yield* openIn(name, "tasks", key);
        assert.deepStrictEqual(
          [opened?.project, opened?.party, opened?.milestone],
          [project, party, milestone],
          name,
        );
      }

      // Sensitive client never surfaces to a teammate with Clients switch.
      assert.isUndefined((yield* openIn("zoya", "tasks", sensitivePartyTask.key))?.party);
      assert.strictEqual(
        (yield* openIn("rhea", "tasks", sensitivePartyTask.key))?.party,
        "Invented Private Client",
      );

      // Sensitive project hides both project and milestone even from its lead.
      const leadStealth = yield* openIn("dev", "tasks", stealthTask.key);
      assert.isUndefined(leadStealth?.project);
      assert.isUndefined(leadStealth?.milestone);
      const ownerStealth = yield* openIn("rhea", "tasks", stealthTask.key);
      assert.strictEqual(ownerStealth?.project, "Invented Stealth Build");
      assert.strictEqual(ownerStealth?.milestone, "Invented Stealth Milestone");

      // The Projects space is Clients': without the switch it is no space of Dev's, lead or not.
      for (const project of [ledProject.key, cedarProject.key])
        assert.include(yield* Effect.flip(openIn("dev", "projects", project)), {
          reason: "not_found",
        });
      assert.strictEqual(
        (yield* openIn("rhea", "projects", cedarProject.key))?.party,
        "Invented Cedar Labs",
      );

      // Invoice parent titles follow viewer access.
      const ownerInvoice = yield* openIn("rhea", "money", invoice.key);
      assert.strictEqual(ownerInvoice?.project, "Invented Harbor Build");
      assert.strictEqual(ownerInvoice?.party, "Invented Harbor Co");
      assert.deepStrictEqual(ownerInvoice?.balance, { minor: 45_000, currency: "EUR" });

      yield* sql`UPDATE avalon_people SET sees_clients = 0 WHERE org_id = ${orgId} AND person_id = 'mira'`;
      yield* scopesNamed(orgId);
      // Mira holds a task in the side project, but without Clients reads no client, and never this
      // invoice's project, which she isn't on.
      const moneyOnlyInvoice = yield* openIn("mira", "money", invoice.key);
      assert.isUndefined(moneyOnlyInvoice?.project);
      assert.isUndefined(moneyOnlyInvoice?.party);
      assert.deepStrictEqual(moneyOnlyInvoice?.balance, { minor: 45_000, currency: "EUR" });

      // With Clients section switched off, no task or invoice surfaces project, party or milestone (even to owners).
      const shell = yield* AvalonShell.AvalonShell;
      const { rev } = yield* shell.get(orgId);
      yield* shell.set(orgId, id("rhea"), rev, [{ id: "clients", on: false }]);

      const ownerClientsOff = yield* openIn("rhea", "tasks", ledTask.key);
      assert.strictEqual(ownerClientsOff?.brief, "Check harbour specs");
      assert.isUndefined(ownerClientsOff?.project);
      assert.isUndefined(ownerClientsOff?.party);
      assert.isUndefined(ownerClientsOff?.milestone);

      const leadClientsOff = yield* openIn("dev", "tasks", ledTask.key);
      assert.isUndefined(leadClientsOff?.project);
      assert.isUndefined(leadClientsOff?.party);
      assert.isUndefined(leadClientsOff?.milestone);

      const invoiceClientsOff = yield* openIn("rhea", "money", invoice.key);
      assert.deepStrictEqual(invoiceClientsOff?.balance, { minor: 45_000, currency: "EUR" });
      assert.isUndefined(invoiceClientsOff?.project);
      assert.isUndefined(invoiceClientsOff?.party);
    }).pipe(Effect.provide(layer)),
);

it.effect("layout editor offers match the home a teammate can open and keep revocation", () =>
  Effect.gen(function* () {
    yield* seed;
    const copy = "team-moneycopy00000001";
    const team = { orgId, space: "money", team: true as const, rev: 0 };
    yield* AvalonSpaces.shape(caller("rhea"), {
      ...team,
      create: { id: copy, name: "Team money" },
    });
    const offers = (space: string) =>
      Effect.map(AvalonSpaces.view(who("rhea"), { orgId, space }), (view) => view.team?.eligible);
    for (const space of ["money", copy]) assert.deepStrictEqual(yield* offers(space), [id("mira")]);
    for (const space of ["clients", "projects"])
      assert.deepStrictEqual(yield* offers(space), [id("mira"), id("zoya")]);
    assert.deepStrictEqual(yield* offers("tasks"), [id("dev"), id("mira"), id("zoya")]);
    const change = (grant: boolean, rev: number) =>
      AvalonSpaces.shape(caller("rhea"), { ...team, editor: { personId: id("mira"), grant, rev } });
    assert.isTrue((yield* change(true, 0)).ok);
    yield* (yield* SqlClient.SqlClient)`UPDATE avalon_people SET sees_money=0 WHERE org_id=${orgId} AND person_id='mira'`;
    yield* scopesNamed(orgId);
    const current = (yield* AvalonSpaces.view(who("rhea"), team)).team;
    assert.deepStrictEqual(current?.eligible, [id("mira")]);
    assert.deepStrictEqual(current?.editors, [id("mira")]);
    assert.isTrue((yield* change(false, 1)).ok);
    assert.deepStrictEqual(yield* offers("money"), []);
  }).pipe(Effect.provide(layer)),
);

it.effect("a closed home refuses direct, paged and personal layout access before saving", () =>
  Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    const copy = "team-moneycopy00000001";
    const team = { orgId, space: "money", team: true as const, rev: 0 };
    assert.isTrue(
      (yield* AvalonSpaces.shape(caller("rhea"), {
        ...team,
        create: { id: copy, name: "Accounting" },
      })).ok,
    );
    const reason = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.map(Effect.flip(effect), (error) =>
        isChatError(error) ? error.reason : String(error),
      );
    for (const space of ["money", "clients", "projects", copy]) {
      const input = { orgId, space };
      const part = { ...input, part: "entries" };
      assert.strictEqual(yield* reason(AvalonSpaces.view(who("dev"), input)), "not_found");
      assert.strictEqual(yield* reason(AvalonSpaces.rows(who("dev"), part)), "not_found");
      assert.strictEqual(
        yield* reason(AvalonSpaces.partRows(who("dev"), part, viewerOfPeople([id("dev")]))),
        "not_found",
      );
      assert.strictEqual(
        yield* reason(AvalonSpaces.history(who("dev"), { ...input, before: 2 })),
        "not_found",
      );
      assert.strictEqual(
        yield* reason(
          AvalonSpaces.shape(caller("dev"), {
            ...input,
            rev: 0,
            ops: [{ op: "name", name: "Not mine" }],
          }),
        ),
        "not_allowed",
      );
    }
    assert.lengthOf(yield* sql`SELECT 1 FROM avalon_space_shapes WHERE person_id='dev'`, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a layout editor cannot undo or restore fields for an embedded list they cannot read",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES ('zoya-session', ${orgId}, 'zoya', 0)`;
      const team = { orgId, space: "tasks", team: true as const };
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("rhea"), {
          ...team,
          rev: 0,
          ops: [
            {
              op: "add",
              into: "home",
              after: "start",
              part: {
                type: "figure",
                id: "owed",
                source: { list: "invoices" },
                agg: { op: "count" },
              },
            },
          ],
        })).ok,
      );
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("rhea"), {
          ...team,
          rev: 1,
          field: { _tag: "add", list: "invoices", kind: "step", label: "Checked" },
        })).ok,
      );
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("rhea"), {
          ...team,
          rev: 2,
          editor: { rev: 0, personId: id("zoya"), grant: true },
        })).ok,
      );
      for (const change of [{ undo: true as const }, { restore: 1 }]) {
        const error = yield* Effect.flip(
          AvalonSpaces.shape(caller("zoya"), {
            ...team,
            rev: 2,
            ...change,
          }),
        );
        assert.strictEqual(isChatError(error) ? error.reason : "unexpected", "not_allowed");
      }
      assert.strictEqual((yield* AvalonSpaces.view(who("rhea"), team)).team?.rev, 2);
    }).pipe(Effect.provide(layer)),
);

describe("hidden home parts", () => {
  const money = { orgId, space: "money" };
  const moneyView = (name: string) => AvalonSpaces.view(who(name), money);
  const reason = (error: unknown) => (isChatError(error) ? error.reason : "unexpected");
  const agentCaller = {
    people: who("rhea"),
    person: owner,
    operations: {
      orgId,
      actor: { kind: "agent" as const, agentId: AvalonAgentId.make("chief"), personId: id("rhea") },
      via: "turn:w-1",
    },
  };

  it.effect("a person hides and shows parts, kept through ops, undo, restore and a stale rev", () =>
    Effect.gen(function* () {
      yield* seed;
      const hide = (name: string, input: Omit<AvalonSpaceShapeInput, "orgId" | "space">) =>
        AvalonSpaces.shape(caller(name), { ...money, ...input });
      const hidden = yield* hide("rhea", {
        rev: 0,
        hiddenParts: ["bank", "owed"],
      });
      assert.deepStrictEqual(hidden, { ok: true, rev: 1, receipt: "Home updated" });
      // Kept in the home's own order, whatever order the screen sent.
      assert.deepStrictEqual((yield* moneyView("rhea")).body.hiddenParts, ["owed", "bank"]);
      assert.isUndefined((yield* moneyView("meera")).body.hiddenParts);
      // An empty set over the starter is a change: every part shown, stored as [] and read back.
      assert.deepStrictEqual(yield* hide("meera", { rev: 0, hiddenParts: [] }), {
        ok: true,
        rev: 1,
        receipt: "Home updated",
      });
      const meera = yield* moneyView("meera");
      assert.strictEqual(meera.from, "mine");
      assert.deepStrictEqual(meera.body.hiddenParts, []);
      assert.isTrue((yield* hide("meera", { rev: 1, undo: true })).ok);
      assert.isUndefined((yield* moneyView("meera")).body.hiddenParts);

      // A whole-set replace needs the latest revision.
      for (const rev of [0, undefined]) {
        const stale = yield* hide("rhea", {
          ...(rev === undefined ? {} : { rev }),
          hiddenParts: [],
        });
        assert.isFalse(stale.ok);
        if (!stale.ok) assert.strictEqual(stale.errors[0]?.code, "stale");
      }
      const both = yield* hide("rhea", {
        rev: 1,
        hiddenParts: [],
        ops: [{ op: "name", name: "Books" }],
      });
      assert.isFalse(both.ok);
      if (!both.ok) assert.strictEqual(both.errors[0]?.code, "bad_value");

      // Layout ops, the person's or their agent's, keep what they hid.
      assert.isTrue((yield* hide("rhea", { rev: 1, ops: [{ op: "name", name: "Books" }] })).ok);
      assert.isTrue(
        (yield* AvalonSpaces.shape(agentCaller, {
          ...money,
          rev: 2,
          ops: [{ op: "set", part: "entries", props: { layout: "table" } }],
        })).ok,
      );
      const afterOps = (yield* moneyView("rhea")).body;
      assert.strictEqual(afterOps.name, "Books");
      assert.deepStrictEqual(afterOps.hiddenParts, ["owed", "bank"]);

      const shown = yield* hide("rhea", { rev: 3, hiddenParts: [] });
      assert.isTrue(shown.ok);
      // Shown again is its own state, kept apart from never having chosen.
      assert.deepStrictEqual((yield* moneyView("rhea")).body.hiddenParts, []);
      const same = yield* hide("rhea", { rev: 4, hiddenParts: [] });
      assert.deepStrictEqual(same, { ok: true, rev: 4, receipt: "No change" });

      assert.isTrue((yield* hide("rhea", { rev: 4, undo: true })).ok);
      assert.deepStrictEqual((yield* moneyView("rhea")).body.hiddenParts, ["owed", "bank"]);
      assert.isTrue((yield* hide("rhea", { rev: 5, restore: 0 })).ok);
      assert.isUndefined((yield* moneyView("rhea")).body.hiddenParts);
      assert.isTrue((yield* hide("rhea", { rev: 6, restore: 4 })).ok);
      assert.deepStrictEqual((yield* moneyView("rhea")).body.hiddenParts, []);
      assert.isTrue((yield* hide("rhea", { rev: 7, restore: 1 })).ok);
      const restored = (yield* moneyView("rhea")).body;
      assert.deepStrictEqual(restored.hiddenParts, ["owed", "bank"]);
      assert.strictEqual(restored.name, "Money");
    }).pipe(Effect.provide(layer)),
  );

  it("only exact, distinct home part ids decode", () => {
    const decode = Schema.decodeUnknownExit(AvalonSpaceShapeInput);
    const of = (hiddenParts: unknown) => decode({ ...money, rev: 0, hiddenParts });
    assert.isTrue(Exit.isSuccess(of(["tasks", "entries"])));
    assert.isTrue(Exit.isSuccess(of([])));
    assert.isTrue(Exit.isFailure(of(["bank", "bank"])));
    assert.isTrue(Exit.isFailure(of(["Bank"])));
    assert.isTrue(Exit.isFailure(of(["pipeline"])));
    assert.isTrue(Exit.isFailure(of("bank")));
  });

  it.effect("only the person on screen hides parts, with their own edit authority", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES ('chief', ${orgId}, 'Chief of staff', 'lead', 'rhea', ${at})`;
      const input = { ...money, rev: 0, hiddenParts: ["bank" as const] };
      // Not a model turn, not a coding agent key: the runner records no change for either.
      assert.strictEqual(
        reason(yield* Effect.flip(AvalonSpaces.shape(agentCaller, input))),
        "not_allowed",
      );
      assert.strictEqual(
        reason(
          yield* Effect.flip(
            AvalonSpaces.shape(caller("rhea"), input).pipe(
              Effect.provideService(CodingAgentCall, "rhea-key"),
            ),
          ),
        ),
        "not_allowed",
      );
      assert.strictEqual((yield* moneyView("rhea")).rev, 0);

      yield* (yield* SqlClient.SqlClient)`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES ('zoya-session', ${orgId}, 'zoya', 0)`;
      // The team's home: an owner or a granted editor, over the team revision.
      const tasks = { orgId, space: "tasks", team: true as const };
      const teamHide = (
        name: string,
        rev: number,
        hiddenParts: AvalonSpaceShapeInput["hiddenParts"],
      ) => AvalonSpaces.shape(caller(name), { ...tasks, rev, hiddenParts });
      assert.strictEqual(
        reason(yield* Effect.flip(teamHide("zoya", 0, ["recent"]))),
        "not_allowed",
      );
      assert.isTrue((yield* teamHide("rhea", 0, ["recent"])).ok);
      const stale = yield* teamHide("rhea", 0, []);
      assert.isFalse(stale.ok);
      if (!stale.ok) assert.strictEqual(stale.errors[0]?.code, "stale");
      const devTasks = () => AvalonSpaces.view(who("dev"), { orgId, space: "tasks" });
      assert.deepStrictEqual((yield* devTasks()).body.hiddenParts, ["recent"]);

      // Team field edits and layout ops keep the team's hidden parts.
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("rhea"), {
          ...tasks,
          rev: 1,
          field: { _tag: "add", list: "work", kind: "step", label: "Check proof" },
        })).ok,
      );
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("rhea"), {
          ...tasks,
          rev: 2,
          ops: [{ op: "name", name: "Team work" }],
        })).ok,
      );
      const team = yield* devTasks();
      assert.deepStrictEqual(team.body.hiddenParts, ["recent"]);
      assert.strictEqual(team.team?.fields?.length, 1);

      yield* AvalonSpaces.shape(caller("rhea"), {
        ...tasks,
        rev: 3,
        editor: { rev: 0, personId: id("zoya"), grant: true },
      });
      assert.isTrue((yield* teamHide("zoya", 3, ["recent", "projects"])).ok);
      assert.deepStrictEqual((yield* devTasks()).body.hiddenParts, ["projects", "recent"]);

      // A teammate's own home changes only theirs.
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller("dev"), {
          orgId,
          space: "tasks",
          rev: 0,
          hiddenParts: [],
        })).ok,
      );
      assert.deepStrictEqual((yield* devTasks()).body.hiddenParts, []);
      assert.deepStrictEqual(
        (yield* AvalonSpaces.view(who("zoya"), { orgId, space: "tasks" })).body.hiddenParts,
        ["projects", "recent"],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a teammate editing the team's Money keeps the owner's parts and loses the layout with Money",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* (yield* SqlClient.SqlClient)`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES ('mira-session', ${orgId}, 'mira', 0)`;
        const team = { ...money, team: true as const };
        const teamRev = Effect.map(moneyView("meera"), (view) => view.team!.rev);
        const teamHidden = Effect.map(moneyView("meera"), (view) => view.body.hiddenParts);
        const as = (name: string, input: Omit<AvalonSpaceShapeInput, "orgId" | "space" | "team">) =>
          Effect.flatMap(teamRev, (rev) =>
            AvalonSpaces.shape(caller(name), { ...team, rev, ...input }),
          );
        yield* as("rhea", { editor: { rev: 0, personId: id("mira"), grant: true } });
        assert.isTrue((yield* as("rhea", { hiddenParts: ["bank"] })).ok);
        const mira = yield* moneyView("mira");
        assert.isTrue(mira.team?.edit);
        assert.isFalse(mira.ownerLevel);
        assert.isTrue((yield* moneyView("rhea")).ownerLevel);

        // Her own toggles land; the owner's parts stay as the team has them, hidden or shown.
        assert.isTrue((yield* as("mira", { hiddenParts: ["owed"] })).ok);
        assert.deepStrictEqual(yield* teamHidden, ["owed", "bank"]);
        const unchanged = yield* as("mira", { hiddenParts: ["owed", "partners"] });
        assert.deepStrictEqual(unchanged, { ok: true, rev: 2, receipt: "No change" });
        assert.strictEqual(
          reason(yield* Effect.flip(as("mira", { restore: 0 }))),
          "not_allowed",
          "a restore that would show the bank",
        );
        assert.isTrue((yield* as("mira", { ops: [{ op: "name", name: "Books" }] })).ok);
        assert.deepStrictEqual(yield* teamHidden, ["owed", "bank"]);
        // Her own Money home is hers to arrange, the owner's parts included.
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("mira"), {
            ...money,
            rev: 0,
            hiddenParts: ["bank", "partners"],
          })).ok,
        );
        assert.deepStrictEqual((yield* moneyView("mira")).body.hiddenParts, ["bank", "partners"]);
        assert.isTrue((yield* as("rhea", { hiddenParts: [] })).ok);
        assert.deepStrictEqual(yield* teamHidden, []);

        // Without Money her grant changes nothing, while the owner can still take it back.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE avalon_people SET sees_money = 0 WHERE person_id = 'mira'`;
        yield* scopesNamed(orgId);
        const rev = yield* teamRev;
        for (const input of [
          { ops: [{ op: "name" as const, name: "Mine now" }] },
          { hiddenParts: ["owed" as const] },
          { undo: true as const },
        ])
          assert.strictEqual(
            reason(yield* Effect.flip(as("mira", input))),
            "not_allowed",
            JSON.stringify(input),
          );
        assert.strictEqual(yield* teamRev, rev);
        assert.strictEqual(reason(yield* Effect.flip(moneyView("mira"))), "not_found");
        assert.isTrue(
          (yield* as("rhea", { editor: { rev: 1, personId: id("mira"), grant: false } })).ok,
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "Money stays listed with Invoices off for whoever has Money, with no invoice data",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
        VALUES (${orgId}, 'invoices', 'Invoices', 'INV', 0, 0, ${JSON.stringify(presetDefinition("invoices", "EUR"))})`;
        const records = yield* AvalonRecords.AvalonRecords;
        yield* records.create(orgId, Work.ownerWriter(owner), {
          list: "invoices",
          originKey: "secret-invoice",
          title: "Invented retainer invoice",
          state: "waiting",
          owner: { _tag: "person", personId: id("rhea") },
          amount: { minor: 98_765, currency: "EUR" },
        });
        const listsMoney = (name: string) =>
          Effect.map(AvalonSpaces.list(who(name), orgId), ({ spaces }) =>
            spaces.some((one) => one.id === "money"),
          );
        const copy = "team-moneycopy12345678";
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            ...money,
            team: true,
            rev: 0,
            create: { id: copy, name: "Team Money" },
          })).ok,
        );
        const listsCopy = (name: string) =>
          Effect.map(AvalonSpaces.list(who(name), orgId), ({ spaces }) =>
            spaces.some((one) => one.id === copy),
          );
        // Without Money, neither home opens directly, homeOnly or not, nor reads a page of rows.
        const refused = Effect.fn(function* (name: string) {
          for (const space of ["money", copy]) {
            for (const input of [
              { orgId, space, homeOnly: true as const },
              { orgId, space },
            ])
              assert.strictEqual(
                reason(yield* Effect.flip(AvalonSpaces.view(who(name), input))),
                "not_found",
                `${name} ${space}`,
              );
            assert.strictEqual(
              reason(
                yield* Effect.flip(AvalonSpaces.rows(who(name), { orgId, space, part: "entries" })),
              ),
              "not_found",
              `${name} ${space} rows`,
            );
          }
        });
        const people = ["rhea", "meera", "mira", "zoya", "dev"];
        const before = yield* Effect.forEach(people, listsMoney);
        assert.deepStrictEqual(before, [true, true, true, false, false]);
        assert.deepStrictEqual(yield* Effect.forEach(people, listsCopy), before);
        assert.include(JSON.stringify(yield* moneyView("rhea")), "Invented retainer invoice");
        yield* refused("zoya");
        yield* refused("dev");

        const shell = yield* AvalonShell.AvalonShell;
        const off = (id: "invoices" | "money") =>
          Effect.flatMap(shell.get(orgId), ({ rev }) =>
            shell.set(orgId, owner.personId, rev, [{ id, on: false }]),
          );
        yield* off("invoices");
        assert.deepStrictEqual(yield* Effect.forEach(people, listsMoney), before);
        assert.deepStrictEqual(yield* Effect.forEach(people, listsCopy), before);
        yield* refused("zoya");
        for (const name of ["rhea", "mira"]) {
          const copyView = yield* AvalonSpaces.view(who(name), {
            orgId,
            space: copy,
            homeOnly: true,
          });
          assert.deepStrictEqual(copyView.lists, [], name);
          assert.notInclude(JSON.stringify(copyView), "Invented retainer invoice", name);
          const view = yield* moneyView(name);
          assert.deepStrictEqual(view.lists, [], name);
          const sent = JSON.stringify(view);
          assert.notInclude(sent, "Invented retainer invoice", name);
          assert.notInclude(sent, "98765", name);
          assert.isTrue(
            (yield* AvalonSpaces.shape(caller(name), {
              ...money,
              rev: view.rev,
              hiddenParts: ["entries"],
            })).ok,
            name,
          );
        }
        yield* off("money");
        assert.deepStrictEqual(yield* Effect.forEach(people, listsMoney), [
          false,
          false,
          false,
          false,
          false,
        ]);
        assert.deepStrictEqual(yield* Effect.forEach(people, listsCopy), [
          false,
          false,
          false,
          false,
          false,
        ]);
        yield* refused("rhea");
        yield* refused("mira");
      }).pipe(Effect.provide(layer)),
  );
});

describe("homeOnly primary space reads", () => {
  const agentCaller = {
    people: who("rhea"),
    person: owner,
    operations: {
      orgId,
      actor: { kind: "agent" as const, agentId: AvalonAgentId.make("chief"), personId: id("rhea") },
      via: "turn:w-home",
    },
  };

  const seedPrimaryRecords = Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
      VALUES (${orgId}, 'invoices', 'Invoices', 'INV', 0, 0, ${JSON.stringify(presetDefinition("invoices", "EUR"))})`;
    const records = yield* AvalonRecords.AvalonRecords;
    const client = yield* Clients.createParty([owner], {
      orgId,
      name: "Invented Northwind",
      clientRequestId: "home-client",
    });
    const project = yield* records.create(orgId, Work.ownerWriter(owner), {
      list: "projects",
      originKey: "home-project",
      title: "Invented Launch",
      state: "open",
      owner: { _tag: "person", personId: id("dev") },
      partyId: client.recordId,
    });
    const task = yield* records.create(orgId, Work.ownerWriter(owner), {
      list: "work",
      originKey: "home-task",
      title: "Invented Ship Checklist",
      state: "open",
      owner: { _tag: "person", personId: id("rhea") },
      sensitive: true,
    });
    const invoice = yield* records.create(orgId, Work.ownerWriter(owner), {
      list: "invoices",
      originKey: "home-invoice",
      title: "Invented Monthly Retainer",
      state: "waiting",
      owner: { _tag: "person", personId: id("rhea") },
      amount: { minor: 50_000, currency: "EUR" },
    });
    return { client, project, task, invoice };
  });

  it.effect(
    "omits rows, summaries, seq and stamp on starter homes while keeping fields, team, rights, people and history",
    () =>
      Effect.gen(function* () {
        const { client, project, task } = yield* seedPrimaryRecords;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES ('zoya-session', ${orgId}, 'zoya', 0)`;

        // Read starter primary spaces with homeOnly before any full/shape read touches the cache.
        for (const space of ["tasks", "projects", "clients", "money"]) {
          const meta = yield* AvalonSpaces.viewWithMeta(
            who("rhea"),
            { orgId, space, homeOnly: true },
            AVALON_OWNER_LEVEL,
          );
          assert.isFalse(meta.hasSensitive, space);
        }
        assert.strictEqual(AvalonSpaces.cachedViewerCount(sql, orgId), 0);

        // Add team custom fields, editor rights, and personal history on clients, plus a team copy of tasks.
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "clients",
            team: true,
            rev: 0,
            field: { _tag: "add", list: "clients", kind: "text", label: "Region" },
          })).ok,
        );
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "clients",
            team: true,
            rev: 1,
            editor: { rev: 0, personId: id("zoya"), grant: true },
          })).ok,
        );
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "clients",
            rev: 0,
            ops: [{ op: "name", name: "My Clients" }],
          })).ok,
        );
        const teamSpace = "team-hometasks12345678";
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "tasks",
            team: true,
            rev: 0,
            create: { id: teamSpace, name: "Team Tasks" },
          })).ok,
        );

        const slimViews = new Map<string, AvalonSpaceView>();
        const cachedBefore = AvalonSpaces.cachedViewerCount(sql, orgId);
        for (const space of ["tasks", "projects", "clients", "money", teamSpace]) {
          const meta = yield* AvalonSpaces.viewWithMeta(
            who("rhea"),
            { orgId, space, homeOnly: true },
            AVALON_OWNER_LEVEL,
          );
          assert.isFalse(meta.hasSensitive, space);
          slimViews.set(space, meta.view);
        }
        // Reading homeOnly for a fresh viewer (zoya) also does not populate the CRM cache.
        yield* AvalonSpaces.view(who("zoya"), { orgId, space: "clients", homeOnly: true });
        assert.strictEqual(AvalonSpaces.cachedViewerCount(sql, orgId), cachedBefore);

        for (const space of ["tasks", "projects", "clients", "money", teamSpace]) {
          const slim = slimViews.get(space)!;
          const full = yield* AvalonSpaces.view(who("rhea"), { orgId, space });
          assert.isUndefined(slim.summaries, space);
          assert.isUndefined(slim.seq, space);
          assert.isUndefined(slim.stamp, space);
          assert.isUndefined(slim.opened, space);
          assert.strictEqual(slim.rev, full.rev, space);
          assert.strictEqual(slim.from, full.from, space);
          assert.deepStrictEqual(slim.body, full.body, space);
          assert.deepStrictEqual(slim.team, full.team, space);
          assert.deepStrictEqual(slim.history, full.history, space);
          assert.strictEqual(slim.historyBefore, full.historyBefore, space);
          assert.deepStrictEqual(slim.people, full.people, space);
          assert.strictEqual(slim.me, full.me, space);
          assert.deepStrictEqual(slim.can, full.can, space);
          assert.strictEqual(slim.zone, full.zone, space);
          assert.deepStrictEqual(
            slim.lists,
            full.lists.map((one) => ({ list: one.list, fields: one.fields, rows: [], more: 0 })),
            space,
          );
          // Without homeOnly, full view still carries rows, summaries, seq and stamp.
          assert.isAtLeast(full.lists[0]?.rows.length ?? 0, 1, space);
          assert.isDefined(full.summaries, space);
          assert.isDefined(full.seq, space);
          assert.isDefined(full.stamp, space);
        }

        // Canonical detail routes (not layout pages in body.pages) still use homeOnly.
        for (const [space, openPage, openKey] of [
          ["tasks", "task", task.row.key],
          ["projects", "project", project.row.key],
          ["clients", "client", client.key],
        ] as const) {
          const detail = yield* AvalonSpaces.view(who("rhea"), {
            orgId,
            space,
            openPage,
            openKey,
            homeOnly: true,
          });
          assert.isUndefined(detail.summaries, space);
          assert.isUndefined(detail.seq, space);
          assert.deepStrictEqual(detail.lists[0]?.rows, [], space);
        }

        // A project's lead without the Clients switch has no Clients space, slim or full.
        assert.include(
          yield* Effect.flip(
            AvalonSpaces.view(who("dev"), { orgId, space: "clients", homeOnly: true }),
          ),
          { reason: "not_found" },
        );
        assert.include(
          yield* Effect.flip(AvalonSpaces.view(who("dev"), { orgId, space: "clients" })),
          {
            reason: "not_found",
          },
        );

        // Money with Invoices section off returns no invoice fields or data.
        const shell = yield* AvalonShell.AvalonShell;
        const shellState = yield* shell.get(orgId);
        yield* shell.set(orgId, owner.personId, shellState.rev, [{ id: "invoices", on: false }]);
        const moneyOff = yield* AvalonSpaces.view(who("mira"), {
          orgId,
          space: "money",
          homeOnly: true,
        });
        assert.deepStrictEqual(moneyOff.lists, []);
        assert.isUndefined(moneyOff.summaries);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "preserves full reads for opened layout pages, fieldsOnly, outlines, prospects, and customized or visible blocks",
    () =>
      Effect.gen(function* () {
        const { task, client } = yield* seedPrimaryRecords;

        // Generic opened layout record page (`entry`) keeps opened record, rows, summaries, seq and stamp.
        const openedEntry = yield* AvalonSpaces.view(who("rhea"), {
          orgId,
          space: "tasks",
          openPage: "entry",
          openKey: task.row.key,
          homeOnly: true,
        });
        assert.strictEqual(openedEntry.opened?.[0]?.row.key, task.row.key);
        assert.isDefined(openedEntry.summaries);
        assert.isDefined(openedEntry.seq);
        assert.isAtLeast(openedEntry.lists[0]?.rows.length ?? 0, 1);

        // fieldsOnly takes precedence over homeOnly.
        const fieldsView = yield* AvalonSpaces.view(who("rhea"), {
          orgId,
          space: "tasks",
          openPage: "entry",
          openKey: task.row.key,
          fieldsOnly: true,
          homeOnly: true,
        });
        assert.deepStrictEqual(fieldsView.history, []);
        assert.strictEqual(fieldsView.opened?.[0]?.row.key, task.row.key);
        assert.isUndefined(fieldsView.summaries);

        // Agent outline call (`forOutline = true`) ignores homeOnly and marks confidential data.
        const outline = yield* AvalonSpaces.viewWithMeta(
          who("rhea"),
          { orgId, space: "tasks", homeOnly: true },
          AVALON_OWNER_LEVEL,
          true,
        );
        assert.isTrue(outline.hasSensitive);
        assert.isDefined(outline.view.summaries);
        assert.isAtLeast(outline.view.lists[0]?.rows.length ?? 0, 1);

        // Prospects is not a canonical home space: homeOnly keeps full view.
        const prospects = yield* AvalonSpaces.view(who("rhea"), {
          orgId,
          space: "prospects",
          homeOnly: true,
        });
        assert.isDefined(prospects.summaries);
        assert.isDefined(prospects.seq);
        assert.isAtLeast(prospects.lists[0]?.rows.length ?? 0, 1);

        // Explicit hiddenParts: [] shows entries -> full read, and survives later ops.
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "tasks",
            rev: 0,
            hiddenParts: [],
          })).ok,
        );
        const shownAll = yield* AvalonSpaces.view(who("rhea"), {
          orgId,
          space: "tasks",
          homeOnly: true,
        });
        assert.deepStrictEqual(shownAll.body.hiddenParts, []);
        assert.isDefined(shownAll.summaries);
        assert.isAtLeast(shownAll.lists[0]?.rows.length ?? 0, 1);
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "tasks",
            rev: 1,
            ops: [{ op: "name", name: "Work Queue" }],
          })).ok,
        );
        const afterRename = yield* AvalonSpaces.view(who("rhea"), {
          orgId,
          space: "tasks",
          homeOnly: true,
        });
        assert.deepStrictEqual(afterRename.body.hiddenParts, []);
        assert.isDefined(afterRename.summaries);

        // Saved custom title, columns, filter, extra visible block, or second non-param page all keep full read.
        const assertFullAfterOps = (
          space: string,
          rev: number,
          ops: NonNullable<AvalonSpaceShapeInput["ops"]>,
          label: string,
        ) =>
          Effect.gen(function* () {
            const saved = yield* AvalonSpaces.shape(caller("meera"), { orgId, space, rev, ops });
            assert.isTrue(saved.ok, label);
            const built = yield* AvalonSpaces.view(who("meera"), {
              orgId,
              space,
              homeOnly: true,
            });
            assert.isDefined(built.summaries, label);
            assert.isDefined(built.seq, label);
            assert.isAtLeast(built.lists[0]?.rows.length ?? 0, 1, label);
            const reset = yield* AvalonSpaces.shape(caller("meera"), {
              orgId,
              space,
              rev: saved.rev,
              restore: 0,
            });
            assert.isTrue(reset.ok, label);
            return reset.rev;
          });

        let rev = 0;
        rev = yield* assertFullAfterOps(
          "clients",
          rev,
          [{ op: "set", part: "entries", props: { title: "VIP Clients" } }],
          "custom title",
        );
        rev = yield* assertFullAfterOps(
          "clients",
          rev,
          [{ op: "set", part: "entries", props: { columns: ["title", "notes"] } }],
          "custom columns",
        );
        rev = yield* assertFullAfterOps(
          "clients",
          rev,
          [
            {
              op: "set",
              part: "entries",
              props: { source: { list: "clients", sort: { field: "updated", dir: "desc" } } },
            },
          ],
          "custom filter",
        );
        rev = yield* assertFullAfterOps(
          "clients",
          rev,
          [
            {
              op: "add",
              into: "home",
              part: {
                id: "client-count",
                type: "figure",
                source: { list: "clients" },
                agg: { op: "count" },
              },
            },
          ],
          "extra block",
        );
        yield* assertFullAfterOps(
          "clients",
          rev,
          [{ op: "page.add", page: { id: "overview", title: "Overview" } }],
          "second non-param page",
        );
        assert.isDefined(client.key);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "subscribe with homeOnly skips record churn and switches to full view once entries become visible",
    () =>
      Effect.gen(function* () {
        yield* seedPrimaryRecords;
        const views = yield* Ref.make<Array<AvalonSpaceView>>([]);
        const first = yield* Deferred.make<void>();
        yield* AvalonSpaces.subscribe(who("rhea"), {
          orgId,
          space: "clients",
          homeOnly: true,
        }).pipe(
          Stream.tap((view) => Ref.update(views, (all) => [...all, view])),
          Stream.tap(() => Deferred.succeed(first, undefined)),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Deferred.await(first);
        const initial = yield* Ref.get(views);
        assert.strictEqual(initial.length, 1);
        assert.isUndefined(initial[0]?.seq);
        assert.deepStrictEqual(initial[0]?.lists[0]?.rows, []);

        // Writing new records pushes nothing while homeOnly stays active.
        yield* Clients.createParty([owner], {
          orgId,
          name: "Invented Quiet Client",
          clientRequestId: "home-quiet",
        });
        yield* TestClock.adjust("2 seconds");
        assert.strictEqual((yield* Ref.get(views)).length, 1);

        // Showing entries switches the live stream to the full view with rows and summaries.
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "clients",
            rev: 0,
            hiddenParts: [],
          })).ok,
        );
        yield* TestClock.adjust("2 seconds");
        const after = yield* Ref.get(views);
        assert.strictEqual(after.length, 2);
        assert.isDefined(after[1]?.summaries);
        assert.isDefined(after[1]?.seq);
        assert.isAtLeast(after[1]?.lists[0]?.rows.length ?? 0, 2);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "restores agent-hidden entries in one screen click without losing other hiddenParts",
    () =>
      Effect.gen(function* () {
        yield* seedPrimaryRecords;

        // Case 1: starter tasks (hiddenParts unset) -> agent hides entries -> one user click restores it.
        assert.isTrue(
          (yield* AvalonSpaces.shape(agentCaller, {
            orgId,
            space: "tasks",
            rev: 0,
            ops: [{ op: "set", part: "entries", props: { hidden: true } }],
          })).ok,
        );
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "tasks",
            rev: 1,
            ops: [{ op: "set", part: "entries", props: { hidden: false } }],
          })).ok,
        );
        const tasksView = yield* AvalonSpaces.view(who("rhea"), {
          orgId,
          space: "tasks",
          homeOnly: true,
        });
        assert.deepStrictEqual(tasksView.body.hiddenParts, []);
        assert.isDefined(tasksView.summaries);
        assert.isAtLeast(tasksView.lists[0]?.rows.length ?? 0, 1);

        // Case 2: money has hiddenParts ["bank", "entries"] -> agent hides entries -> agent unhide cannot clear hiddenParts,
        // while one screen person click restores entries and keeps "bank" hidden.
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "money",
            rev: 0,
            hiddenParts: ["bank", "entries"],
          })).ok,
        );
        assert.isTrue(
          (yield* AvalonSpaces.shape(agentCaller, {
            orgId,
            space: "money",
            rev: 1,
            ops: [{ op: "set", part: "entries", props: { hidden: true } }],
          })).ok,
        );
        assert.isTrue(
          (yield* AvalonSpaces.shape(agentCaller, {
            orgId,
            space: "money",
            rev: 2,
            ops: [{ op: "set", part: "entries", props: { hidden: false } }],
          })).ok,
        );
        assert.deepStrictEqual(
          (yield* AvalonSpaces.view(who("rhea"), { orgId, space: "money" })).body.hiddenParts,
          ["bank", "entries"],
        );
        assert.isTrue(
          (yield* AvalonSpaces.shape(agentCaller, {
            orgId,
            space: "money",
            rev: 3,
            ops: [{ op: "set", part: "entries", props: { hidden: true } }],
          })).ok,
        );
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "money",
            rev: 4,
            ops: [{ op: "set", part: "entries", props: { hidden: false } }],
          })).ok,
        );
        const moneyRestored = yield* AvalonSpaces.view(who("rhea"), {
          orgId,
          space: "money",
          homeOnly: true,
        });
        assert.deepStrictEqual(moneyRestored.body.hiddenParts, ["bank"]);
        assert.isDefined(moneyRestored.summaries);
        assert.isAtLeast(moneyRestored.lists[0]?.rows.length ?? 0, 1);
      }).pipe(Effect.provide(layer)),
  );
});

describe("a team space over a company's own list", () => {
  it.effect("projects register fields before returning layouts, totals, actions and rows", () =>
    Effect.gen(function* () {
      yield* seed;
      const def = yield* proposalFor(orgId, {
        autoPrefix: true,
        team: true,
        name: "Equipment repairs",
        fields: [
          { label: "Repair cost", type: "money" },
          {
            label: "Rate band",
            type: "choice",
            choices: ["Private rate", "Other rate"],
            sensitive: true,
          },
        ],
      });
      yield* defineList(orgId, def, 0);
      const list = `list:${def.id}` as const;
      const space = "team-repaircosts000001";
      const row = yield* Work.create(who("rhea"), {
        orgId,
        list: def.id,
        title: "Fan",
        clientRequestId: "invented-fan",
        fields: { repairCost: { minor: 123456, currency: "EUR" }, rateBand: "Private rate" },
      });
      const made = yield* AvalonSpaces.shape(caller("rhea"), {
        orgId,
        team: true,
        space: "tasks",
        rev: 0,
        create: { id: space, name: "Repairs", list },
      });
      assert.isTrue(made.ok, JSON.stringify(made));
      const source = { list };
      const sum = { op: "sum", field: "repairCost" };
      const action = { list, op: "record.add", ask: ["title"] };
      const layout = yield* AvalonSpaces.shape(caller("rhea"), {
        orgId,
        team: true,
        space,
        rev: 1,
        ops: [
          {
            op: "set",
            part: "entries",
            props: { columns: ["title", "repairCost"], total: "repairCost" },
          },
          {
            op: "add",
            into: "home",
            after: "entries",
            part: {
              id: "group",
              type: "container",
              blocks: [
                { id: "total", type: "figure", source, agg: sum },
                {
                  id: "bands",
                  type: "chart",
                  source,
                  chart: "bar",
                  axis: "rateBand",
                  agg: { op: "count" },
                },
                {
                  id: "ordered",
                  type: "list",
                  layout: "rows",
                  columns: ["title"],
                  source: { list, sort: { field: "repairCost" } },
                },
                {
                  id: "filtered",
                  type: "list",
                  layout: "rows",
                  columns: ["title"],
                  source: { list, where: [{ field: "rateBand", op: "not", value: "Other rate" }] },
                },
                {
                  id: "create",
                  type: "actions",
                  items: [
                    { ...action, id: "simple", label: "Add" },
                    { ...action, id: "priced", label: "Add priced", ask: ["title", "repairCost"] },
                    {
                      ...action,
                      id: "rated",
                      label: "Add rated",
                      set: { rateBand: "Private rate" },
                    },
                  ],
                },
              ],
            },
          },
        ],
      });
      assert.isTrue(layout.ok, JSON.stringify(layout));
      const people = who("dev");
      const viewer = yield* AvalonSpaces.viewerFor(people, orgId);
      const input = { orgId, space };
      const { view } = yield* AvalonSpaces.viewWithMeta(people, input, viewer, true);
      const safe = (value: unknown) =>
        assert.notMatch(
          JSON.stringify(value),
          /repairCost|rateBand|Private rate|Other rate|123456/,
        );
      safe(view);
      const detail = yield* AvalonSpaces.view(people, {
        ...input,
        fieldsOnly: true,
        openPage: "entry",
        openKey: row.key,
      });
      safe(detail);
      assert.strictEqual(detail.opened?.[0]?.row.key, row.key);
      const actions = avalonSpaceBlocks(view.body).find((block) => block.type === "actions");
      assert.deepStrictEqual(
        actions?.items.map((item) => item.id),
        ["simple"],
      );
      assert.deepStrictEqual(
        view.summaries?.map((one) => one.id),
        ["entries"],
      );
      const entries = yield* AvalonSpaces.partRows(people, { ...input, part: "entries" }, viewer);
      safe(entries);
      assert.strictEqual(entries?.rows[0]?.key, row.key);
      for (const part of ["total", "bands", "ordered", "filtered"]) {
        assert.isNull(yield* AvalonSpaces.partRows(people, { ...input, part }, viewer));
        const result = yield* AvalonSpaces.rows(people, { ...input, part });
        assert.strictEqual(result.total, 0);
        assert.deepStrictEqual(result.rows, []);
      }
      const owner = yield* AvalonSpaces.view(who("rhea"), input);
      assert.include(JSON.stringify(owner.body), "Private rate");
      assert.include(JSON.stringify(owner.summaries), "123456");
      assert.strictEqual(
        (yield* AvalonSpaces.rows(who("rhea"), { ...input, part: "filtered" })).total,
        1,
      );
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "reads only that list, as each person may, and keeps editor, archive, private and built-in rules",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
          VALUES ('dev-session', ${orgId}, 'dev', 0), ('zoya-session', ${orgId}, 'zoya', 0),
            ('mira-session', ${orgId}, 'mira', 0)`;
        const register = "list:equipment_maintenance" as const;
        const space = "team-equipmaint000001";
        const team = { orgId, space, team: true as const };
        const defined = yield* OwnerMoney.defineList(who("rhea"), {
          orgId,
          name: "Equipment Maintenance",
          fields: [
            { label: "Asset tag", type: "text" },
            { label: "Severity", type: "choice", choices: ["Low", "Medium", "Critical"] },
            { label: "Repair cost", type: "money" },
          ],
          team: true,
        });
        assert.strictEqual(`list:${defined.list}`, register);
        const lathe = yield* Work.create(who("rhea"), {
          orgId,
          list: "equipment_maintenance",
          clientRequestId: "invented-lathe",
          title: "Invented lathe bearing service",
          fields: {
            assetTag: "LTH-01",
            severity: "Critical",
            repairCost: { minor: 125_000, currency: "EUR" },
          },
        });
        const press = yield* Work.create(who("dev"), {
          orgId,
          list: "equipment_maintenance",
          clientRequestId: "invented-press",
          title: "Invented press hose check",
          fields: { assetTag: "PRS-07", severity: "Low" },
        });
        const task = yield* Work.create(who("rhea"), {
          orgId,
          clientRequestId: "invented-slides",
          title: "Invented quarter slides",
        });

        const reason = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.flip(effect).pipe(
            Effect.map((error) => (isChatError(error) ? error.reason : String(error))),
          );
        const notOwner = yield* reason(
          AvalonSpaces.shape(caller("zoya"), {
            ...team,
            space: "tasks",
            rev: 0,
            create: { id: space, name: "Equipment Maintenance", list: register },
          }),
        );
        assert.strictEqual(notOwner, "not_allowed");
        const created = yield* AvalonSpaces.shape(caller("rhea"), {
          ...team,
          space: "tasks",
          rev: 0,
          create: { id: space, name: "Equipment Maintenance", list: register },
        });
        assert.deepInclude(created, { ok: true, rev: 1 });

        const read = Effect.fn(function* (name: string) {
          const view = yield* AvalonSpaces.view(who(name), { orgId, space });
          assert.deepStrictEqual(avalonSpaceListsRead(view.body), [register], name);
          assert.deepStrictEqual(
            view.lists.map((one) => one.list),
            [register],
            name,
          );
          const list = view.lists[0]!;
          const nameOf = (label: string) => list.fields.find((one) => one.label === label)?.name;
          const tag = nameOf("Asset tag")!;
          assert.isDefined(tag, name);
          assert.isDefined(nameOf("Severity"), name);
          return {
            view,
            cost: nameOf("Repair cost"),
            rows: Object.fromEntries(list.rows.map((row) => [row.key, row.values])),
            tag,
          };
        });
        const rhea = yield* read("rhea");
        assert.strictEqual(rhea.view.body.name, "Equipment Maintenance");
        assert.sameMembers(Object.keys(rhea.rows), [lathe.key, press.key]);
        assert.strictEqual(rhea.rows[lathe.key]?.[rhea.tag], "LTH-01");
        assert.strictEqual(rhea.rows[press.key]?.[rhea.tag], "PRS-07");
        assert.isDefined(rhea.cost);
        assert.isNotNull(rhea.rows[lathe.key]?.[rhea.cost!] ?? null);
        // Repair cost is money: Mira (Money on) reads it, Dev and Zoya never learn it exists.
        const mira = yield* read("mira");
        assert.isNotNull(mira.rows[lathe.key]?.[mira.cost!] ?? null);
        for (const name of ["dev", "zoya"]) {
          const member = yield* read(name);
          assert.isUndefined(member.cost, name);
          assert.sameMembers(Object.keys(member.rows), [lathe.key, press.key], name);
          assert.strictEqual(member.rows[lathe.key]?.[member.tag], "LTH-01", name);
          assert.notInclude(JSON.stringify(member.view), "Repair cost", name);
          assert.notInclude(JSON.stringify(member.view), rhea.cost!, name);
          assert.notInclude(JSON.stringify(member.view), "125000", name);
        }
        assert.include(JSON.stringify((yield* read("rhea")).view.body), rhea.cost!);
        const block = avalonSpaceBlocks(rhea.view.body).find(
          (one) => one.type === "list" && avalonSpaceListOf(one) === register,
        );
        assert.isDefined(block);
        const devRows = yield* AvalonSpaces.rows(who("dev"), { orgId, space, part: block!.id });
        assert.sameMembers(
          devRows.rows.map((row) => row.key),
          [lathe.key, press.key],
        );
        assert.notInclude(JSON.stringify(devRows), "125000");

        // The list's entries stay out of Tasks, and Tasks' work stays out of this space.
        const tasks = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "tasks" });
        const taskKeys = tasks.lists.flatMap((one) => one.rows.map((row) => row.key));
        assert.include(taskKeys, task.key);
        assert.notInclude(taskKeys, lathe.key);
        assert.notInclude(taskKeys, press.key);
        assert.notInclude(Object.keys(rhea.rows), task.key);
        const changer = AvalonSpaces.personCaller(who("rhea"), orgId, "avalon.spaces.change");
        if (isChatError(changer)) return yield* changer;
        const offList = yield* reason(
          AvalonSpaces.change(changer, {
            orgId,
            space,
            change: {
              _tag: "edit",
              list: "work",
              key: task.key,
              rev: task.rev,
              values: { title: "x" },
            },
          }),
        );
        assert.strictEqual(offList, "invalid_state");

        const edit = (rev: number) =>
          AvalonSpaces.change(changer, {
            orgId,
            space,
            change: {
              _tag: "edit",
              list: register,
              key: lathe.key,
              rev,
              values: { severity: "Medium" },
            },
          });
        const saved = yield* edit(lathe.rev);
        assert.strictEqual(saved.key, lathe.key);
        assert.strictEqual(
          yield* reason(edit(saved.rev).pipe(Effect.provideService(CodingAgentCall, "rhea-key"))),
          "not_allowed",
        );

        // Layout rights are the space's own: Dev is refused, Zoya edits once granted.
        const rename = (name: string, rev: number, to: string) =>
          AvalonSpaces.shape(caller(name), { ...team, rev, ops: [{ op: "name", name: to }] });
        assert.strictEqual(yield* reason(rename("dev", 1, "Invented Plant")), "not_allowed");
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            ...team,
            rev: 1,
            editor: { rev: 0, personId: id("zoya"), grant: true },
          })).ok,
        );
        assert.deepInclude(yield* rename("zoya", 1, "Invented Plant"), { ok: true, rev: 2 });
        assert.strictEqual((yield* read("dev")).view.body.name, "Invented Plant");

        // Only the owner archives; an archived space is gone for the team until restored.
        assert.strictEqual(
          yield* reason(AvalonSpaces.shape(caller("zoya"), { ...team, rev: 2, archive: true })),
          "not_allowed",
        );
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), { ...team, rev: 2, archive: true })).ok,
        );
        assert.strictEqual(
          yield* reason(AvalonSpaces.view(who("dev"), { orgId, space })),
          "not_found",
        );
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), { ...team, rev: 3, archive: false })).ok,
        );
        assert.sameMembers(Object.keys((yield* read("dev")).rows), [lathe.key, press.key]);

        const createPreset = (state: string) =>
          AvalonSpaces.change(changer, {
            orgId,
            space,
            change: {
              _tag: "add",
              list: register,
              clientRequestId: "preset-" + state,
              values: { title: "Inspect fan", state, severity: "Critical" },
            },
          });
        assert.strictEqual(yield* reason(createPreset("done")), "invalid_state");
        const presetEntry = yield* createPreset("open");
        assert.strictEqual((yield* createPreset("open")).key, presetEntry.key);
        const reopened = yield* read("dev");
        assert.sameMembers(Object.keys(reopened.rows), [lathe.key, press.key, presetEntry.key]);
        assert.deepInclude(reopened.rows[presetEntry.key]!, {
          state: "open",
          severity: "Critical",
        });
        const afterTasks = yield* AvalonSpaces.view(who("rhea"), { orgId, space: "tasks" });
        assert.isFalse(
          afterTasks.lists.some((one) =>
            one.rows.some((row) => row.values.title === "Inspect fan"),
          ),
        );

        // No team space over a list the team can't read: private, archived, built in or unknown.
        const audits = yield* OwnerMoney.defineList(who("rhea"), {
          orgId,
          name: "Calibration Audits",
          fields: [{ label: "Auditor", type: "text" }],
          team: false,
        });
        const rigs = yield* OwnerMoney.defineList(who("rhea"), {
          orgId,
          name: "Retired Rigs",
          fields: [{ label: "Rig", type: "text" }],
          team: true,
        });
        yield* OwnerMoney.updateList(who("rhea"), {
          orgId,
          list: rigs.list,
          rev: rigs.rev,
          archived: true,
        });
        const refused = [
          ["team-privatelist00001", `list:${audits.list}`],
          ["team-archivedlist0001", `list:${rigs.list}`],
          ["team-builtinwork00001", "list:work"],
          ["team-builtininvoice01", "list:invoices"],
          ["team-unknownlist00001", "list:no_such_list"],
        ] as const;
        for (const [target, list] of refused) {
          const exit = yield* Effect.exit(
            AvalonSpaces.shape(caller("rhea"), {
              ...team,
              space: "tasks",
              rev: 0,
              create: { id: target, name: "Invented copy", list: list as typeof register },
            }),
          );
          assert.isTrue(
            Exit.isFailure(exit) || (Exit.isSuccess(exit) && !exit.value.ok),
            `${list} made a space`,
          );
        }
        const listed = (yield* AvalonSpaces.list(who("rhea"), orgId)).spaces.map((one) => one.id);
        assert.include(listed, space);
        for (const [target] of refused) assert.notInclude(listed, target);

        // Removing the entry block cannot detach a space from its original list's access rules.
        const removed = yield* AvalonSpaces.shape(caller("zoya"), {
          ...team,
          rev: 4,
          ops: [{ op: "remove", part: "details" }],
        });
        assert.isTrue(removed.ok, JSON.stringify(removed));

        // A shared layout may use money in more than the entry's record fields.
        const source = { list: register };
        const add = {
          ...source,
          op: "record.add",
          ask: ["title"],
          id: "basic",
          label: "Add",
        } as const;
        const cost = rhea.cost!;
        const table = { type: "list", source, layout: "table", columns: [rhea.tag, cost] };
        const blocks = [
          { ...table, id: "assets" },
          { id: "spend", type: "figure", source, agg: { op: "sum", field: cost } },
          { ...table, id: "ranked", source: { ...source, sort: { field: cost } } },
          {
            id: "add",
            type: "actions",
            items: [
              add,
              { ...add, id: "priced", label: "Quote", ask: ["title", cost] },
              { ...add, id: "free", label: "Free", set: { [cost]: "0" } },
            ],
          },
        ];
        const shaped = yield* AvalonSpaces.shape(caller("rhea"), {
          ...team,
          rev: 5,
          ops: [
            {
              op: "add",
              into: "home",
              part: { id: "maintenance", type: "container", blocks },
            },
          ],
        });
        assert.isTrue(shaped.ok, JSON.stringify(shaped));
        const limited = (yield* read("dev")).view;
        const parts = avalonSpaceBlocks(limited.body);
        assert.notInclude(JSON.stringify(limited), cost);
        assert.deepInclude(
          parts.find((part) => part.id === "assets"),
          { columns: [rhea.tag] },
        );
        assert.deepInclude(
          parts.find((part) => part.id === "add"),
          { items: [add] },
        );
        assert.deepStrictEqual(
          limited.summaries?.map((summary) => summary.id),
          ["entries", "assets"],
        );
        const finance = (yield* read("mira")).view;
        assert.include(JSON.stringify(finance.body), cost);
        assert.deepStrictEqual(
          finance.summaries?.map((summary) => summary.id),
          ["entries", "assets", "spend", "ranked"],
        );
        const ranked = { orgId, space, part: "ranked" };
        assert.deepInclude(yield* AvalonSpaces.rows(who("dev"), ranked), { rows: [], total: 0 });
        const rankedRows = yield* AvalonSpaces.rows(who("mira"), ranked);
        assert.strictEqual(rankedRows.total, 3);
        assert.sameMembers(
          rankedRows.rows.map((row) => row.key),
          [lathe.key, press.key, presetEntry.key],
        );

        yield* OwnerMoney.updateList(who("rhea"), {
          orgId,
          list: defined.list,
          rev: defined.rev,
          team: false,
        });
        assert.strictEqual(
          yield* reason(AvalonSpaces.view(who("dev"), { orgId, space })),
          "not_found",
        );
        const visible = yield* AvalonSpaces.list(who("dev"), orgId);
        assert.isFalse(visible.spaces.some((one) => one.id === space));
        assert.strictEqual(yield* reason(edit(saved.rev)), "not_found");
        assert.strictEqual(
          yield* reason(
            AvalonSpaces.shape(caller("dev"), {
              orgId,
              space,
              rev: 0,
              ops: [{ op: "name", name: "Hidden" }],
            }),
          ),
          "not_allowed",
        );
      }).pipe(Effect.provide(layer)),
  );
});

const seedWorkClientFixture = (opts: {
  readonly secondClientName: string;
  readonly privateClientName: string;
  readonly page2SecondTitle: string;
  readonly linkEvenFillers: boolean;
}) =>
  Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('nina', ${orgId}, 'nina', 'Nina', ${at}, NULL)`;
    yield* scopesNamed(orgId);

    const person = (name: string) => ({ _tag: "person" as const, personId: id(name) });
    const harbor = yield* Clients.createParty([owner], {
      orgId,
      name: "Invented Harbor Co",
      clientRequestId: "wc-harbor",
    });
    const secondClient = yield* Clients.createParty([owner], {
      orgId,
      name: opts.secondClientName,
      clientRequestId: "wc-second",
    });
    const privateClient = yield* Clients.createParty([owner], {
      orgId,
      name: opts.privateClientName,
      sensitive: true,
      clientRequestId: "wc-private",
    });
    const ownersScopedClient = yield* Clients.createParty([owner], {
      orgId,
      name: "Invented Owners Scope Co",
      clientRequestId: "wc-owners-scope",
    });

    const ledProject = yield* Clients.createProject([owner], {
      orgId,
      name: "Invented Harbor Build",
      party: harbor.key,
      owner: person("dev"),
      members: [person("zoya"), person("mira")],
      clientRequestId: "wc-led-project",
    });
    const sideProject = yield* Clients.createProject([owner], {
      orgId,
      name: "Invented Side Project",
      party: harbor.key,
      owner: person("rhea"),
      members: [person("dev"), person("zoya"), person("mira")],
      clientRequestId: "wc-side-project",
    });
    const stealthProject = yield* Clients.createProject([owner], {
      orgId,
      name: "Invented Stealth Project",
      party: harbor.key,
      owner: person("dev"),
      sensitive: true,
      clientRequestId: "wc-stealth-project",
    });
    const privateLedProject = yield* Clients.createProject([owner], {
      orgId,
      name: "Invented Private Project",
      party: privateClient.key,
      owner: person("dev"),
      clientRequestId: "wc-private-led-project",
    });

    const records = yield* AvalonRecords.AvalonRecords;
    const page2SecondTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
      originKey: "wc-page2-second",
      title: opts.page2SecondTitle,
      partyId: secondClient.recordId,
      owner: person("zoya"),
      team: true,
    })).row;
    const page2PrivateTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
      originKey: "wc-page2-private",
      title: "Page two private brief",
      partyId: privateClient.recordId,
      owner: person("zoya"),
      team: true,
    })).row;
    yield* sql`UPDATE avalon_records SET updated_at = 100
      WHERE org_id = ${orgId} AND record_id = ${page2SecondTask.recordId}`;
    yield* sql`UPDATE avalon_records SET updated_at = 90
      WHERE org_id = ${orgId} AND record_id = ${page2PrivateTask.recordId}`;

    // 55 filler tasks push page-2 linked tasks past page 1 (limit 50).
    yield* sql`WITH RECURSIVE many(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM many WHERE n<=55)
      INSERT INTO avalon_records
        (org_id, record_id, register_id, key, title, state, owner_kind, owner_id, side, category,
         sensitive, team_shared, confirmed, notes, fields_json, rev, created_by_kind, created_by_id,
         origin_key, created_at, updated_at, party_id)
      SELECT ${orgId}, 'wc-fill-'||n, 'work', 'W-'||(500+n), 'Invented filler '||n, 'open',
        'person', 'rhea', 'ours', 'task', 0, 1, 1, '', '{}', 1, 'person', 'rhea', 'wc-fill-'||n,
        1000+n, 1000+n, CASE WHEN ${opts.linkEvenFillers ? 1 : 0} = 1 AND n%2=0 THEN ${harbor.recordId} ELSE NULL END
      FROM many`;
    yield* scopesNamed(orgId);
    yield* sql`UPDATE avalon_records SET scope_id = 'owners'
      WHERE org_id = ${orgId} AND record_id = ${ownersScopedClient.recordId}`;

    const ledTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
      originKey: "wc-led-task",
      title: "Alpha alpha",
      partyId: harbor.recordId,
      projectId: ledProject.recordId,
      owner: person("zoya"),
      team: true,
    })).row;
    const sideTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
      originKey: "wc-side-task",
      title: "Beta beta",
      partyId: harbor.recordId,
      projectId: sideProject.recordId,
      owner: person("dev"),
      team: true,
    })).row;
    const stealthTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
      originKey: "wc-stealth-task",
      title: "Gamma gamma",
      partyId: harbor.recordId,
      projectId: stealthProject.recordId,
      owner: person("dev"),
      team: true,
    })).row;
    const privateLedTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
      originKey: "wc-private-led",
      title: "Delta delta",
      partyId: privateClient.recordId,
      projectId: privateLedProject.recordId,
      owner: person("dev"),
      team: true,
    })).row;
    const unlinkedTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
      originKey: "wc-unlinked",
      title: "Unlinked proof",
      owner: person("zoya"),
      team: true,
    })).row;
    const ninaTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
      originKey: "wc-nina-task",
      title: "Zeta zeta",
      partyId: harbor.recordId,
      owner: person("nina"),
    })).row;
    const ownersScopeTask = (yield* records.create(orgId, Work.ownerWriter(owner), {
      originKey: "wc-owners-scope",
      title: "Epsilon epsilon",
      partyId: ownersScopedClient.recordId,
      owner: person("zoya"),
      team: true,
    })).row;

    const page1Ids = [
      ledTask.recordId,
      sideTask.recordId,
      stealthTask.recordId,
      privateLedTask.recordId,
      unlinkedTask.recordId,
      ninaTask.recordId,
      ownersScopeTask.recordId,
    ];
    for (let i = 0; i < page1Ids.length; i += 1) {
      yield* sql`UPDATE avalon_records SET updated_at = ${10_000 + i}
        WHERE org_id = ${orgId} AND record_id = ${page1Ids[i]!}`;
    }

    return {
      sql,
      harbor,
      secondClient,
      privateClient,
      ownersScopedClient,
      page2SecondTask,
      page2PrivateTask,
      ledTask,
      sideTask,
      stealthTask,
      privateLedTask,
      unlinkedTask,
      ninaTask,
      ownersScopeTask,
    };
  });

describe("AvalonSpaceNarrow.focus", () => {
  it.effect(
    "isolates cached CRM lists from unfiltered and other-reader focus reads without narrowing figures on the same list",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        const space = { orgId, space: "prospects" } as const;
        const titlesOf = (view: AvalonSpaceView, list: "deals" | "clients") =>
          view.lists
            .find((one) => one.list === list)!
            .rows.map((row) => row.values.title)
            .sort();
        const summaryOf = (view: AvalonSpaceView, id: string) =>
          view.summaries?.find((one) => one.id === id);

        // Warm the persistent viewer cache with an unfiltered read.
        const unfiltered = yield* AvalonSpaces.view(who("rhea"), space);
        assert.isAtLeast(AvalonSpaces.cachedViewerCount(sql, orgId), 1);
        assert.deepStrictEqual(titlesOf(unfiltered, "deals"), [
          "Invented bakery app",
          "Invented loyalty cards",
          "Invented studio site",
        ]);
        assert.strictEqual(summaryOf(unfiltered, "pipeline")?.count, 3);
        assert.strictEqual(summaryOf(unfiltered, "open-value")?.count, 3);
        assert.deepStrictEqual(summaryOf(unfiltered, "open-value")?.sums, [
          { amount: 630_000, currency: "EUR" },
        ]);

        // Focused read does not reuse unfiltered cache entries and leaves the same-list figure intact.
        const mineFocus = { focus: { list: "deals" as const, mine: true } };
        const rheaMine = yield* AvalonSpaces.view(who("rhea"), { ...space, narrow: mineFocus });
        assert.deepStrictEqual(titlesOf(rheaMine, "deals"), ["Invented bakery app"]);
        assert.strictEqual(rheaMine.lists.find((one) => one.list === "deals")?.total, 1);
        assert.strictEqual(summaryOf(rheaMine, "pipeline")?.count, 1);
        assert.deepStrictEqual(summaryOf(rheaMine, "pipeline")?.sums, [
          { amount: 500_000, currency: "EUR" },
        ]);
        assert.strictEqual(summaryOf(rheaMine, "open-value")?.count, 3);
        assert.deepStrictEqual(summaryOf(rheaMine, "open-value")?.sums, [
          { amount: 630_000, currency: "EUR" },
        ]);
        assert.strictEqual(rheaMine.lists.find((one) => one.list === "clients")?.total, 2);
        assert.strictEqual(summaryOf(rheaMine, "prospect-count")?.count, 2);
        assert.notStrictEqual(rheaMine.stamp, unfiltered.stamp);

        // Passing the unfiltered stamp with focus returns the focused rows, never an empty delta.
        const rheaMineRows = yield* AvalonSpaces.rows(who("rhea"), {
          ...space,
          part: "pipeline",
          narrow: mineFocus,
          sinceSeq: unfiltered.seq,
          sinceStamp: unfiltered.stamp,
          window: 50,
        });
        assert.isUndefined(rheaMineRows.delta);
        assert.strictEqual(rheaMineRows.total, 1);
        assert.strictEqual(rheaMineRows.stamp, rheaMine.stamp);
        assert.deepStrictEqual(
          rheaMineRows.rows.map((row) => row.values.title),
          ["Invented bakery app"],
        );

        // A second focus on the same warm cache returns its own rows, not the prior focus's.
        const studioFocus = { focus: { list: "deals" as const, query: "STUDIO" } };
        const rheaStudio = yield* AvalonSpaces.view(who("rhea"), { ...space, narrow: studioFocus });
        assert.deepStrictEqual(titlesOf(rheaStudio, "deals"), ["Invented studio site"]);
        assert.strictEqual(summaryOf(rheaStudio, "pipeline")?.count, 1);
        assert.strictEqual(summaryOf(rheaStudio, "open-value")?.count, 3);
        assert.deepStrictEqual(summaryOf(rheaStudio, "open-value")?.sums, [
          { amount: 630_000, currency: "EUR" },
        ]);
        const rheaStudioRows = yield* AvalonSpaces.rows(who("rhea"), {
          ...space,
          part: "pipeline",
          narrow: studioFocus,
        });
        assert.deepStrictEqual(
          rheaStudioRows.rows.map((row) => row.values.title),
          ["Invented studio site"],
        );
        assert.strictEqual(rheaStudioRows.total, 1);

        const pageSearch = {
          focus: {
            list: "deals",
            query: "bakery",
            pageSearch: true,
            mine: true,
            where: [{ field: "title", op: "is", value: "Invented bakery app" }],
          },
        } as const;
        const found = yield* AvalonSpaces.view(who("rhea"), { ...space, narrow: pageSearch });
        assert.deepStrictEqual(titlesOf(found, "deals"), ["Invented bakery app"]);
        // Search reaches the other section; the pipeline's title condition and Mine do not.
        assert.deepStrictEqual(titlesOf(found, "clients"), ["Invented Tidewater Bakery"]);
        assert.strictEqual(summaryOf(found, "prospects")?.count, 1);
        assert.strictEqual(summaryOf(found, "prospect-count")?.count, 2);
        const pageRows = yield* AvalonSpaces.rows(who("rhea"), {
          ...space,
          part: "prospects",
          narrow: pageSearch,
          sinceStamp: unfiltered.stamp,
          sinceSeq: unfiltered.seq,
          window: 50,
        });
        assert.strictEqual(pageRows.stamp, found.stamp);
        assert.deepStrictEqual(
          pageRows.rows.map((r) => r.values.title),
          ["Invented Tidewater Bakery"],
        );
        assert.strictEqual(pageRows.total, 1);
        assert.strictEqual(titlesOf(rheaStudio, "clients").length, 2);

        // Returning to unfiltered reads after focused reads never reuses focused cache entries or deltas.
        const afterUnfiltered = yield* AvalonSpaces.view(who("rhea"), space);
        assert.deepStrictEqual(titlesOf(afterUnfiltered, "deals"), [
          "Invented bakery app",
          "Invented loyalty cards",
          "Invented studio site",
        ]);
        assert.strictEqual(summaryOf(afterUnfiltered, "pipeline")?.count, 3);
        const afterUnfilteredRows = yield* AvalonSpaces.rows(who("rhea"), {
          ...space,
          part: "pipeline",
          sinceSeq: rheaMineRows.seq,
          sinceStamp: rheaMineRows.stamp,
          window: 50,
        });
        assert.isUndefined(afterUnfilteredRows.delta);
        assert.strictEqual(afterUnfilteredRows.total, 3);
        assert.strictEqual(afterUnfilteredRows.stamp, unfiltered.stamp);

        // Other readers get their own scoped focus results and untouched figures.
        const zoyaMine = yield* AvalonSpaces.view(who("zoya"), { ...space, narrow: mineFocus });
        assert.deepStrictEqual(titlesOf(zoyaMine, "deals"), [
          "Invented loyalty cards",
          "Invented studio site",
        ]);
        assert.strictEqual(summaryOf(zoyaMine, "pipeline")?.count, 2);
        assert.strictEqual(summaryOf(zoyaMine, "open-value")?.count, 3);
        assert.deepStrictEqual(summaryOf(zoyaMine, "open-value")?.sums, [
          { amount: 130_000, currency: "EUR" },
        ]);

        const zoyaStudio = yield* AvalonSpaces.view(who("zoya"), { ...space, narrow: studioFocus });
        assert.deepStrictEqual(titlesOf(zoyaStudio, "deals"), ["Invented studio site"]);
        assert.strictEqual(summaryOf(zoyaStudio, "pipeline")?.count, 1);
        assert.deepStrictEqual(summaryOf(zoyaStudio, "pipeline")?.sums, [
          { amount: 100_000, currency: "EUR" },
        ]);
        assert.strictEqual(summaryOf(zoyaStudio, "open-value")?.count, 3);
        assert.deepStrictEqual(summaryOf(zoyaStudio, "open-value")?.sums, [
          { amount: 130_000, currency: "EUR" },
        ]);

        const meeraMine = yield* AvalonSpaces.view(who("meera"), { ...space, narrow: mineFocus });
        assert.deepStrictEqual(titlesOf(meeraMine, "deals"), []);
        assert.strictEqual(summaryOf(meeraMine, "pipeline")?.count, 0);
        assert.strictEqual(summaryOf(meeraMine, "open-value")?.count, 3);
        assert.deepStrictEqual(summaryOf(meeraMine, "open-value")?.sums, [
          { amount: 630_000, currency: "EUR" },
        ]);

        const devStudio = yield* AvalonSpaces.view(who("dev"), { ...space, narrow: studioFocus });
        assert.isUndefined(devStudio.lists.find((one) => one.list === "deals"));
        const devRows = yield* AvalonSpaces.rows(who("dev"), {
          ...space,
          part: "pipeline",
          narrow: studioFocus,
        });
        assert.deepStrictEqual(devRows.rows, []);
        assert.strictEqual(devRows.total, 0);
      }).pipe(Effect.provide(layer)),
  );
});

describe("work task client link display in spaces", () => {
  it.effect(
    "batches authorized client links on all pages and never leaks sensitive, unreached, narrowed or disabled clients",
    () =>
      Effect.gen(function* () {
        const {
          sql,
          harbor,
          secondClient: cedar,
          privateClient,
          ownersScopedClient,
          page2SecondTask: page2ClientTask,
          page2PrivateTask,
          ledTask,
          privateLedTask,
          unlinkedTask,
          ninaTask,
          ownersScopeTask,
        } = yield* seedWorkClientFixture({
          secondClientName: "Invented Cedar Labs",
          privateClientName: "Invented Private Client",
          page2SecondTitle: "Page two cedar proof",
          linkEvenFillers: true,
        });

        const harborLink = { key: harbor.key, title: "Invented Harbor Co" };
        const cedarLink = { key: cedar.key, title: "Invented Cedar Labs" };
        const privateLink = { key: privateClient.key, title: "Invented Private Client" };

        // 1. Paged starter Tasks space: owner sees party field and client links across page 1, page 2, and opened page-2 row.
        const ownerPage1 = yield* AvalonSpaces.viewWithMeta(
          who("rhea"),
          { orgId, space: "tasks" },
          AVALON_OWNER_LEVEL,
        );
        const ownerWork = ownerPage1.view.lists.find((one) => one.list === "work")!;
        assert.deepInclude(ownerWork.fields, {
          name: "party",
          label: "Client",
          kind: "link",
          to: "clients",
          writes: false,
        });
        assert.lengthOf(ownerWork.rows, 50);
        assert.strictEqual(ownerWork.nextCursor, "o:50");
        assert.isTrue(ownerPage1.hasSensitive);
        assert.deepStrictEqual(
          ownerWork.rows.find((r) => r.key === ledTask.key)?.values.party,
          harborLink,
        );
        assert.isNull(ownerWork.rows.find((r) => r.key === unlinkedTask.key)?.values.party);
        const ownerPrivateRow = ownerWork.rows.find((r) => r.key === privateLedTask.key)!;
        assert.deepStrictEqual(ownerPrivateRow.values.party, privateLink);
        assert.isTrue(ownerPrivateRow.sensitive);

        const ownerPage2 = yield* AvalonSpaces.rows(who("rhea"), {
          orgId,
          space: "tasks",
          part: "entries",
          cursor: "o:50",
        });
        assert.deepStrictEqual(
          ownerPage2.rows.find((r) => r.key === page2ClientTask.key)?.values.party,
          cedarLink,
        );
        const ownerPage2Private = ownerPage2.rows.find((r) => r.key === page2PrivateTask.key)!;
        assert.deepStrictEqual(ownerPage2Private.values.party, privateLink);
        assert.isTrue(ownerPage2Private.sensitive);

        // Opened record past page 1 (both full and fieldsOnly) also carries party.
        const openedPage2 = yield* AvalonSpaces.view(who("rhea"), {
          orgId,
          space: "tasks",
          openPage: "entry",
          openKey: page2ClientTask.key,
          fieldsOnly: true,
        });
        assert.deepStrictEqual(openedPage2.opened?.[0]?.row.values.party, cedarLink);

        // Focused read matching a page-2 task preserves party.
        const focusedCedar = yield* AvalonSpaces.view(who("rhea"), {
          orgId,
          space: "tasks",
          narrow: { focus: { list: "work", query: "Page two cedar proof" } },
        });
        assert.deepStrictEqual(focusedCedar.lists[0]?.rows[0]?.values.party, cedarLink);

        // 2. Generic unpaged Proof studio-style space (figure + list over work, columns without party):
        // owner gets party on all pages, outline redacts private-client rows, and hasSensitive stays true.
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "tasks",
            rev: 0,
            ops: [
              {
                op: "add",
                into: "home",
                part: {
                  id: "open-proofs",
                  type: "figure",
                  title: "Open proofs",
                  source: { list: "work" },
                  agg: { op: "count" },
                },
              },
              {
                op: "set",
                part: "entries",
                props: { title: "Proofs", columns: ["title", "state", "party"] },
              },
            ],
          })).ok,
        );
        const studioMeta = yield* AvalonSpaces.viewWithMeta(
          who("rhea"),
          { orgId, space: "tasks" },
          AVALON_OWNER_LEVEL,
          true,
        );
        assert.isTrue(studioMeta.hasSensitive);
        const outline = avalonSpaceOutline(studioMeta.view, Date.parse(at));
        assert.notInclude(outline.text, "Invented Private Client");
        const studioPage2 = yield* AvalonSpaces.rows(who("rhea"), {
          orgId,
          space: "tasks",
          part: "entries",
          cursor: "o:50",
        });
        assert.deepStrictEqual(
          studioPage2.rows.find((r) => r.key === page2ClientTask.key)?.values.party,
          cedarLink,
        );

        // Even when the only sensitive-client task sits past page 1, stats.private marks hasSensitive.
        yield* sql`UPDATE avalon_records SET party_id = NULL
          WHERE org_id = ${orgId} AND record_id = ${privateLedTask.recordId}`;
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: "tasks",
            rev: 1,
            restore: 0,
          })).ok,
        );
        const page2OnlySensitive = yield* AvalonSpaces.viewWithMeta(
          who("rhea"),
          { orgId, space: "tasks" },
          AVALON_OWNER_LEVEL,
        );
        assert.isFalse(
          page2OnlySensitive.view.lists[0]!.rows.some((r) => r.key === page2PrivateTask.key),
        );
        assert.isTrue(page2OnlySensitive.hasSensitive);
        yield* sql`UPDATE avalon_records SET party_id = ${privateClient.recordId}
          WHERE org_id = ${orgId} AND record_id = ${privateLedTask.recordId}`;

        // 3. Teammate with sees_clients = 1 (zoya): sees non-sensitive clients across pages, never privateClient.
        const zoyaMeta = yield* AvalonSpaces.viewWithMeta(
          who("zoya"),
          { orgId, space: "tasks" },
          viewerOfPeople([id("zoya")]),
        );
        const zoyaRows = zoyaMeta.view.lists[0]!.rows;
        assert.isFalse(zoyaMeta.hasSensitive);
        assert.deepStrictEqual(
          zoyaRows.find((r) => r.key === ledTask.key)?.values.party,
          harborLink,
        );
        assert.isNull(zoyaRows.find((r) => r.key === privateLedTask.key)?.values.party);
        assert.isNull(zoyaRows.find((r) => r.key === ownersScopeTask.key)?.values.party);
        assert.isUndefined(zoyaRows.find((r) => r.key === privateLedTask.key)?.sensitive);
        const zoyaPage2 = yield* AvalonSpaces.rows(who("zoya"), {
          orgId,
          space: "tasks",
          part: "entries",
          cursor: "o:50",
        });
        assert.deepStrictEqual(
          zoyaPage2.rows.find((r) => r.key === page2ClientTask.key)?.values.party,
          cedarLink,
        );
        assert.isNull(zoyaPage2.rows.find((r) => r.key === page2PrivateTask.key)?.values.party);
        assert.notInclude(JSON.stringify(zoyaMeta.view), "Invented Private Client");
        assert.notInclude(JSON.stringify(zoyaMeta.view), privateClient.key);
        assert.notInclude(JSON.stringify(zoyaMeta.view), "Invented Owners Scope Co");
        assert.notInclude(JSON.stringify(zoyaMeta.view), ownersScopedClient.key);
        assert.notInclude(JSON.stringify(zoyaPage2), "Invented Private Client");
        assert.notInclude(JSON.stringify(zoyaPage2), privateClient.key);

        // 4. Without sees_clients (dev), on projects or leading one: no client field and no names.
        const devView = yield* AvalonSpaces.view(who("dev"), { orgId, space: "tasks" });
        assert.isFalse(devView.lists[0]!.fields.some((f) => f.name === "party"));
        const devLed = devView.lists[0]!.rows.find((r) => r.key === ledTask.key)!;
        assert.isFalse("party" in devLed.values);
        assert.notInclude(JSON.stringify(devView), "Invented Harbor Co");
        assert.notInclude(JSON.stringify(devView), "Invented Private Client");

        // 5. Teammate without sees_clients and on no project (nina): party field and values omitted entirely.
        const ninaView = yield* AvalonSpaces.view(who("nina"), { orgId, space: "tasks" });
        assert.isFalse(ninaView.lists[0]!.fields.some((f) => f.name === "party"));
        const ninaRow = ninaView.lists[0]!.rows.find((r) => r.key === ninaTask.key)!;
        assert.isFalse("party" in ninaRow.values);
        assert.notInclude(JSON.stringify(ninaView), "Invented Harbor Co");
        assert.notInclude(JSON.stringify(ninaView), harbor.key);

        // 6. Narrowed / shared-turn viewers:
        // [zoya, mira] (both sees_clients = 1) see harbor, never privateClient.
        const sharedClients = yield* AvalonSpaces.viewWithMeta(
          who("zoya"),
          { orgId, space: "tasks" },
          viewerOfPeople([id("zoya"), id("mira")]),
        );
        assert.isFalse(sharedClients.hasSensitive);
        assert.deepStrictEqual(
          sharedClients.view.lists[0]!.rows.find((r) => r.key === ledTask.key)?.values.party,
          harborLink,
        );
        assert.isNull(
          sharedClients.view.lists[0]!.rows.find((r) => r.key === privateLedTask.key)?.values.party,
        );
        assert.notInclude(JSON.stringify(sharedClients.view), "Invented Private Client");

        // [zoya, dev] (dev lacks sees_clients even though dev leads ledProject): party omitted everywhere.
        const sharedNarrowed = yield* AvalonSpaces.viewWithMeta(
          who("zoya"),
          { orgId, space: "tasks" },
          viewerOfPeople([id("zoya"), id("dev")]),
        );
        assert.isFalse(sharedNarrowed.view.lists[0]!.fields.some((f) => f.name === "party"));
        assert.isFalse(
          "party" in sharedNarrowed.view.lists[0]!.rows.find((r) => r.key === ledTask.key)!.values,
        );
        assert.notInclude(JSON.stringify(sharedNarrowed.view), "Invented Harbor Co");
        assert.notInclude(JSON.stringify(sharedNarrowed.view), harbor.key);

        // 7. Keyed owner viewer: sees non-sensitive clients, withholds tasks linked to sensitive clients, and stays unmarked.
        const keyedOwner = yield* AvalonSpaces.viewWithMeta(
          who("rhea"),
          { orgId, space: "tasks" },
          keyedViewer(AVALON_OWNER_LEVEL),
        );
        assert.isFalse(keyedOwner.hasSensitive);
        assert.deepStrictEqual(
          keyedOwner.view.lists[0]!.rows.find((r) => r.key === ledTask.key)?.values.party,
          harborLink,
        );
        assert.isUndefined(
          keyedOwner.view.lists[0]!.rows.find((r) => r.key === privateLedTask.key),
        );
        assert.notInclude(JSON.stringify(keyedOwner.view), "Invented Private Client");
        assert.notInclude(JSON.stringify(keyedOwner.view), privateClient.key);

        // 8. Editing party via AvalonSpaces.change remains refused.
        yield* Effect.flip(
          AvalonSpaces.change(caller("rhea"), {
            orgId,
            space: "tasks",
            change: {
              _tag: "edit",
              list: "work",
              key: ledTask.key,
              rev: ledTask.rev,
              values: { party: cedar.key },
            },
          }),
        );

        // 9. Turning the Clients section off hides party field and values for everyone (including owner and lead).
        const shell = yield* AvalonShell.AvalonShell;
        const { rev } = yield* shell.get(orgId);
        yield* shell.set(orgId, id("rhea"), rev, [{ id: "clients", on: false }]);

        for (const name of ["rhea", "zoya", "dev"]) {
          const offView = yield* AvalonSpaces.view(who(name), { orgId, space: "tasks" });
          assert.isFalse(
            offView.lists[0]!.fields.some((f) => f.name === "party"),
            name,
          );
          assert.isTrue(
            offView.lists[0]!.rows.every((r) => !("party" in r.values)),
            name,
          );
          assert.notInclude(JSON.stringify(offView), "Invented Harbor Co", name);
          assert.notInclude(JSON.stringify(offView), "Invented Private Client", name);
          const offPage2 = yield* AvalonSpaces.rows(who(name), {
            orgId,
            space: "tasks",
            part: "entries",
            cursor: "o:50",
          });
          assert.isTrue(
            offPage2.rows.every((r) => !("party" in r.values)),
            `${name} page 2`,
          );
          assert.notInclude(JSON.stringify(offPage2), "Invented Cedar Labs", name);
        }
      }).pipe(Effect.provide(layer)),
  );
});

describe("server-side paging for focused Tasks Space", () => {
  it.effect(
    "pages 5,000-row Tasks Space in SQL for Mine/Team, state filters, searches, Unicode, residual fallback, stale and reverse paths",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
          VALUES ('chief', ${orgId}, 'Chief Steward', 'lead', 'rhea', ${at})`;
        yield* Work.create([owner], { orgId, clientRequestId: "work-seed", title: "First" });
        yield* sql`WITH RECURSIVE many(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM many WHERE n<5000)
          INSERT INTO avalon_records (org_id,record_id,register_id,key,title,state,owner_kind,owner_id,side,category,sensitive,confirmed,notes,fields_json,rev,created_by_kind,created_by_id,origin_key,created_at,updated_at)
          SELECT ${orgId}, 'work-'||n, 'work', 'W-'||(n+1),'Example '||n,
            CASE WHEN n%2=0 THEN 'done' ELSE 'open' END,
            'person', CASE WHEN n%4=1 THEN 'rhea' ELSE 'dev' END,
            'ours','task',0,1,'','{}',1,'person','rhea','example-'||n,n,n FROM many`;
        // Special rows past page 1 (outside 11..119 Quartz Batch range): Unicode fold targets, non-ASCII, SQL wildcards, agent owner, due date, sensitive, dropped, unconfirmed.
        yield* sql`UPDATE avalon_records SET title = 'Invented AB\u0130 Audit', state = 'waiting', owner_id = 'rhea'
          WHERE org_id = ${orgId} AND key = 'W-1002'`;
        yield* sql`UPDATE avalon_records SET title = 'Invented \u0130stanbul Plan', state = 'waiting', owner_id = 'rhea'
          WHERE org_id = ${orgId} AND key = 'W-1004'`;
        yield* sql`UPDATE avalon_records SET title = 'Invented \u212Aelvin Calibration', state = 'doing', owner_id = 'rhea'
          WHERE org_id = ${orgId} AND key = 'W-1006'`;
        yield* sql`UPDATE avalon_records SET title = 'Invented CAF\u00C9 Roast', state = 'waiting', owner_id = 'rhea',
            due_at = ${Date.parse("2026-12-15T10:30:00.000Z")}
          WHERE org_id = ${orgId} AND key = 'W-1008'`;
        yield* sql`UPDATE avalon_records SET title = 'Invented Caf\u00E9 Closed', state = 'done', owner_id = 'rhea'
          WHERE org_id = ${orgId} AND key = 'W-1010'`;
        yield* sql`UPDATE avalon_records SET title = 'Invented M\u00DCNCHEN Dispatch', state = 'doing', owner_id = 'dev'
          WHERE org_id = ${orgId} AND key = 'W-1012'`;
        yield* sql`UPDATE avalon_records SET title = 'Invented 100%_literal\\check', state = 'waiting', owner_id = 'rhea'
          WHERE org_id = ${orgId} AND key = 'W-1014'`;
        yield* sql`UPDATE avalon_records SET title = 'Invented Steward Task', state = 'waiting', owner_kind = 'agent', owner_id = 'chief'
          WHERE org_id = ${orgId} AND key = 'W-1016'`;
        // 60 waiting batch rows for rhea (55 past page 1 + 5 inside page 1), plus 1 sensitive row on page 2.
        yield* sql`UPDATE avalon_records
          SET state = 'waiting', owner_kind = 'person', owner_id = 'rhea',
            title = 'Invented Quartz Batch ' || record_id,
            due_at = CASE WHEN updated_at <= 31 THEN ${Date.parse("2026-12-10T00:00:00.000Z")} ELSE ${Date.parse("2026-12-25T00:00:00.000Z")} END
          WHERE org_id = ${orgId} AND register_id = 'work' AND state = 'open'
            AND ((updated_at BETWEEN 11 AND 119) OR (updated_at BETWEEN 4991 AND 4999))`;
        yield* sql`UPDATE avalon_records SET sensitive = 1
          WHERE org_id = ${orgId} AND register_id = 'work' AND updated_at = 11`;
        // 5 waiting Quartz Batch rows for dev (excluded by rhea's mine, matched by dev's mine and all-owners).
        yield* sql`UPDATE avalon_records
          SET owner_id = 'dev', state = 'waiting', title = 'Invented Quartz Batch ' || record_id
          WHERE org_id = ${orgId} AND register_id = 'work' AND state = 'open'
            AND updated_at BETWEEN 301 AND 309`;
        // Dropped, unconfirmed, and wrong-state rows matching the same query must never appear.
        yield* sql`UPDATE avalon_records SET state = 'dropped', title = 'Invented Quartz Batch Dropped'
          WHERE org_id = ${orgId} AND key = 'W-202'`;
        yield* sql`UPDATE avalon_records SET confirmed = 0, state = 'waiting', title = 'Invented Quartz Batch Draft'
          WHERE org_id = ${orgId} AND key = 'W-204'`;
        yield* sql`UPDATE avalon_records SET state = 'open', owner_id = 'rhea', title = 'Invented Quartz Batch Wrong State'
          WHERE org_id = ${orgId} AND key = 'W-206'`;
        yield* scopesNamed(orgId);

        const base = { orgId, space: "tasks" } as const;
        const rheaFields = (yield* workFields(orgId, AVALON_OWNER_LEVEL, "work"))!;
        // The Status column, its filter and group headings say what the Tasks list says.
        assert.deepStrictEqual(
          rheaFields.find((field) => field.name === "state")?.options?.map((option) => option.name),
          ["Not started", "In progress", "Waiting", "Done", "Dropped"],
        );
        const names = yield* toolNamesOf(orgId, null);

        // 1. Prove server-side paging materializes <= 50 rows on 5,000-row dataset for Mine, state and search.
        const mineFocus = { list: "work" as const, mine: true };
        const minePlan = planWorkFocus({
          list: "work",
          fields: rheaFields,
          focus: mineFocus,
          me: "person:rhea",
          names,
          extra: [],
        });
        assert.strictEqual(minePlan.kind, "exact");
        const mineDirect = yield* workRows(
          orgId,
          AVALON_OWNER_LEVEL,
          "work",
          { offset: 0, limit: 50, focus: minePlan },
          [],
        );
        assert.lengthOf(mineDirect.rows, 50);
        assert.isAbove(mineDirect.page?.total ?? 0, 1000);

        const mineView = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: mineFocus },
        });
        assert.lengthOf(mineView.lists[0]!.rows, 50);
        assert.strictEqual(mineView.lists[0]?.total, mineDirect.page?.total);
        assert.strictEqual(
          mineView.summaries?.find((s) => s.id === "entries")?.count,
          mineDirect.page?.total,
        );
        assert.strictEqual(mineView.lists[0]?.nextCursor, "o:50");
        assert.isTrue(mineView.lists[0]!.rows.every((row) => row.values.owner === "person:rhea"));

        // Reverse path: Mine -> Team (mine: false and clearing focus) restores full team count.
        const teamView = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", mine: false } },
        });
        const clearedView = yield* AvalonSpaces.view(who("rhea"), base);
        assert.strictEqual(teamView.lists[0]?.total, clearedView.lists[0]?.total);
        assert.isAbove(teamView.lists[0]?.total ?? 0, mineView.lists[0]?.total ?? 0);
        assert.notStrictEqual(mineView.stamp, clearedView.stamp);

        // 2. Common state filters (is, in, not, has, set, empty, done) + owner filters.
        const stateIn = {
          focus: {
            list: "work" as const,
            where: [{ field: "state", op: "in" as const, value: ["doing", "waiting"] }],
          },
        };
        const stateInView = yield* AvalonSpaces.view(who("rhea"), { ...base, narrow: stateIn });
        const stateInPage2 = yield* AvalonSpaces.rows(who("rhea"), {
          ...base,
          part: "entries",
          narrow: stateIn,
          cursor: "o:50",
        });
        assert.lengthOf(stateInView.lists[0]!.rows, 50);
        assert.strictEqual(stateInView.lists[0]?.total, 72);
        assert.strictEqual(stateInPage2.total, 72);
        assert.lengthOf(stateInPage2.rows, 22);
        assert.isNull(stateInPage2.nextCursor);
        assert.isTrue(
          [...stateInView.lists[0]!.rows, ...stateInPage2.rows].every(
            (row) => row.values.state === "doing" || row.values.state === "waiting",
          ),
        );

        const stateDone = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", where: [{ field: "state", op: "is", value: "done" }] } },
        });
        assert.strictEqual(stateDone.lists[0]?.total, 0);
        assert.strictEqual(stateDone.summaries?.find((s) => s.id === "entries")?.count, 0);

        const stateEmpty = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", where: [{ field: "state", op: "empty" }] } },
        });
        assert.strictEqual(stateEmpty.lists[0]?.total, 0);

        const stateHas = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: {
            focus: { list: "work", where: [{ field: "state", op: "has", value: "wait" }] },
          },
        });
        assert.strictEqual(stateHas.lists[0]?.total, 70);

        const ownerAgent = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: {
            focus: { list: "work", where: [{ field: "owner", op: "is", value: "agent:chief" }] },
          },
        });
        assert.deepStrictEqual(
          ownerAgent.lists[0]!.rows.map((row) => row.key),
          ["W-1016"],
        );

        // 3. Focused searches: case-insensitive key, person display name, agent display name, literal SQL wildcards, date ISO, whitespace-only.
        const byKey = { focus: { list: "work" as const, query: "w-1002" } };
        const keyView = yield* AvalonSpaces.view(who("rhea"), { ...base, narrow: byKey });
        const keyPage = yield* AvalonSpaces.rows(who("rhea"), {
          ...base,
          part: "entries",
          narrow: byKey,
        });
        assert.deepStrictEqual(
          keyView.lists[0]!.rows.map((row) => row.key),
          ["W-1002"],
        );
        assert.strictEqual(keyView.lists[0]?.total, 1);
        assert.strictEqual(keyView.lists[0]?.more, 0);
        assert.isNull(keyView.lists[0]?.nextCursor);
        assert.strictEqual(keyView.summaries?.find((s) => s.id === "entries")?.count, 1);
        assert.deepStrictEqual(
          keyPage.rows.map((row) => row.key),
          ["W-1002"],
        );
        assert.strictEqual(keyPage.total, 1);
        assert.isNull(keyPage.nextCursor);

        const byPersonName = { focus: { list: "work" as const, query: "DeV" } };
        const namedView = yield* AvalonSpaces.view(who("rhea"), { ...base, narrow: byPersonName });
        const namedPage = yield* AvalonSpaces.rows(who("rhea"), {
          ...base,
          part: "entries",
          narrow: byPersonName,
        });
        const [devCount] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n
          FROM avalon_records
          WHERE org_id = ${orgId} AND register_id = 'work'
            AND owner_kind = 'person' AND owner_id = 'dev'
            AND state NOT IN ('done', 'dropped') AND confirmed = 1`;
        assert.strictEqual(namedPage.total, devCount!.n);
        assert.strictEqual(namedView.lists[0]?.total, devCount!.n);
        assert.deepStrictEqual(namedView.lists[0]?.rows, namedPage.rows);
        assert.isTrue(namedPage.rows.every((row) => row.values.owner === "person:dev"));

        const byAgent = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", query: "chief steward" } },
        });
        assert.deepStrictEqual(
          byAgent.lists[0]!.rows.map((row) => row.key),
          ["W-1016"],
        );

        const literalWildcard = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", query: "100%_LITERAL\\" } },
        });
        assert.deepStrictEqual(
          literalWildcard.lists[0]!.rows.map((row) => row.key),
          ["W-1014"],
        );

        const byDate = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", query: "2026-12-15" } },
        });
        assert.deepStrictEqual(
          byDate.lists[0]!.rows.map((row) => row.key),
          ["W-1008"],
        );

        const whitespaceQuery = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", query: "   " } },
        });
        assert.strictEqual(whitespaceQuery.lists[0]?.total, clearedView.lists[0]?.total);

        // 4. Combined mine + state + query across pages + page-2 sensitive detection + held-window refresh + openKey.
        const quartzFocus = {
          focus: {
            list: "work" as const,
            mine: true,
            query: "QUARTZ BATCH",
            where: [{ field: "state", op: "is" as const, value: "waiting" }],
          },
        };
        const quartzMeta = yield* AvalonSpaces.viewWithMeta(
          who("rhea"),
          { ...base, narrow: quartzFocus, openPage: "entry", openKey: "W-1010" },
          AVALON_OWNER_LEVEL,
        );
        assert.lengthOf(quartzMeta.view.lists[0]!.rows, 50);
        assert.strictEqual(quartzMeta.view.lists[0]?.total, 60);
        assert.strictEqual(quartzMeta.view.lists[0]?.nextCursor, "o:50");
        // Page-2 sensitive row marks hasSensitive even though page 1 contains only non-sensitive rows.
        assert.isFalse(quartzMeta.view.lists[0]!.rows.some((row) => row.sensitive === true));
        assert.isTrue(quartzMeta.hasSensitive);
        // Out-of-focus / done openKey still resolves in opened.
        assert.strictEqual(quartzMeta.view.opened?.[0]?.row.key, "W-1010");
        const quartzPage2 = yield* AvalonSpaces.rows(who("rhea"), {
          ...base,
          part: "entries",
          narrow: quartzFocus,
          cursor: "o:50",
        });
        assert.lengthOf(quartzPage2.rows, 10);
        assert.strictEqual(quartzPage2.total, 60);
        assert.isNull(quartzPage2.nextCursor);
        const allQuartz = [...quartzMeta.view.lists[0]!.rows, ...quartzPage2.rows];
        assert.strictEqual(new Set(allQuartz.map((row) => row.key)).size, 60);
        assert.isFalse(allQuartz.some((row) => row.key === "W-206"));
        assert.isTrue(
          allQuartz.every(
            (row) =>
              row.values.owner === "person:rhea" &&
              row.values.state === "waiting" &&
              typeof row.values.title === "string" &&
              row.values.title.includes("Quartz Batch"),
          ),
        );

        // Dropping mine includes dev's 5 waiting Quartz Batch tasks; dev with mine:true sees only their own 5.
        const allOwnersQuartz = {
          focus: {
            list: "work" as const,
            query: "QUARTZ BATCH",
            where: [{ field: "state", op: "is" as const, value: "waiting" }],
          },
        };
        assert.strictEqual(
          (yield* AvalonSpaces.view(who("rhea"), { ...base, narrow: allOwnersQuartz })).lists[0]
            ?.total,
          65,
        );
        assert.strictEqual(
          (yield* AvalonSpaces.rows(who("rhea"), {
            ...base,
            part: "entries",
            narrow: allOwnersQuartz,
          })).total,
          65,
        );
        const devQuartzView = yield* AvalonSpaces.view(who("dev"), {
          ...base,
          narrow: quartzFocus,
        });
        assert.lengthOf(devQuartzView.lists[0]!.rows, 5);
        assert.strictEqual(devQuartzView.lists[0]?.total, 5);
        assert.strictEqual(devQuartzView.lists[0]?.more, 0);
        assert.isNull(devQuartzView.lists[0]?.nextCursor);
        assert.strictEqual(devQuartzView.summaries?.find((s) => s.id === "entries")?.count, 5);
        assert.isTrue(
          devQuartzView.lists[0]!.rows.every((row) => row.values.owner === "person:dev"),
        );
        const devQuartzRows = yield* AvalonSpaces.rows(who("dev"), {
          ...base,
          part: "entries",
          narrow: quartzFocus,
        });
        assert.deepStrictEqual(devQuartzRows.rows, devQuartzView.lists[0]!.rows);
        assert.strictEqual(devQuartzRows.total, 5);
        assert.isNull(devQuartzRows.nextCursor);

        // Non-sensitive focused match stays hasSensitive = false.
        const cleanMeta = yield* AvalonSpaces.viewWithMeta(
          who("rhea"),
          { ...base, narrow: { focus: { list: "work", query: "Steward Task" } } },
          AVALON_OWNER_LEVEL,
        );
        assert.isFalse(cleanMeta.hasSensitive);

        // Held-window refresh at offset 0 returns all 60 focused rows with delta undefined.
        const quartzRefresh = yield* AvalonSpaces.rows(who("rhea"), {
          ...base,
          part: "entries",
          narrow: quartzFocus,
          sinceSeq: quartzMeta.view.seq,
          sinceStamp: clearedView.stamp,
          window: 100,
          limit: 50,
        });
        assert.isUndefined(quartzRefresh.delta);
        assert.lengthOf(quartzRefresh.rows, 60);
        assert.strictEqual(quartzRefresh.total, 60);
        assert.isNull(quartzRefresh.nextCursor);
        assert.strictEqual(quartzRefresh.stamp, quartzMeta.view.stamp);

        // Stale cursor past end returns empty page cleanly; malformed cursor fails with invalid_state.
        const pastEnd = yield* AvalonSpaces.rows(who("rhea"), {
          ...base,
          part: "entries",
          narrow: quartzFocus,
          cursor: "o:500",
        });
        assert.deepStrictEqual(pastEnd.rows, []);
        assert.strictEqual(pastEnd.total, 60);
        assert.isNull(pastEnd.nextCursor);
        const badCursor = yield* Effect.flip(
          AvalonSpaces.rows(who("rhea"), {
            ...base,
            part: "entries",
            narrow: quartzFocus,
            cursor: "stale-token",
          }),
        );
        assert.strictEqual(
          isChatError(badCursor) ? badCursor.reason : "unexpected",
          "invalid_state",
        );

        // 5. Unicode behavior: ASCII queries hitting U+0130 (İ) & U+212A (K), and non-ASCII fallback (CAFÉ, MÜNCHEN).
        const abi = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", query: "abi" } },
        });
        assert.deepStrictEqual(
          abi.lists[0]!.rows.map((row) => row.key),
          ["W-1002"],
        );
        const ist = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", query: "ist" } },
        });
        assert.isFalse(ist.lists[0]!.rows.some((row) => row.key === "W-1004"));
        const kelvin = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", query: "kelvin" } },
        });
        assert.deepStrictEqual(
          kelvin.lists[0]!.rows.map((row) => row.key),
          ["W-1006"],
        );

        // Non-ASCII queries use exact fallback, exclude done consistently, and preserve openKey.
        const cafeFocus = { focus: { list: "work" as const, query: "caf\u00E9" } };
        const cafeView = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: cafeFocus,
          openPage: "entry",
          openKey: "W-1010",
        });
        const cafeRows = yield* AvalonSpaces.rows(who("rhea"), {
          ...base,
          part: "entries",
          narrow: cafeFocus,
        });
        assert.deepStrictEqual(
          cafeView.lists[0]!.rows.map((row) => row.key),
          ["W-1008"],
        );
        assert.strictEqual(cafeView.lists[0]?.total, 1);
        assert.strictEqual(cafeView.summaries?.find((s) => s.id === "entries")?.count, 1);
        assert.deepStrictEqual(cafeRows.rows, cafeView.lists[0]!.rows);
        assert.strictEqual(cafeRows.total, 1);
        assert.strictEqual(cafeView.opened?.[0]?.row.key, "W-1010");

        const munchen = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", query: "m\u00FCnchen" } },
        });
        assert.deepStrictEqual(
          munchen.lists[0]!.rows.map((row) => row.key),
          ["W-1012"],
        );

        // 6. Exact residual filtering (due before + mine + state, unknown field -> empty while keeping openKey).
        const dueFocus = {
          focus: {
            list: "work" as const,
            mine: true,
            where: [
              { field: "state", op: "is" as const, value: "waiting" },
              { field: "due", op: "before" as const, value: "2026-12-20" },
            ],
          },
        };
        const dueView = yield* AvalonSpaces.view(who("rhea"), { ...base, narrow: dueFocus });
        const dueRows = yield* AvalonSpaces.rows(who("rhea"), {
          ...base,
          part: "entries",
          narrow: dueFocus,
        });
        // 11..31 odd = 11 Quartz Batch rows due 2026-12-10 + W-1008 due 2026-12-15 = 12 rows.
        assert.strictEqual(dueView.lists[0]?.total, 12);
        assert.strictEqual(dueRows.total, 12);
        assert.deepStrictEqual(dueRows.rows, dueView.lists[0]!.rows);

        const unknownFieldView = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: {
            focus: { list: "work", where: [{ field: "noSuchField", op: "is", value: "x" }] },
          },
          openPage: "entry",
          openKey: "W-1008",
        });
        assert.strictEqual(unknownFieldView.lists[0]?.total, 0);
        assert.strictEqual(unknownFieldView.opened?.[0]?.row.key, "W-1008");

        // Custom space field on work: Mine/state stays exact SQL-paged; custom-field filter and search use exact fallback.
        const addedField = yield* AvalonSpaces.shape(caller("rhea"), {
          ...base,
          team: true,
          rev: 0,
          field: {
            _tag: "add",
            list: "work",
            kind: "choice",
            label: "Priority",
            choices: ["UrgentTier", "NormalTier"],
          },
        });
        assert.isTrue(addedField.ok);
        const withCustom = yield* AvalonSpaces.view(who("rhea"), base);
        const customFieldName = withCustom.team?.fields?.[0]?.name;
        assert.isDefined(customFieldName);
        yield* sql`UPDATE avalon_records SET fields_json = ${JSON.stringify({ [customFieldName!]: "UrgentTier" })}
          WHERE org_id = ${orgId} AND key = 'W-1016'`;
        assert.strictEqual(
          planWorkFocus({
            list: "work",
            fields: withCustom.lists[0]!.fields,
            focus: {
              list: "work",
              mine: true,
              where: [{ field: "state", op: "is", value: "waiting" }],
            },
            me: "person:rhea",
            names,
            extra: withCustom.team!.fields!,
          }).kind,
          "exact",
        );
        const customWhereView = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: {
            focus: {
              list: "work",
              where: [{ field: customFieldName!, op: "is", value: "UrgentTier" }],
            },
          },
        });
        assert.deepStrictEqual(
          customWhereView.lists[0]!.rows.map((row) => row.key),
          ["W-1016"],
        );
        const customQueryView = yield* AvalonSpaces.view(who("rhea"), {
          ...base,
          narrow: { focus: { list: "work", query: "urgenttier" } },
        });
        assert.deepStrictEqual(
          customQueryView.lists[0]!.rows.map((row) => row.key),
          ["W-1016"],
        );
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller("rhea"), {
            ...base,
            team: true,
            rev: 1,
            field: { _tag: "retire", name: customFieldName!, retired: true },
          })).ok,
        );

        // 7. Reverse mutation path: closing a focused task drops it; reopening brings it back.
        const firstQuartz = quartzMeta.view.lists[0]!.rows[0]!;
        const closed = yield* Work.update([owner], {
          orgId,
          key: firstQuartz.key,
          rev: firstQuartz.rev,
          state: "done",
        });
        assert.strictEqual(
          (yield* AvalonSpaces.view(who("rhea"), { ...base, narrow: quartzFocus })).lists[0]?.total,
          59,
        );
        yield* Work.update([owner], {
          orgId,
          key: closed.key,
          rev: closed.rev,
          state: "waiting",
        });
        assert.strictEqual(
          (yield* AvalonSpaces.view(who("rhea"), { ...base, narrow: quartzFocus })).lists[0]?.total,
          60,
        );

        // 8. Summary & figure independence + restore reverse path.
        const withFigure = yield* AvalonSpaces.shape(caller("rhea"), {
          ...base,
          ops: [
            {
              op: "add",
              into: "home",
              part: {
                id: "open-tasks-fig",
                type: "figure",
                source: { list: "work", where: [{ field: "state", op: "not", value: "done" }] },
                agg: { op: "count" },
              },
            },
          ],
        });
        assert.isTrue(withFigure.ok);
        const figView = yield* AvalonSpaces.view(who("rhea"), { ...base, narrow: quartzFocus });
        assert.strictEqual(figView.summaries?.find((s) => s.id === "entries")?.count, 60);
        assert.strictEqual(
          figView.summaries?.find((s) => s.id === "open-tasks-fig")?.count,
          clearedView.lists[0]?.total,
        );
        const figRowsPage2 = yield* AvalonSpaces.rows(who("rhea"), {
          ...base,
          part: "entries",
          narrow: quartzFocus,
          cursor: "o:50",
        });
        assert.lengthOf(figRowsPage2.rows, 10);
        assert.strictEqual(figRowsPage2.total, 60);
        assert.isTrue((yield* AvalonSpaces.shape(caller("rhea"), { ...base, restore: 0 })).ok);
        assert.strictEqual(
          (yield* AvalonSpaces.view(who("rhea"), { ...base, narrow: quartzFocus })).lists[0]?.total,
          60,
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "searches Tasks Space by readable client under every viewer ACL, keyed scope and Clients section toggle",
    () =>
      Effect.gen(function* () {
        const {
          harbor,
          privateClient,
          ownersScopedClient,
          page2SecondTask: page2KelvinTask,
          page2PrivateTask,
          ledTask,
          sideTask,
          stealthTask,
          privateLedTask,
          ownersScopeTask,
          ninaTask,
        } = yield* seedWorkClientFixture({
          secondClientName: "Invented \u212Aelvin Studio",
          privateClientName: "Invented Private Vault",
          page2SecondTitle: "Page two studio work",
          linkEvenFillers: false,
        });

        const searchKeys = (
          personName: string,
          query: string,
          viewer?: Parameters<typeof AvalonSpaces.viewWithMeta>[2],
        ) =>
          Effect.gen(function* () {
            const narrow = { focus: { list: "work" as const, query } };
            const meta = viewer
              ? yield* AvalonSpaces.viewWithMeta(
                  who(personName),
                  { orgId, space: "tasks", narrow },
                  viewer,
                )
              : {
                  view: yield* AvalonSpaces.view(who(personName), {
                    orgId,
                    space: "tasks",
                    narrow,
                  }),
                  hasSensitive: false,
                };
            return {
              keys: meta.view.lists[0]!.rows.map((row) => row.key).sort(),
              total: meta.view.lists[0]?.total,
              hasSensitive: meta.hasSensitive,
            };
          });

        const zoyaViewer = viewerOfPeople([id("zoya")]);
        const keyedOwner = keyedViewer(AVALON_OWNER_LEVEL);
        const keyedZoya = keyedViewer(zoyaViewer);
        const sharedClients = viewerOfPeople([id("zoya"), id("mira")]);
        const sharedNarrowed = viewerOfPeople([id("zoya"), id("dev")]);
        const allHarbor = [ledTask.key, sideTask.key, stealthTask.key, ninaTask.key];
        const teamHarbor = [ledTask.key, sideTask.key, stealthTask.key];

        const searchCases: ReadonlyArray<
          readonly [
            string,
            string,
            string,
            ReadonlyArray<string>,
            Parameters<typeof AvalonSpaces.viewWithMeta>[2]?,
            boolean?,
          ]
        > = [
          ["owner harbor", "rhea", "Harbor Co", allHarbor, AVALON_OWNER_LEVEL],
          ["owner harbor key", "rhea", harbor.key, allHarbor, AVALON_OWNER_LEVEL],
          ["owner kelvin", "rhea", "kelvin", [page2KelvinTask.key], AVALON_OWNER_LEVEL],
          [
            "owner private",
            "rhea",
            "Private Vault",
            [page2PrivateTask.key, privateLedTask.key],
            AVALON_OWNER_LEVEL,
            true,
          ],
          ["zoya harbor", "zoya", "Harbor Co", teamHarbor, zoyaViewer],
          ["zoya kelvin", "zoya", "kelvin", [page2KelvinTask.key], zoyaViewer],
          ["zoya private title", "zoya", "Private Vault", [], zoyaViewer, false],
          ["zoya private key", "zoya", privateClient.key, [], zoyaViewer, false],
          ["zoya owners scope", "zoya", "Owners Scope", [], zoyaViewer, false],
          ["zoya owners key", "zoya", ownersScopedClient.key, [], zoyaViewer, false],
          ["zoya task title", "zoya", "Epsilon", [ownersScopeTask.key], zoyaViewer],
          // Dev leads one Harbor project and is on another: without Clients, no client name finds them.
          ["dev harbor", "dev", "Harbor Co", []],
          ["dev harbor key", "dev", harbor.key, []],
          ["dev private", "dev", "Private Vault", []],
          ["nina harbor", "nina", "Harbor Co", []],
          ["shared [zoya,mira] harbor", "zoya", "Harbor Co", teamHarbor, sharedClients],
          ["shared [zoya,mira] private", "zoya", "Private Vault", [], sharedClients],
          ["shared [zoya,dev] harbor", "zoya", "Harbor Co", [], sharedNarrowed],
          [
            "keyed owner harbor",
            "rhea",
            "Harbor Co",
            [ledTask.key, sideTask.key, ninaTask.key],
            keyedOwner,
            false,
          ],
          ["keyed owner private", "rhea", "Private Vault", [], keyedOwner, false],
          ["keyed zoya harbor", "zoya", "Harbor Co", [ledTask.key, sideTask.key], keyedZoya, false],
          ["keyed zoya private", "zoya", "Private Vault", [], keyedZoya],
        ];
        for (const [
          label,
          personName,
          query,
          expectedKeys,
          viewer,
          expectedSensitive,
        ] of searchCases) {
          const hit = yield* searchKeys(personName, query, viewer);
          assert.deepStrictEqual(hit.keys, [...expectedKeys].sort(), label);
          if (expectedSensitive !== undefined) {
            assert.strictEqual(hit.hasSensitive, expectedSensitive, label);
          }
        }

        const ninaPartyWhere = yield* AvalonSpaces.view(who("nina"), {
          orgId,
          space: "tasks",
          narrow: { focus: { list: "work", where: [{ field: "party", op: "set" }] } },
        });
        assert.strictEqual(ninaPartyWhere.lists[0]?.total, 0);

        // Clients section OFF -> 0 matches for everyone; Clients section ON (reverse) -> matches restored.
        const shell = yield* AvalonShell.AvalonShell;
        const { rev } = yield* shell.get(orgId);
        yield* shell.set(orgId, id("rhea"), rev, [{ id: "clients", on: false }]);
        for (const name of ["rhea", "zoya", "dev"]) {
          assert.deepStrictEqual((yield* searchKeys(name, "Harbor Co")).keys, [], `${name} off`);
        }
        yield* shell.set(orgId, id("rhea"), rev + 1, [{ id: "clients", on: true }]);
        assert.deepStrictEqual(
          (yield* searchKeys("zoya", "Harbor Co")).keys,
          [ledTask.key, sideTask.key, stealthTask.key].sort(),
        );
        assert.deepStrictEqual((yield* searchKeys("zoya", "kelvin")).keys, [page2KelvinTask.key]);
      }).pipe(Effect.provide(layer)),
  );
});

describe("a Space opens a place as the app's own screen does", () => {
  const reasonOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.map(Effect.flip(effect), (error) => (isChatError(error) ? error.reason : String(error)));
  const listedIds = (name: string) =>
    Effect.map(AvalonSpaces.list(who(name), orgId), ({ spaces }) => spaces.map((one) => one.id));
  const invoiceTitles = (name: string) =>
    Effect.map(AvalonSpaces.view(who(name), { orgId, space: "money" }), (view) =>
      (view.lists.find((one) => one.list === "invoices")?.rows ?? [])
        .map((row) => row.values.title)
        .sort(),
    );
  const appInvoices = (name: string) =>
    Effect.map(OwnerMoney.money(who(name), { orgId }), (summary) => summary.owed.invoices);

  /** Dev (no Clients, no Money) gets a project of Harbour's to lead; Cedar's shared invoice is not his. */
  const seedLead = Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
      VALUES (${orgId}, 'invoices', 'Invoices', 'INV', 0, 0, ${JSON.stringify(presetDefinition("invoices", "EUR"))})`;
    const harbour = yield* Clients.createParty([owner], {
      orgId,
      name: "Invented Harbour Works",
      clientRequestId: "harbour",
    });
    const cedar = yield* Clients.createParty([owner], {
      orgId,
      name: "Invented Cedar Labs",
      clientRequestId: "cedar",
    });
    const records = yield* AvalonRecords.AvalonRecords;
    const invoice = (title: string, partyId: string, projectId?: string) =>
      records.create(orgId, Work.ownerWriter(owner), {
        list: "invoices",
        originKey: title,
        title,
        state: "waiting",
        team: true,
        owner: { _tag: "person", personId: id("rhea") },
        partyId,
        ...(projectId === undefined ? {} : { projectId }),
        amount: { minor: 20_000, currency: "EUR" },
      });
    yield* invoice("Invented Cedar retainer", cedar.recordId);
    const lead = Effect.gen(function* () {
      const project = yield* Clients.createProject([owner], {
        orgId,
        name: "Invented Harbour Route",
        party: harbour.key,
        owner: { _tag: "person", personId: id("dev") },
        clientRequestId: "route",
      });
      yield* invoice("Invented Route invoice", harbour.recordId, project.recordId);
      return project;
    });
    return { lead };
  });

  it.effect(
    "lists only team Spaces with a readable visible part and restores pins after a grant",
    () =>
      Effect.gen(function* () {
        const { lead } = yield* seedLead;
        const sql = yield* SqlClient.SqlClient;
        const bank = "team-bankandledgers01";
        const mixed = "team-mixedactivities1";
        const privateId = "mine-privateledgers01";
        const ledger = { id: "ledger", type: "slot", slot: "moneyLedgers" };
        const tasks = { id: "tasks", type: "slot", slot: "taskQueue" };
        const sales = {
          id: "sales",
          type: "figure",
          source: { list: "deals" },
          agg: { op: "count" },
        };
        const save = (space: string, name: string, blocks: unknown[], person = "") =>
          sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, set_at)
          VALUES (${orgId}, ${space}, ${person}, 1, ${JSON.stringify({
            version: 1,
            name,
            composed: true,
            pages: [{ id: "home", blocks }],
          })}, 'person:rhea', 'rpc', 1)`;
        yield* save(bank, "Bank and ledgers", [
          { type: "slot", id: "bank", slot: "moneyBank" },
          ledger,
          { type: "container", id: "other", direction: "row", hidden: true, blocks: [tasks] },
        ]);
        const clients = { ...sales, id: "customers", source: { list: "clients" } };
        yield* save(mixed, "Daily work", [sales, clients, tasks]);
        const reports = "team-salesreports0001";
        yield* save(reports, "Sales reports", [sales]);
        yield* save(privateId, "My ledger", [ledger], "dev");
        const tabs = ["space:" + bank, "tasks", "space:" + mixed];
        yield* AvalonSpaces.setBar(who("rhea"), { orgId, scope: "team", rev: 0, tabs });
        yield* AvalonSpaces.setBar(who("mira"), { orgId, scope: "personal", rev: 0, tabs });
        for (const name of ["dev", "zoya", "mira", "meera", "rhea"]) {
          const money = !["dev", "zoya"].includes(name);
          const { spaces, bar } = yield* AvalonSpaces.list(who(name), orgId);
          const ids = spaces.map((one) => one.id);
          assert.strictEqual(ids.includes(bank), money, name);
          assert.strictEqual(ids.includes("money"), money, name);
          assert.strictEqual(ids.includes("clients"), name !== "dev", name);
          assert.strictEqual(ids.includes(privateId), name === "dev", name);
          assert.include(ids, mixed, name);
          assert.strictEqual(ids.includes(reports), name !== "dev", name);
          assert.deepStrictEqual(bar.team.tabs, money ? tabs : tabs.slice(1), name);
          const catalogue = yield* AvalonSpaces.catalogue(who(name), orgId);
          assert.strictEqual(
            catalogue.spaces.some((one) => one.id === bank),
            money,
            name,
          );
        }
        // Leading a project opens no Money space: only the switch does.
        yield* lead;
        assert.notInclude(yield* listedIds("dev"), bank);
        assert.notInclude(yield* listedIds("dev"), reports);
        assert.notInclude(yield* listedIds("dev"), "prospects");
        for (const grant of [0, 1]) {
          yield* sql`UPDATE avalon_people SET sees_money = ${grant} WHERE person_id = 'mira'`;
          const { bar } = yield* AvalonSpaces.list(who("mira"), orgId);
          assert.deepStrictEqual(bar.personal, { rev: 1, tabs: grant ? tabs : tabs.slice(1) });
        }
      }).pipe(Effect.provide(layer)),
  );

  const hidden = "team-bankandledgers01";
  const missing = "team-doesnotexist0001";
  const hideFromDev = Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, set_at)
      VALUES (${orgId}, ${hidden}, '', 1, '{"version":1,"name":"Bank and ledgers","composed":true,"pages":[{"id":"home","blocks":[{"type":"slot","slot":"moneyLedgers","id":"ledger"},{"type":"figure","id":"sales","source":{"list":"deals"},"agg":{"op":"count"}}]}]}', 'person:rhea','rpc',1)`;
  });
  const refusal = <A, E, R>(read: Effect.Effect<A, E, R>) =>
    Effect.map(Effect.flip(read), (error) => {
      if (!isChatError(error)) return assert.fail("Expected a Space refusal");
      return [error._tag, error.reason, error.message];
    });

  it.effect.each(["work", "deals"] as const)(
    "a hidden Space and a missing one refuse the same %s change",
    (list) =>
      Effect.gen(function* () {
        yield* hideFromDev;
        const person = AvalonSpaces.personCaller(who("dev"), orgId, "avalon.spaces.change");
        if (isChatError(person)) return yield* person;
        const edit = (space: string) =>
          refusal(
            AvalonSpaces.change(person, {
              orgId,
              space,
              change: { _tag: "edit", list, key: "W-1", rev: 1, values: { title: "Updated" } },
            }),
          );
        assert.deepStrictEqual(yield* edit(hidden), yield* edit(missing));
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each(["empty", "rename"])(
    "a hidden Space and a missing one refuse the same %s personal shape",
    (op) =>
      Effect.gen(function* () {
        yield* hideFromDev;
        const edit = (space: string) =>
          refusal(
            AvalonSpaces.shape(caller("dev"), {
              orgId,
              space,
              rev: 0,
              ops: op === "empty" ? [] : [{ op: "name", name: "Personal" }],
            }),
          );
        assert.deepStrictEqual(yield* edit(hidden), yield* edit(missing));
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each(["rows", "partRows", "history"] as const)(
    "a hidden Space and a missing one refuse the same %s read",
    (method) =>
      Effect.gen(function* () {
        yield* hideFromDev;
        const read = (space: string) => {
          const input = { orgId, space, part: "sales" };
          switch (method) {
            case "rows":
              return refusal(AvalonSpaces.rows(who("dev"), input));
            case "partRows":
              return refusal(AvalonSpaces.partRows(who("dev"), input, viewerOfPeople([id("dev")])));
            case "history":
              return refusal(AvalonSpaces.history(who("dev"), { orgId, space, before: 2 }));
          }
        };
        assert.deepStrictEqual(yield* read(hidden), yield* read(missing));
      }).pipe(Effect.provide(layer)),
  );

  it.effect("refuses links to a restricted team Space without naming its contents", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const space = "team-bankandledgers01";
      yield* sql`INSERT INTO avalon_space_shapes (org_id, space_id, person_id, rev, body_json, set_by, via, set_at)
        VALUES (${orgId}, ${space}, '', 1, '{"version":1,"name":"Bank and ledgers","composed":true,"pages":[{"id":"home","blocks":[{"type":"slot","slot":"moneyBank","id":"bank"}]}]}', 'person:rhea','rpc',1)`;
      for (const name of ["zoya", "mira"]) {
        const failure = yield* Effect.flip(
          AvalonSpaces.subscribe(who(name), { orgId, space, homeOnly: true }).pipe(Stream.runHead),
        );
        assert.strictEqual(isChatError(failure) && failure.message, "There is no such space.");
      }
      for (const name of ["rhea", "meera"]) assert.include(yield* listedIds(name), space);
      for (const id of ["money", "clients", "prospects"]) {
        const failure = yield* Effect.flip(
          AvalonSpaces.subscribe(who("dev"), { orgId, space: id, homeOnly: true }).pipe(
            Stream.runHead,
          ),
        );
        assert.strictEqual(isChatError(failure) && failure.message, "There is no such space.");
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "Money and its invoices open with the Money switch alone, never by leading a project",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { lead } = yield* seedLead;
        const shut = Effect.gen(function* () {
          assert.strictEqual(yield* reasonOf(appInvoices("dev")), "not_allowed");
          assert.notInclude(yield* listedIds("dev"), "money");
          assert.strictEqual(
            yield* reasonOf(AvalonSpaces.view(who("dev"), { orgId, space: "money" })),
            "not_found",
          );
          assert.isNull(yield* workFields(orgId, viewerOfPeople([id("dev")]), "invoices"));
        });
        // Before Dev leads anything, and after: refused by Money, so no Money Space, home or list.
        yield* shut;
        yield* lead;
        yield* shut;

        // With the switch, Money admits him; the Space reads the same rows, his project's among them.
        yield* sql`UPDATE avalon_people SET sees_money = 1 WHERE person_id = ${id("dev")}`;
        yield* scopesNamed(orgId);
        assert.strictEqual(yield* appInvoices("dev"), 2);
        assert.include(yield* listedIds("dev"), "money");
        assert.deepStrictEqual(yield* invoiceTitles("dev"), [
          "Invented Cedar retainer",
          "Invented Route invoice",
        ]);
        assert.include(
          (yield* AvalonSpaces.catalogue(who("dev"), orgId)).sources.map((one) => one.list),
          "invoices",
        );

        // Zoya (Clients only) stays refused everywhere; Mira (Money) reads both.
        assert.strictEqual(yield* reasonOf(appInvoices("zoya")), "not_allowed");
        assert.notInclude(yield* listedIds("zoya"), "money");
        assert.strictEqual(
          yield* reasonOf(AvalonSpaces.view(who("zoya"), { orgId, space: "money" })),
          "not_found",
        );
        assert.isNull(yield* workFields(orgId, viewerOfPeople([id("zoya")]), "invoices"));
        assert.deepStrictEqual(yield* invoiceTitles("mira"), [
          "Invented Cedar retainer",
          "Invented Route invoice",
        ]);
        // A turn Dev shares with Zoya reads what both may: no Money.
        assert.isNull(
          yield* workFields(orgId, viewerOfPeople([id("dev"), id("zoya")]), "invoices"),
        );

        // Switched off again, Money closes, project or not.
        yield* sql`UPDATE avalon_people SET sees_money = 0 WHERE person_id = ${id("dev")}`;
        yield* scopesNamed(orgId);
        yield* shut;
      }).pipe(Effect.provide(layer)),
  );

  it.effect("Clients is never listed for a project lead without the Clients switch", () =>
    Effect.gen(function* () {
      const { lead } = yield* seedLead;
      assert.notInclude(yield* listedIds("dev"), "clients");
      yield* lead;
      assert.strictEqual(yield* reasonOf(Clients.reader(who("dev"), orgId)), "not_allowed");
      for (const space of ["clients", "prospects"])
        assert.notInclude(yield* listedIds("dev"), space);
      assert.include(yield* listedIds("zoya"), "clients");
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a changed Prospects leaves the list with Clients and comes back with it, and never lists for a teammate without it",
    () =>
      Effect.gen(function* () {
        yield* seed;
        for (const name of ["rhea", "zoya", "dev"])
          assert.isTrue(
            (yield* shape(name, { ops: [{ op: "name", name: "Invented pipeline" }] })).ok,
          );
        assert.include(yield* listedIds("rhea"), "prospects");
        assert.include(yield* listedIds("zoya"), "prospects");
        // Dev's own change brings in nothing he could read, for him or his agent.
        assert.notInclude(yield* listedIds("dev"), "prospects");
        assert.notInclude(
          (yield* AvalonSpaces.catalogue(who("dev"), orgId)).spaces.map((one) => one.id),
          "prospects",
        );

        const shell = yield* AvalonShell.AvalonShell;
        const toggle = (on: boolean) =>
          Effect.flatMap(shell.get(orgId), ({ rev }) =>
            shell.set(orgId, id("rhea"), rev, [{ id: "clients", on }]),
          );
        yield* toggle(false);
        for (const name of ["rhea", "zoya"])
          assert.notInclude(yield* listedIds(name), "prospects", name);
        yield* toggle(true);
        for (const name of ["rhea", "zoya"])
          assert.include(yield* listedIds(name), "prospects", name);
      }).pipe(Effect.provide(layer)),
  );
});

describe("register policy and typed Space changes", () => {
  const changeAs = (name: string) => {
    const actor = AvalonSpaces.personCaller(who(name), orgId, "avalon.spaces.change");
    if (isChatError(actor)) throw actor;
    return actor;
  };
  it.effect("intersects registered places, contact fields, reverse links and live revisions", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const visibility = {
        place: "clients" as const,
        contactFields: [],
        requiresBooks: false,
        neverTeam: false,
      };
      const target = yield* proposalFor(orgId, {
        name: "Accounts",
        autoPrefix: true,
        team: true,
        visibility,
        rollups: [
          { name: "repairs", from: "repairs", via: "account", sum: "charge" },
          { name: "net", from: "repairs", via: "account", sum: "amount" },
        ],
      });
      yield* defineList(orgId, target, 0);
      const source = yield* proposalFor(orgId, {
        name: "Repairs",
        autoPrefix: true,
        team: true,
        visibility: { ...visibility, place: "none", contactFields: ["address"] },
        amount: true,
        sensitive: false,
        categories: ["service", "repair"],
        dateLabel: "Booked",
        fields: [
          { label: "Account", type: "link", link: "list", linkList: "accounts" },
          { label: "Charge", type: "money" },
          { label: "Address", type: "text" },
          { label: "Email", type: "text" },
          { label: "Mobile", type: "text", contact: true },
          { label: "Approved", type: "yesno" },
          { label: "Inspector", type: "person" },
          { label: "Visit", type: "date" },
          { label: "Photo", type: "file" },
        ],
      });
      yield* defineList(orgId, source, 0);
      const accounts = "team-accounts00000001";
      const repairs = "team-repairs000000001";
      for (const [space, list] of [
        [accounts, "list:accounts"],
        [repairs, "list:repairs"],
      ] as const) {
        const made = yield* AvalonSpaces.shape(caller("rhea"), {
          orgId,
          space: "tasks",
          team: true,
          rev: 0,
          create: { id: space, name: space, list },
        });
        assert.isTrue(made.ok, JSON.stringify(made));
      }
      const account = yield* Work.create([owner], {
        orgId,
        list: "accounts",
        title: "North",
        clientRequestId: "north",
      });
      const change = (_id: string, currency: string) =>
        AvalonSpaces.change(changeAs("rhea"), {
          orgId,
          space: repairs,
          change: {
            _tag: "add",
            list: "list:repairs",
            clientRequestId: _id,
            values: {
              title: _id,
              category: "service",
              date: "2026-12-10",
              amount: { minor: 300, currency },
              charge: { minor: 200, currency },
              account: { key: account.key, title: "forged" },
              email: "private-mail",
              address: "private-address",
              mobile: "private-mobile",
              approved: "yes",
              inspector: "person:mira",
              visit: "2026-12-12",
            },
          },
        });
      yield* sql`INSERT INTO avalon_chats (org_id,chat_id,kind,last_seq,created_at) VALUES (${orgId},'repair','team_group',1,${at})`;
      yield* sql`INSERT INTO avalon_chat_members (org_id,chat_id,member_id,principal_kind,person_id,role,joined_at)
        VALUES (${orgId},'repair','repair-rhea','person','rhea','member',${at})`;
      yield* sql`INSERT INTO avalon_messages (org_id,chat_id,message_id,seq,author_kind,author_role,kind,body,mentions_json,status,created_at)
        VALUES (${orgId},'repair','repair-photo',1,'system','member','text','','[]','posted',${at})`;
      yield* sql`INSERT INTO avalon_message_attachments (org_id,chat_id,message_id,attachment_id)
        VALUES (${orgId},'repair','repair-photo','repair-image')`;
      const made = yield* change("repair-one", "EUR");
      const assigned = yield* AvalonSpaces.change(changeAs("rhea"), {
        orgId,
        space: repairs,
        change: {
          _tag: "edit",
          list: "list:repairs",
          ...made,
          values: { owner: "person:mira" },
        },
      });
      const first = yield* AvalonSpaces.change(changeAs("rhea"), {
        orgId,
        space: repairs,
        change: {
          _tag: "edit",
          list: "list:repairs",
          ...assigned,
          values: {
            title: "Inspected",
            category: "repair",
            date: "2026-12-11",
            amount: { minor: 400, currency: "EUR" },
          },
        },
      });
      yield* change("repair-two", "USD");
      const read = (name: string, space: string) => AvalonSpaces.view(who(name), { orgId, space });
      const before = yield* read("mira", repairs);
      assert.deepInclude(before.lists[0]?.rows.find((r) => r.key === first.key)?.values, {
        owner: "person:mira",
        title: "Inspected",
        category: "repair",
        amount: { minor: 400, currency: "EUR" },
        approved: "yes",
        inspector: "person:mira",
        visit: "2026-12-12",
      });
      assert.deepStrictEqual(before.lists[0]?.rows[0]?.values.account, {
        key: account.key,
        title: "North",
      });
      assert.deepStrictEqual((yield* read("mira", accounts)).lists[0]?.rows[0]?.rollups?.repairs, {
        count: 2,
        totals: [
          { minor: 200, currency: "EUR" },
          { minor: 200, currency: "USD" },
        ],
      });
      yield* Work.update([owner], { orgId, key: account.key, rev: account.rev, title: "South" });
      const renamed = yield* read("mira", repairs);
      assert.notStrictEqual(renamed.stamp, before.stamp);
      assert.deepStrictEqual(renamed.lists[0]?.rows[0]?.values.account, {
        key: account.key,
        title: "South",
      });
      yield* Effect.flip(
        AvalonSpaces.change(changeAs("rhea"), {
          orgId,
          space: repairs,
          change: {
            _tag: "edit",
            list: "list:repairs",
            ...first,
            values: {},
            files: { photo: ["unreadable"] },
          },
        }),
      );
      const attached = yield* AvalonSpaces.change(changeAs("rhea"), {
        orgId,
        space: repairs,
        change: {
          _tag: "edit",
          list: "list:repairs",
          ...first,
          values: {},
          files: { photo: ["repair-image"] },
        },
      });
      assert.deepStrictEqual(
        (yield* read("rhea", repairs)).lists[0]?.rows.find((r) => r.key === first.key)?.files
          ?.photo,
        ["repair-image"],
      );
      assert.notInclude(JSON.stringify(yield* read("mira", repairs)), "repair-image");
      yield* Work.update([owner], { orgId, key: first.key, rev: attached.rev, sensitive: true });
      assert.deepStrictEqual((yield* read("mira", accounts)).lists[0]?.rows[0]?.rollups?.repairs, {
        count: 1,
        totals: [{ minor: 200, currency: "USD" }],
      });
      yield* sql`WITH RECURSIVE many(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM many WHERE n<250)
        INSERT INTO avalon_records(org_id,record_id,register_id,key,title,state,owner_kind,owner_id,
          fields_json,created_by_kind,created_by_id,origin_key,created_at,updated_at)
        SELECT ${orgId},'repair-'||n,'repairs','REP-'||(500+n),'Repair','open','person','rhea',
          json_object('account',${account.recordId},'charge',json_object('minor',1,'currency','USD')),
          'person','rhea','repair-'||n,1000+n,1000+n FROM many`;
      yield* scopesNamed(orgId);
      assert.deepStrictEqual((yield* read("mira", accounts)).lists[0]?.rows[0]?.rollups?.repairs, {
        count: 251,
        totals: [{ minor: 450, currency: "USD" }],
      });
      yield* sql`UPDATE avalon_records SET amount_minor = -400, currency='USD' WHERE record_id='repair-1'`;
      assert.deepStrictEqual(
        (yield* read("mira", accounts)).lists[0]?.rows[0]?.rollups?.net?.totals,
        [{ minor: -100, currency: "USD" }],
      );
      yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES ('mira-session', ${orgId}, 'mira', 0)`;
      const addAsMember = (values: AvalonSpaceRow["values"]) =>
        AvalonSpaces.change(changeAs("mira"), {
          orgId,
          space: repairs,
          change: {
            _tag: "add",
            list: "list:repairs",
            clientRequestId: "member-repair",
            values: { title: "Visit", category: "service", ...values },
          },
        });
      assert.isFalse(
        (yield* read("mira", repairs)).lists[0]?.fields.find((field) => field.name === "date")
          ?.writes,
      );
      assert.include(yield* Effect.flip(addAsMember({ date: "2026-12-12" })), {
        reason: "invalid_state",
      });
      const dated = yield* addAsMember({
        visit: "2026-12-12",
        amount: { minor: 123, currency: "EUR" },
      });
      const saved = yield* Work.get(who("mira"), { orgId, key: dated.key });
      assert.deepInclude(saved, {
        listCategory: "service",
        amount: { minor: 123, currency: "EUR" },
      });
      assert.strictEqual(saved.fields?.visit, "2026-12-12");
      yield* sql`UPDATE avalon_people SET sees_clients=0 WHERE org_id=${orgId} AND person_id='mira'`;
      yield* Effect.flip(read("mira", accounts));
      const denied = yield* read("mira", repairs);
      assert.isAbove(denied.lists[0]!.rows.length, 0);
      assert.notInclude(JSON.stringify(denied), "private-");
      assert.notInclude(JSON.stringify(denied), "South");
      assert.notInclude(JSON.stringify(denied), "list:accounts");
      yield* sql`UPDATE avalon_registers SET definition_json=json_set(definition_json,'$.visibility.neverTeam',json('true'))
      WHERE org_id=${orgId} AND register_id='repairs'`;
      yield* Effect.flip(read("rhea", repairs));
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "opt-in starters keep old entry routes and use native Money gates for paid expenses",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* defineList(orgId, yield* proposalFor(orgId, { template: "expenses" }), 0);
        yield* (yield* AvalonRecords.AvalonRecords).create(orgId, Work.ownerWriter(owner), {
          list: "expenses",
          title: "Travel",
          originKey: "train",
          state: "done",
          team: true,
          owner: { _tag: "person", personId: owner.personId },
          amount: { minor: 500, currency: "EUR" },
        });
        for (const [from, template] of [
          ["money", "money"],
          ["clients", "clients"],
          ["prospects", "pipeline"],
        ] as const) {
          const space = "team-" + template.padEnd(16, "0");
          const made = yield* AvalonSpaces.shape(caller("rhea"), {
            orgId,
            space: from,
            team: true,
            rev: 0,
            create: { id: space, name: template, template },
          });
          assert.isTrue(made.ok, JSON.stringify(made));
          const view = yield* AvalonSpaces.view([owner], { orgId, space });
          assert.isTrue(
            view.body.pages.some(
              (page) => page.id === (template === "pipeline" ? "deal" : "entry"),
            ),
          );
          if (template === "money") {
            assert.strictEqual(
              view.lists.find((l) => l.list === "list:expenses")?.rows[0]?.values.title,
              "Travel",
            );
            yield* Effect.flip(AvalonSpaces.view(who("zoya"), { orgId, space }));
          }
        }
      }).pipe(Effect.provide(layer)),
  );
  it.effect("checks books on both payment paths and refuses a stale invoice edit", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_registers (org_id,register_id,name,key_prefix,built_in,created_at,definition_json)
      VALUES (${orgId},'invoices','Invoices','INV',0,0,${JSON.stringify(presetDefinition("invoices", "EUR"))})`;
      const records = yield* AvalonRecords.AvalonRecords;
      const { row } = yield* records.create(orgId, Work.ownerWriter(owner), {
        list: "invoices",
        title: "Invoice",
        originKey: "draft",
        team: true,
        state: "open",
        owner: { _tag: "person", personId: owner.personId },
        amount: { minor: 1000, currency: "EUR" },
      });
      const edit = (minor: number, rev = row.rev) =>
        AvalonSpaces.change(changeAs("rhea"), {
          orgId,
          space: "money",
          change: {
            _tag: "edit",
            list: "invoices",
            key: row.key,
            rev,
            values: { amount: { minor, currency: "EUR" } },
          },
        });
      yield* edit(1200);
      assert.include(yield* Effect.flip(edit(1300)), { reason: "conflict" });
      yield* issueEntry(orgId, Work.ownerWriter(owner), row.key);
      yield* sql`UPDATE avalon_records SET state='open' WHERE record_id=${row.recordId}`;
      const issued = yield* records.get(orgId, row.key);
      assert.include(issued!.fieldsJson, '"number"');
      const view = yield* AvalonSpaces.view([owner], { orgId, space: "money" });
      assert.isFalse(
        view.lists.find((l) => l.list === "invoices")?.rows.find((r) => r.key === row.key)?.can
          .edit,
      );
      yield* Effect.flip(edit(1500, issued!.rev));
      assert.strictEqual((yield* records.get(orgId, row.key))?.amountMinor, 1200);
      yield* scopesNamed(orgId);
      const pay = () =>
        AvalonSpaces.change(changeAs("mira"), {
          orgId,
          space: "money",
          change: {
            _tag: "recordPayment",
            list: "invoices",
            key: row.key,
            amount: { minor: 100, currency: "EUR" },
            paidOn: "2026-12-12",
            clientRequestId: "paid",
          },
        });
      assert.include(yield* Effect.flip(pay()), { reason: "not_allowed" });
      const grant = sql`INSERT INTO avalon_handovers (org_id,person_id,thing,given_by,given_at) VALUES (${orgId},'mira','books','rhea',0)`;
      yield* grant;
      yield* scopesNamed(orgId);
      yield* pay();
      const [payment] = yield* sql<{
        id: string;
      }>`SELECT payment_id AS id FROM avalon_record_payments WHERE org_id=${orgId} AND record_id=${row.recordId}`;
      const undo = () =>
        AvalonSpaces.change(changeAs("mira"), {
          orgId,
          space: "money",
          change: { _tag: "voidPayment", list: "invoices", key: row.key, paymentId: payment!.id },
        });
      yield* sql`DELETE FROM avalon_handovers WHERE org_id=${orgId} AND person_id='mira'`;
      assert.include(yield* Effect.flip(undo()), { reason: "not_allowed" });
      yield* grant;
      yield* undo();
    }).pipe(Effect.provide(layer)),
  );
});
