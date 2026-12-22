import "../chat/AvalonChatService.ts";
import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  AvalonSpaceView,
  AvalonSpaceChildRowsResult,
  avalonSpaceBlocks,
  type AvalonSpaceActionInput,
  type AvalonSpaceValues,
  type AvalonRegisterAction,
  STORED_ID,
} from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as Vcs from "../../vcs/VcsProcess.ts";
import * as Workspace from "../gendocs/workspace.ts";
import { ServerConfig } from "../../config.ts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import { AvalonIdentity, AvalonIdentityConfig } from "../chat/AvalonIdentity.ts";
import * as AvalonRefreshHub from "../chat/AvalonRefreshHub.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import * as PlatformCrypto from "@effect/platform-node/NodeCrypto";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ConnectionSecrets from "../connections/ConnectionSecrets.ts";
import * as OAuthVault from "../connections/OAuthVault.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as ActionGateway from "../operations/ActionGateway.ts";
import * as Operations from "../operations/Operations.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import * as Deals from "../work/deals.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import * as Clients from "../work/ownerClients.ts";
import * as Money from "../work/ownerMoney.ts";
import * as Work from "../work/ownerWork.ts";
import { defineList, proposalFor, type ListInput } from "../work/registers.ts";
import * as Spaces from "./AvalonSpaces.ts";
import { computation } from "./computed.ts";

const orgId = AvalonOrgId.make(STORED_ID.defaultOrg);
// Lead is a member with Clients, Money and the books handover, not an owner.
const roles = ["owner", "coowner", "lead", "member", "member2", "member3"] as const;
const who = (role: string) => [
  {
    _tag: "person" as const,
    orgId,
    personId: AvalonPersonId.make(role === "owner" ? STORED_ID.defaultOwner : role),
  },
];
const owner = who("owner")[0]!;
const elevated = (role: string) => role === "owner" || role === "coowner";
const clients = (role: string) => elevated(role) || role === "lead" || role === "member2";
const money = (role: string) => elevated(role) || role === "lead" || role === "member3";
const layer = Layer.mergeAll(
  AvalonRecords.layer,
  Workspace.layer.pipe(Layer.provide(Vcs.layer)),
  AvalonRefreshHub.layer,
  AvalonShell.layer,
  ActionGateway.layer.pipe(
    Layer.provideMerge(Operations.layer),
    Layer.provideMerge(OAuthVault.layer),
    Layer.provideMerge(ConnectionSecrets.layer),
    Layer.provideMerge(ServerSecretStore.layer),
  ),
).pipe(
  Layer.provideMerge(
    AvalonIdentity.layer.pipe(
      Layer.provide(AvalonIdentityConfig.layer),
      Layer.provideMerge(Repository.layer),
    ),
  ),
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-stress-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, PlatformCrypto.layer)),
);
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = "2026-12-01T12:00:00.000Z";
  yield* TestClock.setTime(Date.parse(at));

  for (const role of roles) {
    if (role === "owner") continue;
    yield* sql`INSERT INTO avalon_people(person_id,org_id,handle,display_name,created_at,access,sees_clients,sees_money)
      VALUES (${role},${orgId},${role},${role},${at},${role === "coowner" ? "co_owner" : null},${Number(clients(role))},${Number(money(role))})`;
    yield* sql`INSERT INTO avalon_session_bindings(session_id,org_id,person_id,bound_at) VALUES (${"session-" + role},${orgId},${role},0)`;
  }
  yield* sql`INSERT INTO avalon_handovers(org_id,person_id,thing,given_by,given_at) VALUES (${orgId},'lead','books',${owner.personId},0)`;
  yield* scopesNamed(orgId);
  return sql;
});
const isError = Schema.is(AvalonChatError);
const caller = (tag: "avalon.spaces.shape" | "avalon.spaces.change", role = "owner") => {
  const found = Spaces.personCaller(who(role), orgId, tag);
  if (isError(found)) throw found;
  return found;
};
const spaceOf = (id: string) => "team-" + id.replaceAll("_", "").padEnd(16, "0");
const make = Effect.fnUntraced(function* (id: string, features: ListInput) {
  yield* defineList(
    orgId,
    yield* proposalFor(orgId, {
      id,
      name: id.replaceAll("_", " "),
      autoPrefix: true,
      team: true,
      ...features,
    }),
    0,
  );
  const space = spaceOf(id);
  const result = yield* Spaces.shape(caller("avalon.spaces.shape"), {
    orgId,
    space: "tasks",
    rev: 0,
    team: true,
    create: { id: space, name: id, list: `list:${id}` },
  });
  assert.isTrue(result.ok);
});
const add = (id: string, title: string, values: AvalonSpaceValues = {}) =>
  Spaces.change(caller("avalon.spaces.change"), {
    orgId,
    space: spaceOf(id),
    change: {
      _tag: "add",
      list: `list:${id}`,
      clientRequestId: title,
      values: { title, ...values },
    },
  });
const edit = (id: string, row: { key: string; rev: number }, values: AvalonSpaceValues) =>
  Spaces.change(caller("avalon.spaces.change"), {
    orgId,
    space: spaceOf(id),
    change: { _tag: "edit", list: `list:${id}`, ...row, values },
  });
const read = (role: string, id: string, key?: string) =>
  Spaces.view(who(role), {
    orgId,
    space: spaceOf(id),
    ...(key ? { openPage: "entry", openKey: key } : {}),
  });
const action = (label: string, gate: AvalonRegisterAction["gate"]): AvalonRegisterAction => ({
  id: "advance",
  label,
  gate,
  whenState: "open",
  patch: { state: "done" },
  requiresConfirm: true,
});
const ref = (field: string) => ({ field });
const link = (label: string, linkList: string) => ({
  label,
  type: "link" as const,
  link: "list" as const,
  linkList,
});
const validChildPage = Schema.is(AvalonSpaceChildRowsResult);
const validView = Schema.is(AvalonSpaceView);
const propose = Effect.fnUntraced(function* (role: string, input: AvalonSpaceActionInput) {
  const held = yield* Spaces.proposeAction(who(role), input);
  if (held._tag !== "held") return assert.fail("confirmation required");
  return { ...input, opId: held.opId, expectedPayloadHash: held.payloadHash };
});
const checkActions = Effect.fnUntraced(function* (
  id: string,
  row: { key: string; rev: number },
  allowed: (role: string) => boolean,
  actor: string,
  fields?: Record<string, string>,
) {
  const input: AvalonSpaceActionInput = {
    orgId,
    space: spaceOf(id),
    list: `list:${id}`,
    ...row,
    actionId: "advance",
  };
  yield* Effect.flip(edit(id, row, { state: "done", ...fields }));
  yield* Effect.flip(
    Work.update(who("member"), { orgId, ...row, state: "done", ...(fields ? { fields } : {}) }),
  );
  const held = yield* propose(actor, input);
  for (const role of roles) {
    if (!allowed(role)) {
      yield* Effect.flip(Spaces.proposeAction(who(role), input));
      yield* Effect.flip(Spaces.confirmAction(who(role), held));
    } else {
      const other = yield* propose(role, input);
      yield* Spaces.cancelAction(who(role), other);
      assert.include(yield* Spaces.confirmAction(who(role), other), {
        _tag: "settled",
        status: "refused",
      });
    }
  }
  const other = actor === "owner" ? "coowner" : "owner";
  yield* Effect.flip(Spaces.cancelAction(who(other), held));
  yield* Effect.flip(Spaces.confirmAction(who(other), held));
  yield* Effect.flip(
    Spaces.confirmAction(who(actor), { ...held, expectedPayloadHash: "different" }),
  );
  const changed = yield* edit(id, row, { title: "Changed title" });
  yield* Effect.flip(Spaces.confirmAction(who(actor), held));
  const latest = yield* propose(actor, { ...input, ...changed });
  const results = yield* Effect.forEach(
    [0, 1],
    () => Effect.result(Spaces.confirmAction(who(actor), latest)),
    { concurrency: 2 },
  );
  assert.lengthOf(
    results.filter((r) => r._tag === "Success" && r.success._tag === "done"),
    1,
  );
  const saved = yield* (yield* AvalonRecords.AvalonRecords).get(orgId, row.key);
  assert.strictEqual(saved?.rev, changed.rev + 1);
  assert.strictEqual(saved?.state, "done");
});

