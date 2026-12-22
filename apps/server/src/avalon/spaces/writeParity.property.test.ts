import "../chat/AvalonChatService.ts";
import { assert, it } from "@effect/vitest";
import { AvalonChatError, type AvalonSpaceChange } from "@t3tools/contracts";
import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Vcs from "../../vcs/VcsProcess.ts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as Workspace from "../gendocs/workspace.ts";
import { layer, registerProgram, seedFigure } from "../ui/AvalonUi.testkit.ts";
import { prepareWrite } from "../ui/spaceWrite.ts";
import { defineList, proposalFor } from "../work/registers.ts";
import * as Work from "../work/ownerWork.ts";
import * as Spaces from "./AvalonSpaces.ts";

const services = Workspace.layer.pipe(Layer.provide(Vcs.layer), Layer.provideMerge(layer));
const space = "team-bundles000000001";
const list = "list:items";
const bit = Arbitrary.schema(Schema.Boolean);
const trial = Arbitrary.all({
  role: Arbitrary.schema(Schema.Literals(["member", "co_owner"])),
  place: Arbitrary.schema(Schema.Literals(["clients", "money", "none"])),
  clients: bit,
  money: bit,
  books: bit,
  requiresBooks: bit,
  field: Arbitrary.schema(Schema.Literals(["score", "expectedComp", "double"])),
  op: Arbitrary.schema(Schema.Literals(["add", "edit", "remove"])),
  stale: bit,
});
const chatError = Schema.is(AvalonChatError);

