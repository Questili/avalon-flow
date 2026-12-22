import "../chat/AvalonChatService.ts";
import { assert, describe, it } from "@effect/vitest";
import {
  AVALON_UI_CREATE_TARGET,
  AvalonChatError,
  AvalonPersonId,
  AvalonUiSnapshot,
  AvalonUiProposal,
  AvalonUiProposeInput,
  type AvalonUiCell,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import * as AvalonSpaces from "../spaces/AvalonSpaces.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import * as Deals from "../work/deals.ts";
import * as Money from "../work/ownerMoney.ts";
import * as Clients from "../work/ownerClients.ts";
import * as Work from "../work/ownerWork.ts";
import { defineList, presetDefinition, proposalFor } from "../work/registers.ts";
import { cancel, confirm, propose } from "./actions.ts";
import { cellOf, snapshot, type UiTarget } from "./bind.ts";
import {
  addRegister,
  at,
  layer,
  purchasing,
  recruiting,
  registerProgram,
  seedFigure,
} from "./AvalonUi.testkit.ts";

const wire = Schema.encodeSync(AvalonUiSnapshot);
const decodeRequest = Schema.decodeUnknownSync(AvalonUiProposeInput);
const decodeReview = Schema.decodeUnknownSync(AvalonUiProposal);
const isChatError = Schema.is(AvalonChatError);
const ask = (
  target: UiTarget,
  values: Record<string, AvalonUiCell>,
  row?: { key: string; rev: number },
  id = "tap",
) =>
  decodeRequest({
    ...target,
    actionId: row ? "edit" : "create",
    ...(row ? { selection: row.key, revision: row.rev } : AVALON_UI_CREATE_TARGET),
    values: Object.entries(values).map(([field, value]) => ({ field, value })),
    clientRequestId: id,
  });
const tap = (target: UiTarget, proposal: AvalonUiProposal) => {
  const { opId, payload, payloadHash } = decodeReview(JSON.parse(JSON.stringify(proposal)));
  return { ...target, opId, payload, expectedPayloadHash: payloadHash };
};
const denied = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(effect).pipe(
    Effect.map((error) => {
      assert.isTrue(isChatError(error), String(error));
      if (isChatError(error)) assert.notStrictEqual(error.reason, "unavailable");
    }),
  );

const setup = Effect.fn("test.setup")(function* (
  space: string,
  fields: string[],
  part = "entries",
  columns = fields,
) {
  const base = yield* seedFigure(registerProgram(space, fields, part, columns));
  const { orgId, who } = base;
  const owner = who("rhea")[0]!;
  const sql = yield* SqlClient.SqlClient;
  for (const name of ["co", "lead", "member3"]) {
    yield* sql`INSERT INTO avalon_people (org_id, person_id, handle, display_name, created_at, access, sees_money, sees_clients)
      VALUES (${orgId}, ${name}, ${name}, ${name}, ${at}, ${name === "co" ? "co_owner" : "member"}, ${name === "member3" ? 1 : 0}, ${name === "lead" ? 1 : 0})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES (${"gm-" + name}, ${orgId}, ${base.target.chatId}, 'person', ${name}, 'member', ${at})`;
    yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
      VALUES (${"session-" + name}, ${orgId}, ${name}, 0)`;
  }
  yield* scopesNamed(orgId);
  if (space === recruiting || space === purchasing) yield* addRegister(owner, space);
  return { ...base, sql, owner, records: yield* AvalonRecords };
});

describe("interactive register figures", () => {
  it.effect(
    "a visible record sends neither the money column nor its amount cell without Money",
    () =>
      Effect.gen(function* () {
        const { orgId, owner, who, target } = yield* setup(recruiting, ["title"], "entries", [
          "title",
          "fee",
        ]);
        const fee = { minor: 7163925, currency: "EUR" };
        const row = yield* Work.create([owner], {
          orgId,
          list: "candidates",
          title: "Interview",
          clientRequestId: "fee",
          fields: { fee },
        });
        for (const name of ["rhea", "member3", "dev"]) {
          const raw = JSON.stringify(wire(yield* snapshot(who(name), target)));
          assert.include(raw, row.key);
          assert.strictEqual(raw.includes('"fee"'), name !== "dev");
          assert.strictEqual(raw.includes(JSON.stringify(cellOf(fee))), name !== "dev");
        }
      }).pipe(Effect.provide(layer)),
  );

  it.effect("projects the raw wire per reader, including separate Money and Clients grants", () =>
    Effect.gen(function* () {
      const { orgId, owner, target, who } = yield* setup(recruiting, ["title"], "entries", [
        "title",
        "contact",
        "expectedComp",
        "score",
      ]);
      yield* Clients.createProject([owner], {
        orgId,
        name: "Hiring",
        owner: { _tag: "person", personId: AvalonPersonId.make("lead") },
        clientRequestId: "lead",
      });
      const candidate = yield* Work.create([owner], {
        orgId,
        title: "Invented Ada",
        list: "candidates",
        clientRequestId: "ada",
        fields: { contact: "private-contact", expectedComp: "71239", score: "24" },
      });
      for (const name of ["rhea", "co", "lead", "dev", "member3"]) {
        const raw = JSON.stringify(wire(yield* snapshot(who(name), target)));
        const full = name === "rhea" || name === "co";
        const money = full || name === "member3";
        assert.strictEqual(raw.includes("71239"), money, name);
        assert.strictEqual(raw.includes("expectedComp"), money, name);
        assert.strictEqual(raw.includes("private-contact"), full || name === "lead", name);
        assert.notInclude(raw, '"total":');
        assert.notInclude(raw, '"more":');
        if (full) assert.include(raw, candidate.key);
      }
      yield* denied(snapshot(who("chief"), target));
    }).pipe(Effect.provide(layer)),
  );

  it.effect("withdrawn and deleted messages no longer serve figures or confirm held changes", () =>
    Effect.gen(function* () {
      const { who, target, sql } = yield* setup(recruiting, ["title"]);
      const person = who("rhea");
      const review = tap(target, yield* propose(person, ask(target, { title: "Candidate" })));
      for (const withdrawn of [true, false]) {
        yield* sql`UPDATE avalon_messages SET status=${withdrawn ? "posted" : "deleted"},
          withdrawn_json=${withdrawn ? "{}" : null} WHERE message_id=${target.messageId}`;
        assert.include(yield* Effect.flip(snapshot(person, target)), { reason: "not_found" });
        assert.include(yield* Effect.flip(confirm(person, review)), { reason: "not_found" });
      }
    }).pipe(Effect.provide(layer)),
  );

  it.effect("confirm still checks the selected row after newer entries fill the figure", () =>
    Effect.gen(function* () {
      const { orgId, who, target, records, sql } = yield* setup(recruiting, ["title"]);
      const person = who("rhea");
      const row = yield* Work.create(person, {
        orgId,
        list: "candidates",
        title: "Original",
        clientRequestId: "original",
      });
      const request = ask(target, { title: "Changed" }, row);
      const review = tap(target, yield* propose(person, request));
      yield* sql`WITH RECURSIVE newer(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM newer WHERE n<20)
        INSERT INTO avalon_records(org_id,record_id,register_id,key,title,state,owner_kind,owner_id,
          fields_json,created_by_kind,created_by_id,origin_key,created_at,updated_at)
        SELECT ${orgId},'next-'||n,'candidates','CAN-'||(500+n),'Newer','open','person','rhea',
          '{}','person','rhea','next-'||n,2000000000000+n,2000000000000+n FROM newer`;
      assert.notInclude(JSON.stringify(wire(yield* snapshot(person, target))), "Original");
      yield* denied(propose(person, request));
      assert.strictEqual((yield* confirm(person, review))._tag, "done");
      assert.strictEqual((yield* records.get(orgId, row.key))?.title, "Changed");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("task figures can finish a task but cannot drop it", () =>
    Effect.gen(function* () {
      const { orgId, owner, target, records } = yield* setup("tasks", ["state"]);
      const row = yield* Work.create([owner], { orgId, title: "Pack", clientRequestId: "pack" });
      const error = yield* Effect.flip(propose([owner], ask(target, { state: "dropped" }, row)));
      assert.strictEqual(error.message, "Drop a task from its own page.");
      assert.strictEqual((yield* records.get(orgId, row.key))?.state, "open");
      const review = yield* propose([owner], ask(target, { state: "done" }, row, "finish"));
      assert.strictEqual((yield* confirm([owner], tap(target, review)))._tag, "done");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("figures respect governed actions on the current row even for owners", () =>
    Effect.gen(function* () {
      const { orgId, owner, target } = yield* setup(recruiting, ["score"]);
      const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
      if (isChatError(caller)) return yield* caller;
      const result = yield* AvalonSpaces.shape(caller, {
        orgId,
        space: recruiting,
        rev: 1,
        team: true,
        register: {
          list: "list:candidates",
          rev: 1,
          actions: [
            {
              id: "approve",
              label: "Approve",
              gate: "team",
              whenState: "open",
              when: { field: "score", equals: 4 },
              patch: { score: 10 },
              requiresConfirm: true,
            },
          ],
        },
      });
      assert.isTrue(result.ok);
      const row = yield* Work.create([owner], {
        orgId,
        list: "candidates",
        title: "Ari",
        clientRequestId: "ari",
        fields: { score: "4" },
      });
      const error = yield* Effect.flip(propose([owner], ask(target, { score: 10 }, row)));
      assert.strictEqual(error.message, "Use the list action for this change.");
      const changed = yield* Work.update([owner], {
        orgId,
        key: row.key,
        rev: row.rev,
        fields: { score: "5" },
      });
      yield* propose([owner], ask(target, { score: 10 }, changed, "after"));
    }).pipe(Effect.provide(layer)),
  );

  it.effect.each([recruiting, "clients", "tasks", purchasing])(
    "%s: one held operation per create and edit, native review and replay",
    (space) =>
      Effect.gen(function* () {
        const values: Record<string, AvalonUiCell> = { title: "New record" };
        if (space === recruiting) values.score = 27;
        if (space === purchasing) values.amount = "EUR 23";
        const { who, target, records, orgId, sql } = yield* setup(space, Object.keys(values));
        const person = who("rhea");
        const create = ask(target, values);
        const initial = yield* snapshot(person, target);
        assert.strictEqual(initial._tag, "ready");
        const before = yield* sql`SELECT op_id FROM avalon_operations`;
        const proposal = yield* propose(person, create);
        assert.include(proposal.record, "Create in");
        assert.deepStrictEqual(proposal.changes[0], {
          field: "title",
          before: null,
          after: "New record",
        });
        assert.lengthOf(yield* sql`SELECT 1 FROM avalon_records WHERE title='New record'`, 0);
        const input = tap(target, proposal);
        yield* denied(confirm(who("co"), input));
        yield* denied(
          confirm(who("co"), {
            ...input,
            payload: { ...input.payload, personId: "co" },
          }),
        );
        yield* denied(cancel(who("co"), input));
        yield* denied(propose(person, create).pipe(Effect.provideService(CodingAgentCall, "key")));
        yield* denied(confirm(person, input).pipe(Effect.provideService(CodingAgentCall, "key")));
        yield* denied(cancel(person, input).pipe(Effect.provideService(CodingAgentCall, "key")));
        const made = yield* confirm(person, input);
        if (made._tag !== "done") return assert.fail("Create refused");
        assert.strictEqual((yield* confirm(person, input))._tag, "settled");
        const row = yield* records.get(orgId, made.key);
        assert.strictEqual(row?.title, "New record");
        assert.strictEqual(row?.rev, made.rev);
        if (space === recruiting) assert.include(row?.fieldsJson ?? "", '"score":"27"');
        if (space === purchasing) assert.strictEqual(row?.amountMinor, 2300);
        const edit = yield* propose(
          person,
          ask(target, { ...values, title: "Changed" }, made, "next"),
        );
        const editTap = tap(target, edit);
        const done = yield* confirm(person, editTap);
        assert.strictEqual(done._tag, "done");
        assert.strictEqual((yield* confirm(person, editTap))._tag, "settled");
        const changed = yield* records.get(orgId, made.key);
        assert.strictEqual(changed?.title, "Changed");
        assert.strictEqual(changed?.rev, made.rev + 1);
        assert.lengthOf(yield* sql`SELECT op_id FROM avalon_operations`, before.length + 2);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "a books handover permits a member's create once; cancel and racing confirmations never duplicate it",
    () =>
      Effect.gen(function* () {
        const { orgId, owner, who, target, sql } = yield* setup(purchasing, ["title"]);
        const bookkeeper = who("member3");
        yield* sql`INSERT INTO avalon_handovers (org_id,person_id,thing,scope,given_by,given_at)
        VALUES (${orgId},'member3','books','',${owner.personId},0)`;
        const create = ask(target, { title: "Order one" });
        const held = yield* propose(bookkeeper, create);
        yield* cancel(bookkeeper, { ...target, opId: held.opId });
        assert.strictEqual((yield* confirm(bookkeeper, tap(target, held)))._tag, "settled");
        assert.lengthOf(yield* sql`SELECT 1 FROM avalon_records WHERE title='Order one'`, 0);
        const request = tap(
          target,
          yield* propose(bookkeeper, { ...create, clientRequestId: "another" }),
        );
        const results = yield* Effect.all(
          [confirm(bookkeeper, request), confirm(bookkeeper, request)],
          { concurrency: 2 },
        );
        assert.lengthOf(
          results.filter((one) => one._tag === "done"),
          1,
        );
        assert.lengthOf(yield* sql`SELECT 1 FROM avalon_records WHERE title='Order one'`, 1);
        for (const name of ["rhea", "co", "lead", "dev", "member3"]) {
          const raw = JSON.stringify(wire(yield* snapshot(who(name), target)));
          const allowed = ["rhea", "co", "member3"].includes(name);
          assert.strictEqual(raw.includes("Order one"), allowed, name);
          if (!allowed)
            assert.deepStrictEqual(JSON.parse(raw), {
              _tag: "unavailable",
              figureId: target.figureId,
            });
        }
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "refuses a read-only field, hidden field and unknown field even on a writable row",
    () =>
      Effect.gen(function* () {
        const { orgId, who, sql, target } = yield* setup(recruiting, ["updated"]);
        const row = yield* Work.create(who("rhea"), {
          orgId,
          title: "First",
          list: "candidates",
          clientRequestId: "one",
        });
        for (const field of ["updated", "unknown", "expectedComp", "contact"]) {
          const actor = field === "contact" ? "member3" : field === "expectedComp" ? "dev" : "rhea";
          yield* sql`UPDATE avalon_turn_figures SET embed_json = ${JSON.stringify({ _tag: "ui", program: registerProgram(recruiting, [field]) })}`;
          yield* denied(
            propose(
              who(actor),
              ask(target, { [field]: field === "expectedComp" ? 25 : "No" }, row),
            ),
          );
        }
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "rejects a changed register definition, Space shape or record revision inside Confirm",
    () =>
      Effect.gen(function* () {
        const { orgId, who, target, records, sql } = yield* setup(recruiting, ["title"]);
        const person = who("rhea");
        const row = yield* Work.create(person, {
          orgId,
          title: "First",
          list: "candidates",
          clientRequestId: "one",
        });
        const draft = (id: string) => propose(person, ask(target, { title: "No" }, row, id));
        const shape = yield* draft("shape");
        const caller = AvalonSpaces.personCaller(person, orgId, "avalon.spaces.shape");
        if (isChatError(caller)) return yield* caller;
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller, {
            orgId,
            space: recruiting,
            team: true,
            rev: 1,
            ops: [{ op: "name", name: "Changed" }],
          })).ok,
        );
        yield* denied(confirm(person, tap(target, shape)));
        const stale = yield* draft("rev");
        yield* Work.update(person, { orgId, key: row.key, rev: row.rev, title: "Newer" });
        yield* denied(confirm(person, tap(target, stale)));
        assert.strictEqual((yield* records.get(orgId, row.key))?.title, "Newer");
        const create = yield* propose(person, ask(target, { title: "No" }));
        yield* defineList(orgId, yield* proposalFor(orgId, { list: "candidates", team: false }), 1);
        yield* denied(confirm(person, tap(target, create)));
        assert.lengthOf(yield* sql`SELECT 1 FROM avalon_records WHERE title='No'`, 0);
      }).pipe(Effect.provide(layer)),
  );

  it.effect.each(["books", "clients", "money", "chat"])(
    "revoking %s after review stops the write",
    (revoke) =>
      Effect.gen(function* () {
        const space = revoke === "books" ? purchasing : recruiting;
        const values: Record<string, AvalonUiCell> = { title: "Never added" };
        if (revoke === "clients") values.contact = "private";
        if (revoke === "money") values.expectedComp = 31234;
        const { orgId, owner, who, sql, target } = yield* setup(space, Object.keys(values));
        const name = revoke === "clients" ? "lead" : "member3";
        if (revoke === "books") {
          yield* denied(propose(who(name), ask(target, values)));
          yield* sql`INSERT INTO avalon_handovers (org_id,person_id,thing,scope,given_by,given_at)
            VALUES (${orgId},${name},'books','',${owner.personId},0)`;
        }
        const review = yield* propose(who(name), ask(target, values));
        if (revoke === "chat") yield* sql`DELETE FROM avalon_chat_members WHERE person_id=${name}`;
        else if (revoke === "books")
          yield* sql`DELETE FROM avalon_handovers WHERE person_id=${name}`;
        else {
          yield* sql`UPDATE avalon_people SET sees_clients=0,sees_money=0 WHERE person_id=${name}`;
          yield* scopesNamed(orgId);
        }
        yield* denied(confirm(who(name), tap(target, review)));
        assert.lengthOf(yield* sql`SELECT 1 FROM avalon_records WHERE title='Never added'`, 0);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "refuses a retired field and keeps its old value, even when the row revision is unchanged",
    () =>
      Effect.gen(function* () {
        const { orgId, who, target, records } = yield* setup(recruiting, ["score"]);
        const person = who("rhea");
        const row = yield* Work.create(person, {
          orgId,
          title: "Invented Lee",
          list: "candidates",
          fields: { score: "42" },
          clientRequestId: "applicant",
        });
        const review = yield* propose(person, ask(target, { score: 53 }, row));
        yield* Money.updateList(person, {
          orgId,
          list: "candidates",
          rev: 1,
          retireFields: ["score"],
        });
        yield* denied(confirm(person, tap(target, review)));
        assert.strictEqual((yield* records.get(orgId, row.key))?.rev, row.rev);
        assert.include((yield* records.get(orgId, row.key))?.fieldsJson ?? "", '"score":"42"');
      }).pipe(Effect.provide(layer)),
  );

  it.effect("uses the deal mover only for a current stage on the visible pipeline", () =>
    Effect.gen(function* () {
      const { orgId, who, target, records } = yield* setup("prospects", ["stage"], "pipeline");
      const person = who("rhea");
      const party = yield* Clients.createParty(person, {
        orgId,
        name: "Invented Buyer",
        clientRequestId: "buyer",
      });
      const { deal } = yield* Deals.create(person, {
        orgId,
        title: "Contract",
        party: party.key,
        clientRequestId: "contract",
      });
      yield* denied(propose(person, ask(target, { stage: "won" }, deal)));
      const review = yield* propose(person, ask(target, { stage: "proposal" }, deal));
      assert.strictEqual((yield* confirm(person, tap(target, review)))._tag, "done");
      assert.include((yield* records.get(orgId, deal.key))?.fieldsJson ?? "", '"stage":"proposal"');
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "ignores hidden expense rows and refuses edits even for the owner on a read-only ledger",
    () =>
      Effect.gen(function* () {
        const space = "team-money00000000000";
        const { orgId, owner, who, target, records } = yield* setup(
          space,
          ["amount"],
          "expense-ledger",
        );
        yield* defineList(orgId, yield* proposalFor(orgId, { template: "expenses" }), 0);
        const { row } = yield* records.create(orgId, Work.ownerWriter(owner), {
          list: "expenses",
          title: "Rail",
          originKey: "rail",
          state: "done",
          team: true,
          owner: { _tag: "person", personId: owner.personId },
          amount: { minor: 500, currency: "EUR" },
        });
        const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
        if (isChatError(caller)) return yield* caller;
        assert.isTrue(
          (yield* AvalonSpaces.shape(caller, {
            orgId,
            space: "money",
            team: true,
            rev: 0,
            create: { id: space, name: "Ledger", template: "money" },
          })).ok,
        );
        for (const name of ["rhea", "co", "lead", "dev", "member3"]) {
          const raw = JSON.stringify(wire(yield* snapshot(who(name), target)));
          assert.strictEqual(raw.includes(row.key), ["rhea", "co", "member3"].includes(name), name);
          assert.notInclude(raw, '"total":');
        }
        yield* denied(propose([owner], ask(target, { amount: "EUR 9" }, row)));
      }).pipe(Effect.provide(layer)),
  );

  it.effect("a restricted form or register discloses no field, row or count", () =>
    Effect.gen(function* () {
      const { orgId, owner, who, target } = yield* setup(recruiting, ["expectedComp"]);
      const row = yield* Work.create([owner], {
        orgId,
        list: "candidates",
        title: "Hidden candidate",
        fields: { expectedComp: "43210" },
        clientRequestId: "hidden",
      });
      const raw = JSON.stringify(wire(yield* snapshot(who("dev"), target)));
      for (const hidden of [
        row.key,
        "43210",
        "expectedComp",
        "Hidden candidate",
        '"rows"',
        '"count"',
      ])
        assert.notInclude(raw, hidden);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("invoice amounts are book values; issued invoices stay locked", () =>
    Effect.gen(function* () {
      const { orgId, owner, who, sql, target, records } = yield* setup("money", ["amount"]);
      yield* sql`INSERT INTO avalon_registers (org_id,register_id,name,key_prefix,built_in,created_at,definition_json)
        VALUES (${orgId},'invoices','Invoices','INV',0,0,${JSON.stringify(presetDefinition("invoices", "EUR"))})`;
      const add = (state: "open" | "waiting") =>
        records.create(orgId, Work.ownerWriter(owner), {
          list: "invoices",
          title: "Invoice",
          originKey: state,
          state,
          team: true,
          owner: { _tag: "person", personId: owner.personId },
          amount: { minor: 1000, currency: "EUR" },
        });
      const { row } = yield* add("open");
      const issued = yield* add("waiting");
      const input = ask(target, { amount: "EUR 24" }, row);
      yield* denied(propose(who("rhea"), ask(target, { amount: "EUR 24" }, issued.row)));
      const proposal = yield* propose(who("rhea"), input);
      yield* confirm(who("rhea"), tap(target, proposal));
      assert.strictEqual((yield* records.get(orgId, row.key))?.amountMinor, 2400);
    }).pipe(Effect.provide(layer)),
  );
});