describe("Declarative Spaces across six audiences", () => {
  it.effect(
    "Production gate: authored purchase orders, paged lines, retries and one confirmed issue",
    () =>
      Effect.gen(function* () {
        const sql = yield* seed;
        const orders = yield* Money.defineList([owner], {
          orgId,
          name: "Purchase Orders",
          team: true,
          fields: [
            { label: "Number", type: "text" },
            { label: "Approval", type: "choice", choices: ["Ready", "Reviewed"] },
          ],
        });
        const lines = yield* Money.defineList([owner], {
          orgId,
          name: "PO Line Items",
          team: true,
          fields: [
            link("Order", orders.list),
            { label: "Qty", type: "number" },
            { label: "Price", type: "money" },
            { label: "Internal", type: "text" },
          ],
          computed: [
            {
              name: "cost",
              label: "Cost",
              kind: "money",
              op: "mul",
              args: [ref("qty"), ref("price")],
            },
          ],
          actions: [action("Approve line", "owner_level")],
        });
        const edge = { from: lines.list, via: "order" };
        const issue: AvalonRegisterAction = {
          ...action("Issue PO", "books"),
          requiresConfirm: false,
          inputs: [{ field: "approval", required: true }],
          issueNumber: { prefix: "PO" },
          spawn: { list: "work", titleTemplate: "Receive {number}: {{title}} ({key})" },
        };
        yield* Money.updateList([owner], {
          orgId,
          list: orders.list,
          rev: orders.rev,
          discussion: true,
          steps: true,
          actions: [issue],
          children: [
            {
              ...edge,
              label: "Lines",
              columns: ["title", "qty", "price", "cost", "state"],
              writable: {
                add: true,
                edit: true,
                remove: true,
                fields: ["title", "qty", "price", "state"],
              },
            },
          ],
          rollups: [{ ...edge, op: "sum", field: "cost", name: "total" }],
        });
        const space = spaceOf(orders.list);
        const list = `list:${orders.list}` as const;
        const shape = yield* Spaces.shape(caller("avalon.spaces.shape"), {
          orgId,
          space: "tasks",
          rev: 0,
          team: true,
          create: { id: space, name: "Purchase Orders", list },
        });
        assert.isTrue(shape.ok);
        const order = yield* add(orders.list, "Copper");
        const other = yield* add(orders.list, "Other order");
        const privateOrder = yield* add(orders.list, "Private order");
        yield* Work.update([owner], { orgId, ...privateOrder, sensitive: true });
        const target = { orgId, space, parentKey: order.key, childId: lines.list + ":order" };
        const makeLine = (i: number) => ({
          ...target,
          op: "add" as const,
          clientRequestId: "line-" + i,
          fields: {
            title: "Item " + i,
            qty: 2,
            price: { minor: 100, currency: i % 2 ? "USD" : "EUR" },
          },
        });
        yield* Effect.flip(Spaces.childMutate([owner], makeLine(0)));
        assert.deepStrictEqual((yield* Spaces.childRows([owner], target)).can, {
          add: false,
          edit: false,
          remove: false,
        });
        const included = yield* Spaces.shape(caller("avalon.spaces.shape"), {
          orgId,
          space,
          team: true,
          rev: 1,
          ops: [
            {
              op: "add",
              into: "home",
              part: {
                type: "list",
                id: "line-items",
                title: "Line items",
                layout: "table",
                columns: ["title"],
                source: { list: `list:${lines.list}` },
              },
            },
          ],
        });
        assert.isTrue(included.ok, JSON.stringify(included));
        const [first, retry] = yield* Effect.all(
          [Spaces.childMutate([owner], makeLine(0)), Spaces.childMutate([owner], makeLine(0))],
          { concurrency: 2 },
        );
        assert.deepStrictEqual(retry, first);
        const made = yield* Effect.forEach(
          Array.from({ length: 124 }, (_, i) => i + 1),
          (i) => Spaces.childMutate([owner], makeLine(i)),
        );
        const hidden = made.at(-1)!;
        yield* Work.update([owner], { orgId, ...hidden, sensitive: true });
        assert.deepStrictEqual(yield* Spaces.childMutate([owner], makeLine(0)), first);
        yield* Effect.flip(
          Spaces.childMutate([owner], { ...makeLine(0), fields: { title: "Changed" } }),
        );
        yield* Effect.flip(Spaces.childRows([owner], { ...target, cursor: "bad" }));
        const small = yield* Spaces.childRows([owner], { ...target, limit: 7 });
        assert.lengthOf(small.rows, 7);
        assert.strictEqual(small.nextCursor, "o:7");
        assert.lengthOf((yield* Spaces.childRows([owner], { ...target, limit: 500 })).rows, 100);
        const confirmInput = {
          orgId,
          space,
          list,
          ...order,
          actionId: "advance",
          inputs: { approval: "Ready" },
        };
        const held = yield* propose("lead", confirmInput);
        const update = {
          ...target,
          op: "edit" as const,
          childKey: first.key,
          rev: first.rev,
          fields: { qty: 3 },
          clientRequestId: "update",
        };
        const remove = {
          ...target,
          op: "remove" as const,
          childKey: first.key,
          rev: first.rev,
          clientRequestId: "remove",
        };
        for (const role of roles) {
          const people = who(role);
          const page = yield* Spaces.childRows(people, target);
          assert.isTrue(validChildPage(page));
          assert.strictEqual(page.total, elevated(role) ? 125 : 124, role);
          assert.lengthOf(page.rows, 100);
          assert.deepStrictEqual(page.can, { add: true, edit: true, remove: true });
          assert.strictEqual(page.editableFields.includes("price"), money(role));
          const rest = yield* Spaces.childRows(people, { ...target, cursor: page.nextCursor! });
          assert.isNull(rest.nextCursor);
          const all = [...page.rows, ...rest.rows];
          assert.strictEqual(new Set(all.map((r) => r.key)).size, page.total);
          assert.strictEqual(
            all.some((r) => r.key === hidden.key),
            elevated(role),
          );
          assert.strictEqual(
            all.find((r) => r.key === first.key)?.can.remove,
            elevated(role),
            role,
          );
          const opened = (yield* read(role, orders.list, order.key)).opened![0]!;
          assert.propertyVal(opened, "discussion", true);
          assert.propertyVal(opened, "steps", true);
          assert.deepPropertyVal(opened, "can", { discuss: true, steps: true });
          assert.deepStrictEqual(opened.checklist, []);
          assert.deepInclude(opened.children![0]!, { ...page, childId: target.childId });
          if (money(role)) {
            assert.deepStrictEqual(opened.row.rollups?.total?.totals, [
              { currency: "EUR", minor: elevated(role) ? 12600 : 12400 },
              { currency: "USD", minor: 12400 },
            ]);
          } else {
            assert.isUndefined(opened.row.rollups);
            assert.notInclude(JSON.stringify(all), "price");
            assert.notInclude(JSON.stringify(all), "cost");
            yield* Effect.flip(Spaces.childMutate(people, makeLine(200)));
            yield* Effect.flip(
              Spaces.childMutate(people, {
                ...update,
                fields: { price: { minor: 1, currency: "EUR" } },
              }),
            );
          }
          if (!elevated(role)) {
            const privateTarget = { ...target, parentKey: privateOrder.key };
            yield* Effect.flip(Spaces.childRows(people, privateTarget));
            yield* Effect.flip(Spaces.childMutate(people, { ...makeLine(300), ...privateTarget }));
            yield* Effect.flip(
              Spaces.childMutate(people, { ...update, childKey: hidden.key, rev: hidden.rev + 1 }),
            );
            yield* Effect.flip(Spaces.childMutate(people, remove));
          }
          yield* Effect.flip(Spaces.childMutate(people, { ...update, parentKey: other.key }));
          yield* Effect.flip(Spaces.childMutate(people, { ...remove, parentKey: other.key }));
          yield* Effect.flip(
            Spaces.childMutate(people, { ...update, fields: { order: other.key } }),
          );
          yield* Effect.flip(
            Spaces.childMutate(people, {
              ...makeLine(301),
              fields: { title: "Wrong", order: other.key },
            }),
          );
          for (const fields of [{ internal: "no" }, { state: "done" }, { state: "dropped" }])
            yield* Effect.flip(Spaces.childMutate(people, { ...update, fields }));
          const added = yield* Spaces.childMutate(people, {
            ...makeLine(400),
            fields: { title: "Extra", qty: 1 },
          });
          const edited = yield* Spaces.childMutate(people, {
            ...update,
            childKey: added.key,
            rev: added.rev,
            clientRequestId: "own-edit",
          });
          const ownRemove = {
            ...remove,
            childKey: added.key,
            rev: edited.rev,
            clientRequestId: "own-remove",
          };
          const removed = yield* Spaces.childMutate(people, ownRemove);
          assert.deepStrictEqual(yield* Spaces.childMutate(people, ownRemove), removed);
          if (role !== "lead") yield* Effect.flip(Spaces.confirmAction(people, held));
          if (elevated(role) || role === "lead") {
            assert.isTrue(opened.actions?.[0]?.requiresConfirm);
            const pending = yield* propose(role, confirmInput);
            yield* Spaces.cancelAction(people, pending);
          } else {
            assert.isUndefined(opened.actions);
            yield* Effect.flip(Spaces.proposeAction(people, confirmInput));
          }
        }
        const edited = yield* Spaces.childMutate([owner], update);
        assert.deepStrictEqual(yield* Spaces.childMutate([owner], update), edited);
        const stale = yield* Effect.flip(
          Spaces.childMutate([owner], { ...update, clientRequestId: "stale" }),
        );
        assert.strictEqual(isError(stale) && stale.reason, "conflict");
        const totals = () =>
          read("owner", orders.list, order.key).pipe(
            Effect.map((v) => v.opened![0]!.row.rollups?.total?.totals),
          );
        assert.deepStrictEqual(yield* totals(), [
          { currency: "EUR", minor: 12700 },
          { currency: "USD", minor: 12400 },
        ]);
        yield* Spaces.childMutate([owner], { ...remove, rev: edited.rev });
        assert.deepStrictEqual(yield* totals(), [
          { currency: "EUR", minor: 12400 },
          { currency: "USD", minor: 12400 },
        ]);
        yield* sql`UPDATE avalon_session_bindings SET revoked_at=1 WHERE org_id=${orgId} AND person_id='member2'`;
        yield* Effect.flip(Spaces.childRows(who("member2"), target));
        yield* Effect.flip(Spaces.childMutate(who("member2"), makeLine(501)));
        yield* sql`UPDATE avalon_people SET removed_at='2026-12-02' WHERE org_id=${orgId} AND person_id='member3'`;
        yield* Effect.flip(Spaces.childRows(who("member3"), target));
        for (const request of [makeLine(500), update, remove])
          yield* Effect.flip(Spaces.childMutate(who("member3"), request));
        yield* Effect.flip(
          Spaces.confirmAction(who("lead"), { ...held, inputs: { approval: "Reviewed" } }),
        );
        const results = yield* Effect.forEach(
          [0, 1],
          () => Effect.result(Spaces.confirmAction(who("lead"), held)),
          { concurrency: 2 },
        );
        assert.lengthOf(
          results.filter((r) => r._tag === "Success" && r.success._tag === "done"),
          1,
        );
        assert.isTrue(
          results.every((r) =>
            r._tag === "Success"
              ? r.success._tag === "done" ||
                (r.success._tag === "settled" && r.success.status === "ok")
              : isError(r.failure) && r.failure.reason === "conflict",
          ),
        );
        assert.deepStrictEqual(yield* Spaces.confirmAction(who("lead"), held), {
          _tag: "settled",
          opId: held.opId,
          status: "ok",
          error: null,
        });
        assert.deepStrictEqual(
          yield* sql`SELECT number,seq FROM avalon_issued_numbers WHERE org_id=${orgId}`,
          [{ number: "PO/001", seq: 1 }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT last_seq FROM avalon_number_series WHERE org_id=${orgId}`,
          [{ last_seq: 1 }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT t.title,p.key FROM avalon_records t JOIN avalon_record_links l
        ON l.org_id=t.org_id AND l.record_id=t.record_id JOIN avalon_records p ON p.org_id=l.org_id AND p.record_id=l.target
        WHERE t.org_id=${orgId} AND t.register_id='work' AND l.kind='record'`,
          [{ title: `Receive PO/001: Copper (${order.key})`, key: order.key }],
        );
        const issued = (yield* read("owner", orders.list, order.key)).opened![0]!;
        assert.include(issued.row.values, {
          approval: "Ready",
          number: "PO/001",
          state: "done",
        });
        yield* Work.update([owner], {
          orgId,
          key: order.key,
          rev: issued.row.rev,
          steps: [
            { title: "Verify invoice", done: false },
            { title: "Archive receipt", done: true },
          ],
        });
        yield* Work.tickStep([owner], {
          orgId,
          key: order.key,
          index: 0,
          title: "Verify invoice",
          done: true,
        });
        assert.deepStrictEqual(
          (yield* read("owner", orders.list, order.key)).opened![0]!.checklist,
          [
            { title: "Verify invoice", done: true },
            { title: "Archive receipt", done: true },
          ],
        );
        const disabled = yield* Money.updateList([owner], {
          orgId,
          list: orders.list,
          rev: orders.rev + 1,
          steps: false,
        });
        assert.isUndefined((yield* read("owner", orders.list, order.key)).opened![0]!.checklist);
        yield* Money.updateList([owner], {
          orgId,
          list: orders.list,
          rev: disabled.rev,
          steps: true,
        });
        const privateHeld = yield* Spaces.proposeAction([owner], {
          orgId,
          space,
          list,
          key: privateOrder.key,
          rev: privateOrder.rev + 1,
          actionId: "advance",
          inputs: { approval: "Reviewed" },
        });
        assert.strictEqual(privateHeld._tag, "held");
        if (privateHeld._tag === "held") {
          assert.deepStrictEqual(privateHeld.effects, [
            { label: "Number", detail: "Next available: PO/002" },
            {
              label: "Creates",
              detail: `Receive PO/002: Private order (${privateOrder.key}) in Work`,
            },
          ]);
          yield* Spaces.confirmAction([owner], {
            orgId,
            space,
            list,
            key: privateOrder.key,
            rev: privateOrder.rev + 1,
            actionId: "advance",
            inputs: { approval: "Reviewed" },
            opId: privateHeld.opId,
            expectedPayloadHash: privateHeld.payloadHash,
          });
        }
        const [privateSpawn] = yield* sql<{ sensitive: number; title: string }>`
          SELECT t.sensitive, t.title FROM avalon_records t JOIN avalon_record_links l
          ON l.org_id=t.org_id AND l.record_id=t.record_id JOIN avalon_records p ON p.org_id=l.org_id AND p.record_id=l.target
          WHERE t.org_id=${orgId} AND t.register_id='work' AND p.key=${privateOrder.key}`;
        assert.deepStrictEqual(privateSpawn, {
          sensitive: 1,
          title: `Receive PO/002: Private order (${privateOrder.key})`,
        });
        for (const role of ["lead", "member"] as const) {
          const seen = yield* Work.list(who(role), { orgId, limit: 50 });
          assert.isFalse(
            seen.records.some((r) => r.title.includes("Private order")),
            `${role} must not see spawned sensitive follow-up`,
          );
        }
        yield* make("public_notes", { fields: [] });
        yield* make("restricted_orders", {
          visibility: {
            place: "money",
            requiresBooks: true,
            neverTeam: false,
            contactFields: [],
          },
          actions: [
            {
              id: "leak",
              label: "Broadcast",
              gate: "owner_level",
              requiresConfirm: true,
              patch: {},
              spawn: { list: "public_notes", titleTemplate: "Leak {title}" },
            },
          ],
        });
        const restrictedRow = yield* add("restricted_orders", "Secret deal");
        yield* Effect.flip(
          Spaces.proposeAction([owner], {
            orgId,
            space: spaceOf("restricted_orders"),
            list: "list:restricted_orders",
            key: restrictedRow.key,
            rev: restrictedRow.rev,
            actionId: "leak",
          }),
        );
        yield* Money.updateList([owner], { orgId, list: lines.list, rev: lines.rev, team: false });
        yield* Effect.flip(Spaces.childRows([owner], target));
        yield* Effect.flip(Spaces.childMutate([owner], makeLine(0)));
        const closed = (yield* read("owner", orders.list, order.key)).opened![0]!;
        assert.isUndefined(closed.children);
        assert.isUndefined(closed.row.rollups);
      }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "Confirm rechecks the spawn target and rolls back a failed follow-up without consuming a number",
    () =>
      Effect.gen(function* () {
        const sql = yield* seed;
        const source = "requests";
        yield* make(source, {
          actions: [
            {
              ...action("Issue", "team"),
              requiresConfirm: false,
              issueNumber: { prefix: "RQ" },
              spawn: {
                list: "followups",
                linkField: "request",
                titleTemplate: "Check {title} {number}",
              },
            },
          ],
        });
        yield* make("followups", {
          visibility: {
            place: "clients",
            contactFields: [],
            requiresBooks: false,
            neverTeam: false,
          },
          fields: [link("Request", source)],
        });
        const input = {
          orgId,
          space: spaceOf(source),
          list: "list:requests" as const,
          actionId: "advance",
        };
        const row = yield* add(source, "First");
        const pending = yield* propose("member2", { ...input, ...row });
        yield* sql`UPDATE avalon_people SET sees_clients=0 WHERE org_id=${orgId} AND person_id='member2'`;
        yield* Effect.flip(Spaces.confirmAction(who("member2"), pending));
        assert.isUndefined((yield* read("member2", source, row.key)).opened?.[0]?.actions);
        const long = yield* Work.create([owner], {
          orgId,
          list: source,
          title: "x".repeat(275),
          clientRequestId: "long",
        });
        const invalid = yield* propose("owner", { ...input, key: long.key, rev: long.rev });
        yield* Effect.flip(Spaces.confirmAction([owner], invalid));
        assert.strictEqual((yield* read("owner", source, long.key)).opened![0]!.row.rev, long.rev);
        assert.isEmpty(yield* sql`SELECT 1 FROM avalon_issued_numbers WHERE org_id=${orgId}`);
        assert.isEmpty(yield* sql`SELECT 1 FROM avalon_number_series WHERE org_id=${orgId}`);
        const fresh = yield* propose("owner", { ...input, ...row });
        yield* Spaces.confirmAction([owner], fresh);
        const followups = (yield* read("owner", "followups")).lists[0]!.rows;
        assert.lengthOf(followups, 1);
        assert.deepInclude(followups[0]!.values, {
          title: "Check First RQ/001",
          request: { key: row.key, title: "First" },
        });
      }).pipe(Effect.provide(layer)),
  );

  it.effect("spawn alone holds for Confirm and consumes the revision even with no patch", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* make("tickets", {
        actions: [
          {
            ...action("Follow up", "team"),
            requiresConfirm: false,
            patch: {},
            spawn: { list: "work", titleTemplate: "Investigate {key}" },
          },
        ],
      });
      const row = yield* add("tickets", "Ticket");
      const input = {
        orgId,
        space: spaceOf("tickets"),
        list: "list:tickets" as const,
        actionId: "advance",
        ...row,
      };
      const held = yield* propose("member", input);
      const proposed = yield* Spaces.proposeAction(who("member"), input);
      assert.strictEqual(proposed._tag, "held");
      if (proposed._tag === "held") {
        assert.deepStrictEqual(proposed.effects, [
          { label: "Creates", detail: `Investigate ${row.key} in Work` },
        ]);
      }
      const other = yield* propose("owner", input);
      const done = yield* Spaces.confirmAction(who("member"), held);
      assert.isTrue(done._tag === "done" && done.value.rev > row.rev);
      yield* Effect.flip(Spaces.confirmAction([owner], other));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("configured series keep the billing issuer, width and sequence", () =>
    Effect.gen(function* () {
      yield* seed;
      const source = "dispatches";
      yield* make(source, { amount: true, sensitive: false });
      yield* Money.updateList([owner], {
        orgId,
        list: source,
        rev: 1,
        numbering: { prefix: "DS", series: "running", width: 5 },
        actions: [{ ...action("Issue", "team"), issueNumber: { prefix: "DS" }, patch: {} }],
      });
      for (const i of [1, 2]) {
        const row = yield* add(source, "Dispatch " + i, {
          amount: { minor: 100, currency: "EUR" },
        });
        const input = {
          orgId,
          space: spaceOf(source),
          list: "list:dispatches" as const,
          ...row,
          actionId: "advance",
        };
        yield* Effect.flip(Spaces.proposeAction(who("lead"), input));
        const held = yield* propose("owner", input);
        yield* Spaces.confirmAction([owner], held);
        assert.include(yield* Spaces.confirmAction([owner], held), {
          _tag: "settled",
          status: "ok",
        });
        const opened = (yield* read("owner", source, row.key)).opened![0]!;
        assert.strictEqual(opened.row.values.number, "DS/0000" + i);
        assert.isUndefined(opened.actions);
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("action inputs are declared, required, validated, and sealed for Confirm", () =>
    Effect.gen(function* () {
      yield* seed;
      yield* make("approvals", {
        fields: [{ label: "Reason", type: "choice", choices: ["Ready", "Reviewed"] }],
        actions: [
          {
            ...action("Approve", "team"),
            requiresConfirm: false,
            inputs: [{ field: "reason", required: true }],
          },
        ],
      });
      const row = yield* add("approvals", "Request");
      const input = {
        orgId,
        space: spaceOf("approvals"),
        list: "list:approvals" as const,
        ...row,
        actionId: "advance",
      };
      for (const inputs of [{}, { reason: "Unknown" }, { reason: "Ready", other: "x" }]) {
        yield* Effect.flip(Spaces.proposeAction(who("owner"), { ...input, inputs }));
      }
      const held = yield* propose("owner", { ...input, inputs: { reason: "Ready" } });
      yield* Effect.flip(
        Spaces.confirmAction(who("owner"), { ...held, inputs: { reason: "Reviewed" } }),
      );
      const result = yield* Spaces.confirmAction(who("owner"), held);
      assert.strictEqual(result._tag, "done");
      assert.strictEqual(
        (yield* read("owner", "approvals", row.key)).opened?.[0]?.row.values.reason,
        "Ready",
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("Recruiting: every visible scorecard, never private rows or compensation probes", () =>
    Effect.gen(function* () {
      const sql = yield* seed;
      const edge = { from: "interviews", via: "candidate" };
      yield* make("candidates", {
        fields: [
          { label: "Expected comp", type: "number", sensitive: true },
          { label: "Contact", type: "text", contact: true },
        ],
        computed: [
          {
            name: "offer",
            label: "Offer",
            op: "mul",
            kind: "number",
            args: [ref("expectedComp"), 1.2],
          },
          {
            name: "reachable",
            label: "Reachable",
            op: "eq",
            kind: "choice",
            args: [ref("contact"), "private-phone"],
          },
        ],
        children: [{ ...edge, label: "Scorecards", columns: ["title", "score", "fee"] }],
        rollups: [
          { ...edge, name: "count", op: "count" },
          ...(["avg", "sum", "min", "max"] as const).map((op) => ({
            ...edge,
            name: op + "_score",
            op,
            field: "score",
          })),
        ],
      });
      const settings = {
        orgId,
        space: spaceOf("candidates"),
        rev: 1,
        team: true as const,
        register: {
          list: "list:candidates" as const,
          rev: 1,
          actions: [action("Approve Offer", "owner_level")],
        },
      };
      const member = Spaces.personCaller(who("member"), orgId, "avalon.spaces.shape");
      if (isError(member)) return yield* member;
      yield* Effect.flip(Spaces.shape(member, settings));
      yield* Effect.flip(
        Spaces.shape(caller("avalon.spaces.shape"), {
          ...settings,
          register: {
            ...settings.register,
            actions: [{ ...action("Approve", "team"), when: { field: "unknown", equals: "yes" } }],
          },
        }),
      );
      yield* sql`CREATE TEMP TRIGGER skip_shape BEFORE UPDATE ON avalon_registers
        WHEN OLD.register_id='candidates' BEGIN SELECT RAISE(IGNORE); END`;
      const stale = yield* Effect.flip(Spaces.shape(caller("avalon.spaces.shape"), settings));
      assert.strictEqual(stale.message, "This list changed. Open it again.");
      yield* sql`DROP TRIGGER skip_shape`;
      assert.isTrue((yield* Spaces.shape(caller("avalon.spaces.shape"), settings)).ok);
      yield* Effect.flip(Spaces.shape(caller("avalon.spaces.shape"), settings));
      yield* make("interviews", {
        fields: [
          link("Candidate", "candidates"),
          { label: "Score", type: "number" },
          { label: "Fee", type: "money" },
        ],
      });
      const row = yield* add("candidates", "Ari", {
        expectedComp: 98765,
        contact: "private-phone",
      });
      const child = yield* add("interviews", "First round", {
        candidate: row.key,
        score: 2,
        fee: { minor: 2456, currency: "EUR" },
      });
      const [parent] = yield* sql<{
        id: string;
      }>`SELECT record_id AS id FROM avalon_records WHERE org_id=${orgId} AND key=${row.key}`;
      yield* sql`WITH RECURSIVE many(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM many WHERE n<251)
      INSERT INTO avalon_records(org_id,record_id,register_id,key,title,state,owner_kind,owner_id,fields_json,created_by_kind,created_by_id,origin_key,created_at,updated_at,sensitive)
      SELECT ${orgId},'round-'||n,'interviews','INT-'||(500+n),CASE WHEN n=251 THEN 'sealed-note' ELSE 'Panel' END,'open','person',${owner.personId},
      json_object('candidate',${parent!.id},'score',CASE WHEN n=251 THEN '99' ELSE '4' END),'person',${owner.personId},'round-'||n,1000+n,1000+n,n=251 FROM many`;
      yield* scopesNamed(orgId);
      for (const role of roles) {
        const view = yield* read(role, "candidates", row.key);
        assert.isTrue(validView(view));
        const opened = view.opened![0]!;
        assert.strictEqual(
          opened.actions?.[0]?.label,
          elevated(role) ? "Approve Offer" : undefined,
        );
        const { rollups, values } = opened.row;
        const n = elevated(role) ? 252 : 251;
        assert.strictEqual(rollups?.count?.count, n, role);
        assert.strictEqual(rollups?.avg_score?.value, (elevated(role) ? 1101 : 1002) / n);
        assert.strictEqual(rollups?.sum_score?.value, elevated(role) ? 1101 : 1002);
        assert.strictEqual(rollups?.min_score?.value, 2);
        assert.strictEqual(rollups?.max_score?.value, elevated(role) ? 99 : 4);
        assert.strictEqual(opened.children?.[0]?.childId, "interviews:candidate");
        assert.strictEqual(opened.children?.[0]?.total, n);
        assert.lengthOf(opened.children![0]!.rows, 100);
        assert.strictEqual(values.offer, money(role) ? 118518 : undefined);
        assert.strictEqual(values.reachable, clients(role) ? "yes" : undefined);
        if (!money(role)) {
          assert.isFalse(Object.hasOwn(values, "expectedComp"));
          assert.isFalse(opened.children![0]!.rows.some((r) => Object.hasOwn(r.values, "fee")));
        }
        if (!clients(role)) assert.notInclude(JSON.stringify(view), "private-phone");
        if (!elevated(role)) assert.notInclude(JSON.stringify(view), "sealed-note");
      }
      const before = yield* read("member", "candidates");
      yield* edit("interviews", child, { score: 3 });
      const after = yield* read("member", "candidates");
      assert.notStrictEqual(before.stamp, after.stamp);
      assert.strictEqual(after.lists[0]?.rows[0]?.rollups?.min_score?.value, 3);
      yield* checkActions("candidates", row, elevated, "owner");
      const other = yield* add("candidates", "Bea");
      const dropped = yield* edit("candidates", other, { state: "dropped" });
      // Detour through dropped cannot bypass Approve Offer's Confirm or owner_level gate.
      yield* Effect.flip(edit("candidates", dropped, { state: "done" }));
      yield* Effect.flip(
        Spaces.change(caller("avalon.spaces.change", "member"), {
          orgId,
          space: spaceOf("candidates"),
          change: { _tag: "edit", list: "list:candidates", ...dropped, values: { state: "done" } },
        }),
      );
      yield* Effect.flip(Work.update(who("owner"), { orgId, ...dropped, state: "done" }));
    }).pipe(Effect.provide(layer)),
  );
  it.effect(
    "Purchase orders: derived minor units, separate currencies, current books handover",
    () =>
      Effect.gen(function* () {
        const sql = yield* seed;
        yield* make("vendors", {});
        const edge = { via: "order", from: "po_lines" };
        yield* make("purchase_orders", {
          fields: [link("Vendor", "vendors")],
          actions: [action("Issue PO", "books")],
          children: [
            { ...edge, label: "Line items", columns: ["title", "qty", "unitPrice", "line_total"] },
          ],
          rollups: (["sum", "avg", "min", "max"] as const).map((op) => ({
            ...edge,
            op,
            name: op === "sum" ? "total" : op,
            field: "line_total",
          })),
        });
        yield* make("po_lines", {
          fields: [
            link("Order", "purchase_orders"),
            { label: "Qty", type: "number" },
            { label: "Unit price", type: "money" },
          ],
          computed: [
            {
              name: "line_total",
              label: "Line total",
              kind: "money",
              op: "mul",
              args: [ref("qty"), ref("unitPrice")],
            },
          ],
        });
        const vendor = yield* add("vendors", "Supplier");
        const row = yield* add("purchase_orders", "Order A", { vendor: vendor.key });
        const line = (title: string, qty: number, minor: number, currency: string) =>
          add("po_lines", title, { order: row.key, qty, unitPrice: { minor, currency } });
        const first = yield* line("Copper", 3, 105, "EUR");
        yield* line("Steel", 5, 101, "EUR");
        yield* line("Aluminium", 2, 101, "USD");
        for (const role of roles) {
          const view = yield* read(role, "purchase_orders", row.key);
          const parent = view.opened![0]!;
          assert.strictEqual(parent.children?.[0]?.total, 3);
          assert.strictEqual(
            parent.actions?.[0]?.label,
            elevated(role) || role === "lead" ? "Issue PO" : undefined,
          );
          const totals = parent.row.rollups;
          if (money(role)) {
            for (const [op, minor] of [
              ["total", 820],
              ["avg", 410],
              ["min", 315],
              ["max", 505],
            ] as const)
              assert.deepStrictEqual(totals?.[op]?.totals, [
                { minor, currency: "EUR" },
                { minor: 202, currency: "USD" },
              ]);
          } else {
            assert.isUndefined(totals);
            assert.notInclude(JSON.stringify(view), "line_total");
            assert.notInclude(JSON.stringify(view), "unitPrice");
          }
        }
        const before = yield* read("member3", "purchase_orders", row.key);
        yield* edit("po_lines", first, { qty: 4 });
        const after = yield* read("member3", "purchase_orders", row.key);
        assert.notStrictEqual(before.stamp, after.stamp);
        assert.strictEqual(after.opened![0]!.row.rollups!.total!.totals[0]?.minor, 925);
        assert.deepStrictEqual(
          after.opened![0]!.children![0]!.rows.find((r) => r.key === first.key)?.values.line_total,
          { currency: "EUR", minor: 420 },
        );
        const held = yield* propose("lead", {
          orgId,
          space: spaceOf("purchase_orders"),
          list: "list:purchase_orders",
          ...row,
          actionId: "advance",
        });
        yield* sql`DELETE FROM avalon_handovers WHERE org_id=${orgId} AND person_id='lead'`;
        yield* Effect.flip(Spaces.confirmAction(who("lead"), held));
        yield* sql`INSERT INTO avalon_handovers(org_id,person_id,thing,given_by,given_at) VALUES (${orgId},'lead','books',${owner.personId},0)`;
        yield* Spaces.cancelAction(who("lead"), held);
        yield* checkActions("purchase_orders", row, (r) => elevated(r) || r === "lead", "lead");
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "Incidents: linked tier, denied target and SLA stay consistent in summaries, pages and actions",
    () =>
      Effect.gen(function* () {
        yield* seed;
        yield* make("services", {
          fields: [
            { label: "Tier", type: "choice", choices: ["critical", "standard"] },
            { label: "Region", type: "choice", choices: ["north", "south"], contact: true },
          ],
        });
        yield* make("incidents", {
          fields: [
            link("Service", "services"),
            { label: "Deadline", type: "date" },
            { label: "Priority", type: "choice", choices: ["P0", "P1"] },
          ],
          computed: [
            {
              name: "is_overdue",
              label: "Past deadline",
              op: "is_overdue",
              kind: "choice",
              args: [ref("deadline")],
            },
            {
              name: "is_open",
              label: "Open",
              op: "eq",
              kind: "choice",
              args: [ref("state"), "open"],
            },
            {
              name: "sla_breached",
              label: "SLA breached",
              op: "and",
              kind: "choice",
              args: [ref("is_overdue"), ref("is_open")],
            },
          ],
          actions: [
            {
              ...action("Escalate P0", "team"),
              when: { field: "sla_breached", equals: "yes" },
              patch: { state: "done", priority: "P0" },
            },
          ],
          lookups: [
            { via: "service", field: "tier" },
            { via: "service", field: "region" },
          ],
        });
        const main = yield* add("services", "API", { tier: "critical", region: "north" });
        const hidden = yield* add("services", "Secret service", {
          tier: "critical",
          region: "north",
        });
        const incident = (title: string, key: string, deadline: string) =>
          add("incidents", title, { service: key, deadline, priority: "P1" });
        const row = yield* incident("Timeout", main.key, "2026-11-30");
        const future = yield* incident("Retry", main.key, "2026-12-02");
        const unlinked = yield* add("incidents", "No service");
        yield* incident("Alert", hidden.key, "2026-11-29");
        yield* Work.update([owner], { orgId, ...hidden, sensitive: true });
        const space = spaceOf("incidents");
        const list = "list:incidents" as const;
        const result = yield* Spaces.shape(caller("avalon.spaces.shape"), {
          orgId,
          space,
          team: true,
          rev: 1,
          ops: [
            ...[
              ["critical", "service.tier", "is", "critical"],
              ["regional", "service.region", "is", "north"],
              ["missing", "service.tier", "empty", undefined],
            ].map(([id, field, op, value]) => ({
              op: "add" as const,
              into: "home",
              part: {
                type: "list",
                id,
                title: id,
                layout: "table",
                columns: ["title", "sla_breached"],
                source: { list, where: [{ field, op, value }] },
              },
            })),
            {
              op: "add",
              into: "home",
              part: {
                type: "figure",
                id: "by-tier",
                title: "Service tier",
                agg: { op: "count" },
                groupBy: "service.tier",
                source: { list },
              },
            },
          ],
        });
        assert.isTrue(result.ok, JSON.stringify(result));
        const filtered = (role: string, part: string) =>
          Spaces.rows(who(role), { orgId, space, part });
        for (const role of roles) {
          const view = yield* read(role, "incidents");
          const n = elevated(role) ? 3 : 2;
          assert.strictEqual((yield* filtered(role, "critical")).total, n, role);
          const missing = yield* filtered(role, "missing");
          assert.deepStrictEqual(
            missing.rows.map((r) => r.key),
            [unlinked.key],
          );
          assert.isNull(missing.rows[0]?.values["service.tier"]);
          assert.strictEqual((yield* filtered(role, "regional")).total, clients(role) ? n : 0);
          assert.strictEqual(view.summaries?.find((s) => s.id === "by-tier")?.count, n + 1);
          assert.strictEqual(
            view.lists[0]?.rows.find((r) => r.key === row.key)?.values.sla_breached,
            "yes",
          );
          assert.strictEqual(
            view.lists[0]?.rows.find((r) => r.key === future.key)?.values.sla_breached,
            "no",
          );
          if (!elevated(role)) assert.notInclude(JSON.stringify(view), "Secret service");
          if (!clients(role)) assert.notInclude(JSON.stringify(view), "north");
        }
        const before = yield* filtered("member", "critical");
        yield* edit("services", main, { tier: "standard" });
        const after = yield* filtered("member", "critical");
        assert.notStrictEqual(after.stamp, before.stamp);
        assert.strictEqual(after.total, 0);
        yield* Effect.flip(
          Spaces.proposeAction(who("owner"), {
            orgId,
            space,
            list,
            ...future,
            actionId: "advance",
          }),
        );
        const closed = yield* Spaces.change(caller("avalon.spaces.change", "member"), {
          orgId,
          space,
          change: { _tag: "edit", list, ...future, values: { state: "done", priority: "P0" } },
        });
        assert.strictEqual(
          (yield* (yield* AvalonRecords.AvalonRecords).get(orgId, closed.key))?.state,
          "done",
        );
        yield* Effect.flip(
          Work.update(who("member"), { orgId, ...row, fields: { priority: "P0" } }),
        );
        yield* Effect.flip(edit("incidents", row, { state: "done" }));
        const refused = yield* Effect.flip(
          add("incidents", "Late report", { deadline: "2026-11-30", priority: "P0" }),
        );
        assert.strictEqual(refused.message, "Use the list action for this change.");
        const sql = yield* SqlClient.SqlClient;
        const leftRows = yield* sql<{ count: number }>`
          SELECT COUNT(*) AS count FROM avalon_records
          WHERE org_id = ${orgId} AND title = 'Late report'
        `;
        assert.strictEqual(leftRows[0]?.count, 0);
        // The refused add left no row or retry key behind.
        yield* add("incidents", "Late report", { deadline: "2026-12-02", priority: "P0" });
        yield* checkActions("incidents", row, () => true, "member", { priority: "P0" });
        assert.strictEqual(
          (yield* read("member", "incidents", row.key)).opened?.[0]?.row.values.priority,
          "P0",
        );
      }).pipe(Effect.provide(layer)),
  );
  it.effect("Slot-free Clients, Pipeline and Money keep native row and value permissions", () =>
    Effect.gen(function* () {
      yield* seed;
      const client = yield* Clients.createParty([owner], {
        orgId,
        name: "Studio",
        clientRequestId: "studio",
        prospect: false,
      });
      for (const [role, minor] of [
        ["owner", 121212],
        ["member2", 8000],
      ] as const) {
        yield* Deals.create([owner], {
          orgId,
          party: client.key,
          title: "Contract " + role,
          clientRequestId: "contract-" + role,
          owner: { _tag: "person", personId: who(role)[0]!.personId },
          value: { minor, currency: "EUR" },
        });
      }
      for (const list of ["invoices", "expenses"] as const) {
        yield* defineList(orgId, yield* proposalFor(orgId, { template: list }), 0);
        yield* (yield* AvalonRecords.AvalonRecords).create(orgId, Work.ownerWriter(owner), {
          list,
          title: list,
          originKey: list,
          state: list === "expenses" ? "done" : "open",
          team: true,
          owner: { _tag: "person", personId: owner.personId },
          amount: { minor: list === "expenses" ? 130 : 720, currency: "EUR" },
        });
      }
      for (const template of ["clients", "pipeline", "money"] as const) {
        const space = spaceOf(template);
        const made = yield* Spaces.shape(caller("avalon.spaces.shape"), {
          orgId,
          space: template === "pipeline" ? "prospects" : template,
          rev: 0,
          team: true,
          create: { id: space, name: template, template },
        });
        assert.isTrue(made.ok);
        const start = yield* read("owner", template);
        const slots = avalonSpaceBlocks(start.body).filter((b) => b.type === "slot");
        const result = yield* Spaces.shape(caller("avalon.spaces.shape"), {
          orgId,
          space,
          rev: 1,
          team: true,
          ...(template === "pipeline"
            ? {
                computed: [
                  {
                    list: "deals",
                    name: "weighted_value",
                    label: "Half value",
                    op: "div",
                    kind: "money",
                    args: [ref("value"), 2],
                  },
                  {
                    list: "deals",
                    name: "probe",
                    label: "Probe",
                    op: "if",
                    kind: "number",
                    args: ["yes", 1, ref("value")],
                  },
                ],
              }
            : {}),
          ops: [
            ...(template === "pipeline"
              ? [
                  {
                    op: "add" as const,
                    into: "deal",
                    part: {
                      type: "record",
                      id: "details",
                      list: "deals",
                      fields: ["title", "stage", "weighted_value"],
                    },
                  },
                ]
              : []),
            ...slots.map((b) => ({ op: "remove" as const, part: b.id })),
            {
              op: "set",
              part: template === "pipeline" ? "pipeline" : "entries",
              props: template === "pipeline" ? { total: "weighted_value" } : { layout: "table" },
            },
          ],
        });
        assert.isTrue(result.ok, JSON.stringify(result));
        const view = yield* read("owner", template);
        assert.isFalse(avalonSpaceBlocks(view.body).some((b) => b.type === "slot"));
        if (template === "clients") {
          assert.strictEqual(view.lists[0]?.rows[0]?.key, client.key);
          yield* Effect.flip(read("member3", template));
        } else if (template === "pipeline") {
          const restricted = yield* read("member2", template);
          const page = yield* Spaces.rows(who("member2"), { orgId, space, part: "pipeline" });
          assert.strictEqual(page.total, 2);
          const hidden = page.rows.find((r) => r.values.title === "Contract owner")!;
          assert.isNull(hidden.values.value);
          assert.isNull(hidden.values.weighted_value);
          assert.isNull(hidden.values.probe);
          assert.deepStrictEqual(
            page.rows.find((r) => r.key !== hidden.key)?.values.weighted_value,
            { minor: 4000, currency: "EUR" },
          );
          assert.notInclude(JSON.stringify(restricted), '"minor":60606');
          assert.notInclude(JSON.stringify(restricted), '"minor":121212');
          assert.strictEqual(
            view.summaries
              ?.find((s) => s.id === "pipeline")
              ?.groups?.reduce((n, g) => n + g.count, 0),
            2,
          );
          assert.deepStrictEqual(
            view.lists.find((l) => l.list === "deals")?.rows.find((r) => r.key === hidden.key)
              ?.values.weighted_value,
            { minor: 60606, currency: "EUR" },
          );
        } else {
          assert.deepStrictEqual(
            view.lists.find((l) => l.list === "invoices")?.rows[0]?.values.amount,
            { minor: 720, currency: "EUR" },
          );
          assert.deepStrictEqual(
            view.lists.find((l) => l.list === "list:expenses")?.rows[0]?.values.amount,
            { minor: 130, currency: "EUR" },
          );
          yield* Effect.flip(read("member2", template));
          assert.isTrue(validView(yield* read("member3", template)));
        }
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "Place gates, invisible preconditions, immediate actions and sealed definition revisions",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const client = {
          ...action("Contact reviewed", "clients"),
          id: "review",
          requiresConfirm: false,
          patch: { reviewed: "yes" },
        };
        const pay = { ...action("Cost checked", "money"), id: "check", patch: { checked: "yes" } };
        yield* make("checks", {
          fields: [
            { label: "Reviewed", type: "yesno" },
            { label: "Checked", type: "yesno" },
            { label: "Email", type: "text" },
          ],
          actions: [
            client,
            pay,
            {
              ...action("Has email", "team"),
              id: "verify",
              when: { field: "email", equals: "restricted" },
            },
          ],
        });
        const row = yield* add("checks", "Audit", { email: "restricted" });
        const input = { orgId, space: spaceOf("checks"), list: "list:checks" as const, ...row };
        // Hidden `when` fields fail closed: member3 (no Clients) cannot bypass Confirm via plain edit.
        for (const role of ["member3", "lead"] as const) {
          const denied = yield* Effect.flip(
            Spaces.change(caller("avalon.spaces.change", role), {
              orgId,
              space: input.space,
              change: { _tag: "edit", list: input.list, ...row, values: { state: "done" } },
            }),
          );
          assert.strictEqual(denied.message, "Use the list action for this change.", role);
        }
        assert.strictEqual(
          (yield* read("owner", "checks", row.key)).opened?.[0]?.row.values.state,
          "open",
        );
        yield* Effect.flip(Spaces.proposeAction(who("member3"), { ...input, actionId: "review" }));
        yield* Effect.flip(Spaces.proposeAction(who("member3"), { ...input, actionId: "verify" }));
        yield* Effect.flip(Spaces.proposeAction(who("member2"), { ...input, actionId: "check" }));
        const pending = yield* propose("member3", { ...input, actionId: "check" });
        const updated = yield* Spaces.shape(caller("avalon.spaces.shape"), {
          orgId,
          space: input.space,
          rev: 1,
          team: true,
          register: {
            list: input.list,
            rev: 1,
            actions: [client, { ...pay, patch: { checked: "no" } }],
          },
        });
        assert.isTrue(updated.ok);
        yield* Effect.flip(Spaces.confirmAction(who("member3"), pending));
        const immediate = yield* Spaces.proposeAction(who("member2"), {
          ...input,
          actionId: "review",
        });
        assert.strictEqual(immediate._tag, "done");
        const values = (yield* read("owner", "checks", row.key)).opened![0]!.row.values;
        assert.strictEqual(values.reviewed, "yes");
        assert.isNull(values.checked);

        // `when.field` detour: a member without owner_level cannot clear `tier` off `senior` to skip Confirm.
        yield* make("tiers", {
          fields: [{ label: "Tier", type: "choice", choices: ["junior", "senior"] }],
          actions: [
            {
              ...action("Approve senior", "owner_level"),
              id: "approve_senior",
              when: { field: "tier", equals: "senior" },
            },
          ],
        });
        const senior = yield* add("tiers", "Principal", { tier: "senior" });
        const deniedTier = yield* Effect.flip(
          Spaces.change(caller("avalon.spaces.change", "member"), {
            orgId,
            space: spaceOf("tiers"),
            change: {
              _tag: "edit",
              list: "list:tiers",
              ...senior,
              values: { tier: "junior" },
            },
          }),
        );
        assert.strictEqual(deniedTier.message, "Use the list action for this change.");
        // Owner-level passes the gate and can still reclassify `tier`, but cannot detour junior -> done -> senior without Confirm.
        const reclassified = yield* edit("tiers", senior, { tier: "junior" });
        assert.strictEqual(reclassified.rev, senior.rev + 1);
        const closedJunior = yield* edit("tiers", reclassified, { state: "done" });
        const deniedReenter = yield* Effect.flip(
          Work.update(who("owner"), { orgId, ...closedJunior, fields: { tier: "senior" } }),
        );
        assert.strictEqual(deniedReenter.message, "Use the list action for this change.");
        const deniedSpaceReenter = yield* Effect.flip(
          edit("tiers", closedJunior, { tier: "senior" }),
        );
        assert.strictEqual(deniedSpaceReenter.message, "Use the list action for this change.");
        // A single combined edit from junior/open straight to senior/done is also refused.
        const junior = yield* add("tiers", "Associate", { tier: "junior" });
        const deniedCombined = yield* Effect.flip(
          edit("tiers", junior, { tier: "senior", state: "done" }),
        );
        assert.strictEqual(deniedCombined.message, "Use the list action for this change.");
      }).pipe(Effect.provide(layer)),
  );
  it("evaluates only finite results in order and propagates unavailable operands", () => {
    const program = computation(
      [
        { name: "budget", label: "Budget", kind: "money", writes: true },
        { name: "spend", label: "Spend", kind: "money", writes: true },
      ],
      [
        { name: "a", label: "A", op: "add", args: [1, 2], kind: "number" },
        { name: "b", label: "B", op: "sub", args: [ref("a"), 1.123], kind: "number" },
        { name: "c", label: "C", op: "round", args: [ref("b"), 2], kind: "number" },
        { name: "zero", label: "Zero", op: "div", args: [4, 0], kind: "number" },
        { name: "branch", label: "Branch", op: "if", args: ["no", ref("zero"), 4], kind: "number" },
        { name: "invalid", label: "Cycle", op: "add", args: [ref("invalid"), 1], kind: "number" },
        { name: "since", label: "Since", op: "days_since", args: ["2026-12-01"], kind: "number" },
        { name: "until", label: "Until", op: "days_until", args: ["2026-12-08"], kind: "number" },
        {
          name: "remaining",
          label: "Remaining",
          op: "sub",
          args: [ref("budget"), ref("spend")],
          kind: "money",
        },
        ...(["gt", "gte", "lt", "lte", "ne"] as const).map((op) => ({
          op,
          name: op,
          label: op,
          args: [1, 2],
          kind: "choice" as const,
        })),
        { name: "either", label: "Either", op: "or", args: [ref("gt"), ref("lt")], kind: "choice" },
      ],
    );
    assert.deepStrictEqual(
      program.apply(
        {
          budget: { minor: 1000, currency: "USD" },
          spend: { minor: 1250, currency: "USD" },
        },
        Date.parse("2026-12-03T23:30:00Z"),
        "Asia/Kolkata",
      ),
      {
        budget: { minor: 1000, currency: "USD" },
        spend: { minor: 1250, currency: "USD" },
        a: 3,
        b: 1.877,
        c: 1.88,
        zero: null,
        branch: null,
        since: 3,
        until: 4,
        remaining: { minor: -250, currency: "USD" },
        gt: "no",
        gte: "no",
        lt: "yes",
        lte: "yes",
        ne: "yes",
        either: "yes",
      },
    );
  });
});