it.effect.prop(
  "figure, child and governed input writes never exceed the same Space change",
  [trial],
  ([sample]) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { field, role, place, clients, money, books, requiresBooks, op } = sample;
      const { orgId, who, target } = yield* seedFigure(registerProgram(space, [field], "items"));
      const owner = who("rhea")[0]!;
      yield* sql`UPDATE avalon_people SET access=${role},sees_clients=${Number(clients)},sees_money=${Number(money)}
      WHERE org_id=${orgId} AND person_id='dev'`;
      if (books)
        yield* sql`INSERT INTO avalon_handovers(org_id,person_id,thing,given_by,given_at)
      VALUES (${orgId},'dev','books',${owner.personId},0)`;
      yield* scopesNamed(orgId);
      yield* defineList(
        orgId,
        yield* proposalFor(orgId, {
          name: "Bundles",
          id: "bundles",
          autoPrefix: true,
          team: true,
          fields: [],
          children: [
            {
              from: "items",
              via: "bundle",
              label: "Items",
              columns: ["title", "score", "expectedComp", "double"],
              writable: { add: true, edit: true, remove: true },
            },
          ],
        }),
        0,
      );
      yield* defineList(
        orgId,
        yield* proposalFor(orgId, {
          name: "Items",
          id: "items",
          autoPrefix: true,
          team: true,
          sensitive: false,
          visibility: { place, requiresBooks, neverTeam: false, contactFields: [] },
          fields: [
            { label: "Bundle", type: "link", link: "list", linkList: "bundles" },
            { label: "Score", type: "number" },
            { label: "Expected comp", type: "number", sensitive: true },
          ],
          computed: [
            {
              name: "double",
              label: "Double",
              op: "mul",
              args: [{ field: "score" }, 2],
              kind: "number",
            },
          ],
          actions: [
            {
              id: "grade",
              label: "Grade",
              gate: "team",
              requiresConfirm: true,
              patch: {},
              inputs: [{ field: "score" }, { field: "expectedComp" }],
            },
          ],
        }),
        0,
      );
      const shape = Spaces.personCaller([owner], orgId, "avalon.spaces.shape");
      if (chatError(shape)) return yield* shape;
      assert.isTrue(
        (yield* Spaces.shape(shape, {
          orgId,
          space: "tasks",
          team: true,
          rev: 0,
          create: { id: space, name: "Bundles", list: "list:bundles" },
        })).ok,
      );
      const parent = yield* Work.create([owner], {
        orgId,
        list: "bundles",
        title: "Bundle",
        clientRequestId: "bundle",
      });
      const child = {
        orgId,
        space,
        parentKey: parent.key,
        childId: "items:bundle",
        clientRequestId: "test",
      };
      const add = { ...child, op: "add" as const, fields: { title: "Sample", score: 1 } };
      yield* Effect.flip(Spaces.childMutate([owner], add));
      const shaped = yield* Spaces.shape(shape, {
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
              id: "items",
              title: "Items",
              layout: "table",
              columns: ["title", "score"],
              source: { list },
            },
          },
        ],
      });
      assert.isTrue(shaped.ok, JSON.stringify(shaped));
      const row = yield* Spaces.childMutate([owner], { ...add, clientRequestId: "seed" });
      // Exercise the actual write (including lazy guards) against identical starting rows.
      // Roll back the probe, including its receipt, before trying the next entry point.
      const probe = <A, E, R>(write: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          const rolled = yield* Effect.flip(
            sql.withTransaction(
              Effect.gen(function* () {
                const result = yield* Effect.result(write);
                if (result._tag === "Failure") {
                  assert.isTrue(chatError(result.failure), String(result.failure));
                  if (chatError(result.failure))
                    assert.notStrictEqual(result.failure.reason, "unavailable");
                }
                assert.isEmpty(
                  yield* sql`SELECT 1 FROM avalon_records WHERE org_id=${orgId}
          AND register_id='items' AND json_type(fields_json,'$.double') IS NOT NULL`,
                );
                return yield* Effect.fail(result._tag === "Success");
              }),
            ),
          );
          if (typeof rolled !== "boolean") return yield* rolled;
          return rolled;
        });
      for (const name of ["rhea", "dev"]) {
        const people = who(name);
        const caller = Spaces.personCaller(people, orgId, "avalon.spaces.change");
        if (chatError(caller)) return yield* caller;
        const direct = (change: AvalonSpaceChange) =>
          probe(Spaces.change(caller, { orgId, space, change }));
        const rev = row.rev + Number(name === "dev" && sample.stale);
        const values = { [field]: 12 };
        const edit = { _tag: "edit", list, key: row.key, rev, values } as const;
        const allowed = yield* direct(edit);
        const figure = yield* probe(
          Effect.gen(function* () {
            const prepared = yield* prepareWrite(
              people,
              target,
              {
                actionId: "edit",
                clientRequestId: "edit",
                key: row.key,
                rev,
                values: [{ field, value: 12 }],
              },
              "confirm",
            );
            yield* prepared.write;
          }),
        );
        const governed = yield* probe(
          Effect.gen(function* () {
            const input = {
              orgId,
              space,
              list,
              key: row.key,
              rev,
              actionId: "grade",
              inputs: values,
            } as const;
            const held = yield* Spaces.proposeAction(people, input);
            if (held._tag !== "held") return assert.fail("expected confirmation");
            yield* Spaces.confirmAction(people, {
              ...input,
              opId: held.opId,
              expectedPayloadHash: held.payloadHash,
            });
          }),
        );
        assert.isTrue(
          allowed || (!figure && !governed),
          JSON.stringify({ sample, name, allowed, figure, governed }),
        );
        const fields = { title: "Another", ...values };
        const canonical =
          op === "edit"
            ? allowed
            : yield* direct(
                op === "add"
                  ? {
                      _tag: "add",
                      list,
                      clientRequestId: "test",
                      values: { ...fields, bundle: parent.key },
                    }
                  : { ...edit, values: { state: "dropped" } },
              );
        const bound = { ...child, childKey: row.key, rev };
        const narrower = yield* probe(
          Spaces.childMutate(
            people,
            op === "add"
              ? { ...child, op, fields }
              : op === "remove"
                ? { ...bound, op }
                : { ...bound, op, fields: values },
          ),
        );
        assert.isTrue(
          canonical || !narrower,
          JSON.stringify({ sample, name, canonical, narrower }),
        );
        if (field === "double") {
          assert.isFalse(allowed || figure || governed);
          if (op !== "remove") assert.isFalse(narrower);
        }
        if (name === "rhea" && field === "score") {
          assert.isTrue(
            allowed && figure && governed && narrower,
            JSON.stringify({ sample, allowed, figure, governed, narrower }),
          );
        }
      }
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 32 } },
);
