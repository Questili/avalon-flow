// Loaded first: the chat and trigger modules import each other.
import "../chat/AvalonChatService.ts";
import { CodingAgentCall } from "../work/keyCall.ts";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  AVALON_SPACE_COMMANDS,
  avalonSpaceBlocks,
  AvalonAgentId,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  AvalonSpaceId,
  type AvalonSpaceSource,
  AvalonSpaceView,
  avalonSpaceStarterEntries,
  avalonSpaceSourceRows,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import { McpSchema, McpServer, Tool, Toolkit } from "effect/ai";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../../config.ts";
import * as McpHttpServer from "../../mcp/McpHttpServer.ts";
import { McpInvocationContext, type McpInvocationScope } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer, type Services } from "../AvalonServer.ts";
import {
  chatAsker,
  recordAudience,
  turnAskerIsOwnerLevel,
  turnAudience,
  turnHeldAskers,
} from "../lead/Audience.ts";
import * as AvalonEventQueue from "../lead/AvalonEventQueue.ts";
import * as BlobStore from "../storage/BlobStore.ts";
import * as AvalonFiles from "../files/AvalonFiles.ts";
import { directKey } from "../lead/LeadAccess.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { SPACE_ASKER_REFUSAL, sharedToolAllowed, toolRefusal } from "../lead/SharedTools.ts";
import * as AvalonToolGate from "../mcp/AvalonToolGate.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as Deals from "../work/deals.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import * as Clients from "../work/ownerClients.ts";
import { defineList, proposalFor, listDef } from "../work/registers.ts";
import * as RecordReads from "../work/recordReads.ts";
import { turnSensitive } from "../work/sensitiveReads.ts";
import * as SpaceTools from "./mcp.ts";
import { AVALON_OWNER_LEVEL, keyedViewer } from "../work/teamView.ts";
import * as AvalonShell from "../shell/AvalonShell.ts";
import * as AvalonSpaces from "./AvalonSpaces.ts";

// Invented company, people, prospects and deals only.
const orgId = AvalonOrgId.make("org");
const rhea = AvalonPersonId.make("rhea");
const zoya = AvalonPersonId.make("zoya");
const dev = AvalonPersonId.make("dev");
const lead = AvalonAgentId.make("chief");
const at = "2026-12-01T00:00:00.000Z";
const owner = { _tag: "person" as const, orgId, personId: rhea };
const turn = { orgId, agentId: lead, wakeupId: "wake" };
const space = AvalonSpaceId.make("prospects");
const isChatError = Schema.is(AvalonChatError);

const scope: McpInvocationScope = {
  environmentId: EnvironmentId.make("fixture"),
  requestNamespace: "fixture",
  issuedAt: 0,
  capabilities: new Set(),
  client: undefined,
  thread: {
    threadId: ThreadId.make("lead-thread"),
    providerSessionId: "fixture",
    providerInstanceId: ProviderInstanceId.make("claude"),
  },
};
const identity = Layer.mock(AvalonIdentity)({
  owner,
  isAgentThread: () => true,
  isLeadThread: () => true,
  resolveAgent: () =>
    Effect.succeed({
      _tag: "agent" as const,
      orgId,
      agentId: lead,
      ownerPersonId: rhea,
      threadId: ThreadId.make("lead-thread"),
    }),
});
const gate = Layer.mock(AvalonLevelGate)({
  ask: () => Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
});
const layer = Layer.mergeAll(AvalonRecords.layer, identity, gate, AvalonShell.layer).pipe(
  Layer.provideMerge(AvalonEventQueue.layer),
  Layer.provideMerge(AvalonPersistence.layer),
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-space-tools-" })),
  Layer.provideMerge(NodeServices.layer),
);

const layerWithFiles = AvalonFiles.layer.pipe(
  Layer.provideMerge(BlobStore.hostLayer),
  Layer.provideMerge(layer),
);

/**
 * Rhea owns; Zoya sells with Clients on; Dev has no places. Chief of staff's turn answers one
 * person's message in their own direct chat with it, Rhea's until a case moves it. Rhea looks
 * after a private deal; Zoya one of her own.
 */
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
    VALUES (${rhea}, ${orgId}, 'rhea', 'Rhea', ${at}, 'owner'),
      (${zoya}, ${orgId}, 'zoya', 'Zoya', ${at}, 'member'),
      (${dev}, ${orgId}, 'dev', 'Dev', ${at}, 'member')`;
  yield* scopesNamed(orgId);
  yield* sql`UPDATE avalon_people SET sees_clients = 1 WHERE person_id = ${zoya}`;
  yield* scopesNamed(orgId);
  yield* sql`UPDATE avalon_people SET sees_clients = 0, sees_docs = 0 WHERE person_id = ${dev}`;
  yield* scopesNamed(orgId);
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at, retired_at)
    VALUES (${lead}, ${orgId}, 'Chief of staff', 'lead', ${rhea}, ${at}, NULL)`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
    VALUES ('own-chat', ${orgId}, 'direct', ${directKey(rhea, lead)}, 1, ${at})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
    VALUES ('own-chat-person', ${orgId}, 'own-chat', 'person', ${rhea}, 'owner', ${at})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at)
    VALUES ('own-chat-lead', ${orgId}, 'own-chat', 'agent', ${lead}, 'member', ${at})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, domain, level_since, thread_id,
      models_json, worker_projects_json, owner_chat_id)
    VALUES (${lead}, ${orgId}, 'Chief of staff', 'general', 0, 'lead-thread', '{}', '[]', 'own-chat')`;
  yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
      author_member_id, author_role, kind, body, mentions_json, status, created_at)
    VALUES ('ask', ${orgId}, 'own-chat', 1, 'human', ${rhea}, 'own-chat-person', 'owner',
      'text', 'Show my pipeline as a table.', '[]', 'posted', ${at})`;
  yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at, status,
      event_ids, audience)
    VALUES ('wake', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'running', '["ask-event"]', 'owner_only')`;
  const event = {
    _tag: "chat.message",
    orgId,
    agentId: lead,
    eventId: "ask-event",
    receivedAt: at,
    dedupeKey: null,
    provenance: { _tag: "human", personId: rhea, memberId: "own-chat-person" },
    chatId: "own-chat",
    messageId: "ask",
  };
  yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
      queued_at, state, wakeup_id)
    VALUES ('ask-event', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify(event)}, 0, 0,
      'claimed', 'wake')`;
  const party = (yield* Clients.createParty([owner], {
    orgId,
    name: "Invented Kestrel Yoga",
    clientRequestId: "kestrel",
    prospect: true,
  })).key;
  const deal = (title: string, minor: number, by: AvalonPersonId, sensitive = false) =>
    Deals.create([owner], {
      orgId,
      party,
      title,
      clientRequestId: title,
      value: { minor, currency: "EUR" },
      owner: { _tag: "person", personId: by },
      ...(sensitive ? { sensitive: true } : {}),
    });
  yield* deal("Invented stealth merger", 900_000, rhea, true);
  yield* deal("Invented studio site", 100_000, zoya);
});

/** The same turn, now answering `person` in their own direct chat with Chief of staff. */
const ownChatOf = (person: AvalonPersonId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_chats SET direct_key = ${directKey(person, lead)} WHERE chat_id = 'own-chat'`;
    yield* sql`UPDATE avalon_chat_members SET person_id = ${person}, role = 'member'
      WHERE member_id = 'own-chat-person'`;
    yield* sql`UPDATE avalon_messages SET author_person_id = ${person}, author_role = 'member'
      WHERE message_id = 'ask'`;
    yield* sql`UPDATE avalon_events SET json = json_set(json, '$.provenance.personId', ${person})
      WHERE event_id = 'ask-event'`;
    yield* recordAudience(turn, yield* turnAudience(turn));
  });

const refused = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => (isChatError(error) ? error.reason : String(error))),
  );

const cashDesk = {
  space: "new",
  create: "Cash desk",
  ops: [
    {
      op: "add",
      into: "home",
      after: "start",
      part: { id: "setup", type: "slot", slot: "bankAlerts" },
    },
  ],
} as const;

const chiefRequest = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE avalon_leads SET domain = 'chief-of-staff' WHERE agent_id = ${lead}`;
  yield* sql`UPDATE avalon_messages SET body = 'Create a Cash desk space with bank alerts.'
    WHERE message_id = 'ask'`;
});

const decodeShape = Schema.decodeSync(SpaceTools.SpaceShapeInput);
const readShapeFix = Schema.decodeUnknownEffect(SpaceTools.SpaceShapeInput);
const decodeResult = Schema.decodeSync(SpaceTools.SpaceShapeResult);
const grantEditor = Effect.fnUntraced(function* (space: string, rev: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_session_bindings (session_id,org_id,person_id,bound_at) VALUES ('zoya-session',${orgId},${zoya},0)`;
  const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
  if (isChatError(caller)) return yield* caller;
  const grant = yield* AvalonSpaces.shape(caller, {
    orgId,
    space,
    rev,
    team: true,
    editor: { rev: 0, personId: zoya, grant: true },
  });
  assert.isTrue(grant.ok);
});

it.effect("Chief edits the owner's register at its own revision without moving the layout", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* chiefRequest;
    yield* defineList(
      orgId,
      yield* proposalFor(orgId, { name: "Candidates", team: true, autoPrefix: true }),
      0,
    );
    const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
    if (isChatError(caller)) return yield* caller;
    const space = "team-candidates000001";
    const list = "list:candidates";
    const made = yield* AvalonSpaces.shape(caller, {
      orgId,
      space: "tasks",
      team: true,
      rev: 0,
      create: { id: space, name: "Candidates", list },
    });
    assert.isTrue(made.ok);
    const read = SpaceTools.read(scope, { space, team: true });
    const before = yield* read;
    assert.deepStrictEqual(before.registers, [{ list, rev: 1 }]);
    const input = decodeShape({
      space,
      team: true,
      rev: before.rev,
      register: { list, rev: 1, discussion: true, steps: true },
    });
    const changed = yield* SpaceTools.shape(scope, input);
    assert.isTrue(changed.ok);
    const after = yield* read;
    assert.strictEqual(after.rev, before.rev);
    assert.deepStrictEqual(after.registers, [{ list, rev: 2, discussion: true, steps: true }]);
    yield* Effect.flip(SpaceTools.shape(scope, input));
    yield* grantEditor(space, after.rev);
    yield* ownChatOf(zoya);
    assert.isUndefined((yield* read).registers);
    yield* Effect.flip(
      SpaceTools.shape(scope, { ...input, register: { list, rev: 2, discussion: false } }),
    );
    assert.isTrue((yield* listDef(orgId, "candidates"))?.discussion);
  }).pipe(Effect.provide(layer)),
);

const createDesk = (team = false) =>
  SpaceTools.shape(scope, decodeShape(team ? { ...cashDesk, team } : cashDesk)).pipe(
    Effect.map(decodeResult),
  );

it.effect.each(["date", "text"] as const)(
  "Clients: Renewal date added as %s keeps its meaning",
  (kind) =>
    Effect.gen(function* () {
      yield* seed;
      yield* chiefRequest;
      const space = "clients";
      for (const name of ["Invented Elm", "Invented Spruce", "Invented Pine"])
        yield* Clients.createParty([owner], { orgId, name, clientRequestId: name });
      const added = yield* SpaceTools.shape(
        scope,
        decodeShape({
          space,
          team: true,
          rev: 0,
          field: { _tag: "add", list: "clients", label: "Renewal date", kind },
        }),
      ).pipe(Effect.map(decodeResult));
      if (!added.ok || !added.addedField) return assert.fail(JSON.stringify(added));
      const { name } = added.addedField;
      assert.deepStrictEqual(added.addedField, {
        name,
        list: "clients",
        label: "Renewal date",
        kind: "text",
        ...(kind === "date" ? { format: "date" } : {}),
      });
      const view = () =>
        AvalonSpaces.view([owner], { orgId, space }).pipe(
          Effect.map(Schema.decodeSync(AvalonSpaceView)),
        );
      const initial = yield* view();
      assert.deepStrictEqual(initial.team?.fields, [added.addedField]);
      const clients = initial.lists.find((one) => one.list === "clients")!;
      assert.strictEqual(clients.fields.find((field) => field.name === name)?.kind, kind);
      const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.change");
      if (isChatError(caller)) return yield* caller;
      const rows = clients.rows.filter((row) => row.values.kind === "client");
      const edit = (index: number, value: string | number | null, rev = rows[index]!.rev) => {
        const { key } = rows[index]!;
        return AvalonSpaces.change(caller, {
          orgId,
          space,
          change: { _tag: "edit", list: "clients", key, rev, values: { [name]: value } },
        });
      };
      if (kind === "date") {
        for (const bad of ["next week", "2027-02-29", "2028-02-29T12:00", 20280229]) {
          const error = yield* Effect.flip(edit(0, bad));
          if (!isChatError(error)) return assert.fail(String(error));
          assert.strictEqual(error.reason, "invalid_state");
          assert.strictEqual(error.message, "Enter a date as YYYY-MM-DD, like 2028-02-29.");
        }
      }
      const early = kind === "date" ? "2028-02-29" : "April 2029";
      const late = kind === "date" ? "2029-01-02" : "May 2028";
      const saved = yield* edit(0, late);
      yield* edit(1, early);
      const source = avalonSpaceStarterEntries("clients").source;
      const sorted = (dir: "asc" | "desc") => ({ ...source, sort: { field: name, dir } });
      const put = yield* SpaceTools.shape(scope, {
        space,
        rev: 0,
        ops: [
          {
            op: "set",
            part: "entries",
            props: { source: sorted("asc"), columns: ["title", name] },
          },
        ],
      });
      if (!put.ok) return assert.fail(JSON.stringify(put.errors));
      const after = yield* view();
      const list = after.lists.find((one) => one.list === "clients")!;
      const entries = after.body.pages[0]!.blocks[0]!;
      if (entries.type !== "list") return assert.fail("Expected Clients list");
      const values = (filter: AvalonSpaceSource) =>
        avalonSpaceSourceRows(filter, list.fields, list.rows, {
          me: after.me,
          now: Date.parse("2028-02-28"),
        }).map((row) => row.values[name]);
      assert.deepStrictEqual(values(entries.source), [early, late, null]);
      assert.deepStrictEqual(values(sorted("desc")), [late, early, null]);
      const where = [
        { field: name, op: "after", value: "today" },
        { field: name, op: "before", value: "today+7" },
      ] as const;
      const calendar = yield* SpaceTools.shape(scope, {
        space,
        rev: put.rev,
        ops: [
          {
            op: "set",
            part: "entries",
            props: { layout: "calendar", dateField: name, source: { list: "clients", where } },
          },
        ],
      });
      assert.strictEqual(calendar.ok, kind === "date", JSON.stringify(calendar));
      assert.deepStrictEqual(values({ list: "clients", where }), kind === "date" ? [early] : []);
      yield* edit(0, null, saved.rev);
      const cleared = (yield* view()).lists.find((one) => one.list === "clients")!;
      assert.isNull(cleared.rows.find((row) => row.key === saved.key)?.values[name]);
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["Chief", "screen"] as const)(
  "placing a new team column reuses its id and rev; undo retires only a same-turn field (added by %s)",
  (by) =>
    Effect.gen(function* () {
      yield* seed;
      yield* chiefRequest;
      const target = { space: "tasks", team: true } as const;
      const before = yield* SpaceTools.read(scope, target);
      const entries = before.definition.pages[0]!.blocks.find((part) => part.id === "entries");
      if (entries?.type !== "list") return assert.fail("Tasks needs its entries list");
      const input = {
        ...target,
        rev: before.rev,
        field: {
          _tag: "add",
          list: "work",
          label: "Priority",
          kind: "choice",
          choices: ["High", "Low"],
        },
      } as const;
      const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
      if (isChatError(caller)) return yield* caller;
      const add =
        by === "Chief"
          ? yield* SpaceTools.shape(scope, input).pipe(Effect.map(decodeResult))
          : yield* AvalonSpaces.shape(caller, { ...input, orgId });
      if (!add.ok || !add.addedField) return assert.fail(JSON.stringify(add));
      assert.include(add.receipt, "Priority");
      assert.strictEqual(add.rev, before.rev + 1);
      const columns = [...entries.columns, add.addedField.name];
      const placed = yield* SpaceTools.shape(scope, {
        ...target,
        rev: add.rev,
        ops: [{ op: "set", part: "entries", props: { columns, hidden: false } }],
      });
      if (!placed.ok) return assert.fail(JSON.stringify(placed.errors));
      const after = yield* SpaceTools.read(scope, target);
      assert.deepInclude(after.definition.pages[0]!.blocks, { ...entries, columns, hidden: false });
      const undo = yield* SpaceTools.shape(scope, { ...target, rev: placed.rev, undo: true });
      assert.isTrue(undo.ok);
      const back = yield* SpaceTools.read(scope, target);
      assert.deepStrictEqual(back.definition, before.definition);
      assert.strictEqual(back.fields?.[0]?.name, add.addedField.name);
      assert.strictEqual(back.fields?.[0]?.retired, by === "Chief" ? true : undefined);
    }).pipe(Effect.provide(layer)),
);

it.effect("the board fix actually shows the hidden Tasks list grouped by status", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* chiefRequest;
    const target = { space: "tasks", rev: 0 };
    const result = yield* SpaceTools.shape(scope, {
      ...target,
      ops: [{ op: "set", part: "entries", props: { layout: "board" } }],
    });
    if (result.ok) return assert.fail("Missing groupBy");
    const problem = result.errors[0]!;
    assert.sameMembers([...(problem.allowed ?? [])], ["state", "owner"]);
    const fixed = yield* SpaceTools.shape(
      scope,
      yield* readShapeFix({ ...target, ops: [problem.fix] }),
    );
    if (!fixed.ok) return assert.fail(JSON.stringify(fixed.errors));
    assert.include(fixed.outline, "board by Status");
  }).pipe(Effect.provide(layer)),
);

it.effect("a field put before the name says the name still leads, and whose view changed", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* chiefRequest;
    const set = (columns: ReadonlyArray<string>, rev: number, team?: true) =>
      SpaceTools.shape(scope, {
        space: "tasks",
        rev,
        ...(team ? { team } : {}),
        ops: [{ op: "set", part: "entries", props: { columns, hidden: false } }],
      });
    const mine = yield* set(["due", "title", "state"], 0);
    if (!mine.ok) return assert.fail(JSON.stringify(mine.errors));
    assert.strictEqual(mine.receipt, "Tasks changed. Changed your view only, not everyone's.");
    assert.deepStrictEqual(mine.warnings, [
      "[entries] rows always start with their name (Task); Due shows second",
    ]);
    const team = yield* set(["title", "due"], 0, true);
    if (!team.ok) return assert.fail(JSON.stringify(team.errors));
    assert.strictEqual(
      team.receipt,
      "Changed everyone's view (to make this personal instead: undo with team:true, then apply without team). Tasks changed.",
    );
    assert.deepStrictEqual(team.warnings, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("a member in a Chief DM hears who can change team layouts", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* chiefRequest;
    yield* ownChatOf(zoya);
    const target = { space: "tasks", team: true } as const;
    const edit = SpaceTools.shape(scope, {
      ...target,
      rev: 0,
      ops: [{ op: "name", name: "Work" }],
    });
    for (const error of [
      yield* SpaceTools.read(scope, target).pipe(Effect.flip),
      yield* edit.pipe(Effect.flip),
    ])
      assert.match(error.message, /Only an owner or a Space editor/);
    yield* grantEditor("tasks", 0);
    assert.isTrue((yield* edit).ok);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "private lists stay out of the catalogue and layout, with directions to the sharing switch",
  () =>
    Effect.gen(function* () {
      yield* seed;
      yield* chiefRequest;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
      VALUES (${orgId}, 'renewals', 'Renewals', 'RNW', 0, 0, ${JSON.stringify({
        noun: "renewal",
        states: ["open", "done", "dropped"],
        stateLabels: {},
        defaultState: "open",
        categories: [],
        fields: [],
        sensitive: false,
        amount: false,
        currency: "EUR",
        team: false,
      })})`;
      const catalogue = yield* SpaceTools.catalogue(scope, {});
      assert.notInclude(JSON.stringify(catalogue), "renewals");
      const result = yield* SpaceTools.shape(scope, {
        space: "tasks",
        rev: 0,
        ops: [{ op: "set", part: "entries", props: { source: { list: "list:renewals" } } }],
      });
      if (result.ok) return assert.fail("Private list used in a Space");
      for (const answer of [JSON.stringify(catalogue), result.errors[0]!.message]) {
        assert.include(answer, "List settings");
        assert.include(answer, "The team works on this list");
      }
      assert.strictEqual((yield* SpaceTools.read(scope, { space: "tasks" })).rev, 0);
    }).pipe(Effect.provide(layer)),
);

it.effect("the Chief cannot hide or remove the last part instead of archiving a Space", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* chiefRequest;
    const made = yield* createDesk();
    if (!made.ok || !made.space) return assert.fail("Expected Cash desk");
    for (const op of [
      { op: "remove", part: "setup" },
      { op: "set", part: "setup", props: { hidden: true } },
      { op: "archive" },
      { op: "delete" },
      { op: "remove_space" },
    ]) {
      const result = yield* SpaceTools.shape(scope, {
        space: made.space,
        rev: made.rev,
        ops: [op],
      });
      if (result.ok) return assert.fail("Emptied Cash desk");
      assert.include(result.errors[0]!.message, "Archive space");
    }
    assert.strictEqual((yield* SpaceTools.read(scope, { space: made.space })).rev, made.rev);
  }).pipe(Effect.provide(layer)),
);

it.effect("space_shape changes only the asker's bar and checks live Space access", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* chiefRequest;
    const sql = yield* SqlClient.SqlClient;
    const made = yield* createDesk();
    if (!made.ok || !made.space) return assert.fail("Expected a private Space");
    const team = "team-sampleboard00001";
    yield* sql`INSERT INTO avalon_space_shapes(org_id,space_id,person_id,rev,body_json,set_by,via,set_at)
      VALUES (${orgId},${team},'',1,'{"version":1,"name":"Team board","pages":[{"id":"home","blocks":[{"type":"slot","id":"add-task","slot":"newTask"}]}]}','person:rhea','rpc',1)`;
    yield* sql`INSERT INTO avalon_orgs VALUES ('elsewhere','Another company',${at})`;
    yield* sql`INSERT INTO avalon_space_shapes(org_id,space_id,person_id,rev,body_json,set_by,via,set_at)
      SELECT 'elsewhere','team-foreignboard0001','',1,body_json,set_by,via,set_at FROM avalon_space_shapes WHERE space_id=${team}`;
    const bar = (personId: AvalonPersonId) =>
      AvalonSpaces.list([{ ...owner, personId }], orgId).pipe(Effect.map((value) => value.bar));
    yield* AvalonSpaces.setBar([owner], {
      orgId,
      scope: "team",
      rev: 0,
      tabs: ["tasks", "clients"],
    });
    const before = yield* bar(dev);
    const denied = yield* SpaceTools.shape(
      scope,
      decodeShape({ space: team, team: true, rev: 1, ops: [{ op: "dock", show: true }] }),
    ).pipe(Effect.flip);
    assert.include(denied.message, "personal");
    yield* ownChatOf(zoya);
    const act = (space: string, bar: NonNullable<typeof SpaceTools.SpaceShapeInput.Type.bar>) =>
      SpaceTools.shape(scope, decodeShape({ space, bar }));
    const pin = act(team, "pin");
    yield* sql`UPDATE avalon_chats SET kind='team_group',direct_key=NULL WHERE chat_id='own-chat'`;
    yield* Effect.flip(pin);
    yield* sql`UPDATE avalon_chats SET kind='direct',direct_key=${directKey(zoya, lead)} WHERE chat_id='own-chat'`;
    yield* sql`UPDATE avalon_events SET tag='deferral.due' WHERE event_id='ask-event'`;
    yield* Effect.flip(pin);
    yield* sql`UPDATE avalon_events SET tag='chat.message' WHERE event_id='ask-event'`;
    yield* sql`INSERT INTO avalon_wakeup_outside_reads(org_id,wakeup_id,read_at,source) VALUES (${orgId},'wake',0,'mail')`;
    yield* Effect.flip(pin);
    yield* sql`DELETE FROM avalon_wakeup_outside_reads WHERE wakeup_id='wake'`;
    yield* Effect.flip(pin.pipe(Effect.provideService(CodingAgentCall, "dev-key")));
    assert.isNull((yield* bar(zoya)).personal.tabs);
    yield* act(team, "pin");
    assert.deepStrictEqual((yield* bar(zoya)).personal.tabs, ["tasks", "clients", "space:" + team]);
    yield* act(team, "pin");
    const full = yield* Effect.flip(act("prospects", "pin"));
    assert.strictEqual(
      full.message,
      "Your bottom bar is full. Chats stays. Which of Tasks, Clients, Team board should I unpin?",
    );
    const moved = yield* act(team, "first");
    if (!moved.ok) return assert.fail("Move refused");
    assert.strictEqual(
      moved.receipt,
      "Team board is on your bar. After Chats: Team board, Tasks, Clients. Change it back in Spaces or on your phone in Settings → Bottom bar.",
    );
    assert.deepStrictEqual((yield* bar(zoya)).personal.tabs, ["space:" + team, "tasks", "clients"]);
    // A Space's own dock flag never touches the bar, so it is refused with the call that does.
    const docked = yield* Effect.flip(
      SpaceTools.shape(
        scope,
        decodeShape({ space: "clients", rev: 0, ops: [{ op: "dock", show: false }] }),
      ),
    );
    assert.strictEqual(
      docked.message,
      'That never changes the bottom bar. For the bar, send only space and bar ("unpin", "pin" or "first").',
    );
    assert.deepStrictEqual((yield* bar(zoya)).personal.tabs, ["space:" + team, "tasks", "clients"]);
    assert.strictEqual(
      (yield* AvalonSpaces.view([{ ...owner, personId: zoya }], { orgId, space: "clients" })).rev,
      0,
    );
    // The model's reason rides along; it isn't a layout change.
    yield* SpaceTools.shape(
      scope,
      decodeShape({ space: "clients", bar: "unpin", why: "Zoya asked to take Clients off" }),
    );
    assert.deepStrictEqual((yield* bar(zoya)).personal.tabs, ["space:" + team, "tasks"]);
    for (const id of [made.space, "money", "unknown", "team-foreignboard0001"])
      yield* Effect.flip(act(id, "pin"));
    yield* Effect.flip(
      SpaceTools.shape(scope, decodeShape({ space: "clients", bar: "pin", team: true })),
    );
    const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
    if (isChatError(caller)) return yield* caller;
    yield* AvalonSpaces.shape(caller, { orgId, space: team, team: true, rev: 1, archive: true });
    yield* Effect.flip(act(team, "pin"));
    assert.strictEqual((yield* bar(zoya)).personal.rev, 3);
    assert.deepStrictEqual(yield* bar(dev), before);
  }).pipe(Effect.provide(layer)),
);

it.effect("Chief binds native controls to the opened record, not a layout-selected target", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* chiefRequest;
    const sql = yield* SqlClient.SqlClient;
    const before = yield* sql`SELECT key,rev FROM avalon_records ORDER BY key`;
    const create = (slot: string) =>
      SpaceTools.shape(
        scope,
        decodeShape({
          space: "new",
          team: true,
          create: "Review desk",
          ops: [
            {
              op: "add",
              into: "home",
              part: {
                id: "queue",
                title: "Pending work",
                type: "list",
                source: { list: "work" },
                layout: "rows",
                columns: ["title"],
                opens: "entry",
              },
            },
            { op: "page.add", page: { id: "entry", param: "key", title: "Work details" } },
            {
              op: "add",
              into: "entry",
              part: { id: "details", type: "record", list: "work", fields: ["title", "state"] },
            },
            { op: "add", into: "entry", part: { id: "buttons", type: "slot", slot } },
          ],
        }),
      );
    const mismatch = yield* create("invoiceActions");
    assert.isFalse(mismatch.ok);
    if (!mismatch.ok) assert.isTrue(mismatch.errors.some((item) => item.part === "buttons"));
    const made = yield* create("taskActions");
    assert.isTrue(made.ok);
    if (!made.ok || !made.space) return;
    const read = yield* SpaceTools.read(scope, { space: made.space });
    assert.isTrue(
      avalonSpaceBlocks(read.definition).some((b) => b.type === "slot" && b.slot === "taskActions"),
    );
    assert.deepStrictEqual(yield* sql`SELECT key,rev FROM avalon_records ORDER BY key`, before);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "Chief places forms without running them; each reader only receives permitted controls",
  () =>
    Effect.gen(function* () {
      yield* seed;
      yield* chiefRequest;
      const sql = yield* SqlClient.SqlClient;
      const before = yield* sql`SELECT key,rev FROM avalon_records ORDER BY key`;
      const commands = Object.keys(AVALON_SPACE_COMMANDS);
      const slots = (yield* SpaceTools.catalogue(scope, {})).slots.map(({ id }) => id);
      assert.includeMembers(slots, commands);
      const made = yield* SpaceTools.shape(
        scope,
        decodeShape({
          space: "new",
          team: true,
          create: "Intake",
          controlsOnly: true,
          ops: [
            {
              op: "add",
              into: "home",
              part: {
                id: "forms",
                type: "container",
                direction: "column",
                blocks: commands.map((slot, i) => ({ type: "slot", id: "open-" + i, slot })),
              },
            },
          ],
        }),
      );
      assert.isTrue(made.ok);
      if (!made.ok || !made.space) return;
      const target = { space: made.space };
      const projected = () =>
        SpaceTools.read(scope, target).pipe(
          Effect.map(({ definition }) =>
            avalonSpaceBlocks(definition).flatMap((block) =>
              block.type === "slot" ? [block.slot] : [],
            ),
          ),
        );
      assert.sameMembers(yield* projected(), commands);
      assert.deepStrictEqual(yield* sql`SELECT key,rev FROM avalon_records ORDER BY key`, before);
      const keyCatalogue = yield* AvalonSpaces.catalogueFor(
        [owner],
        orgId,
        keyedViewer(AVALON_OWNER_LEVEL),
      );
      assert.isEmpty(keyCatalogue.slots);
      const shell = yield* AvalonShell.AvalonShell;
      yield* shell.set(orgId, rhea, (yield* shell.get(orgId)).rev, [{ id: "invoices", on: false }]);
      assert.sameMembers(
        yield* projected(),
        commands.filter(
          (slot) => slot !== "newInvoice" && slot !== "moneyInvoices" && slot !== "moneyQuotes",
        ),
      );
      yield* ownChatOf(zoya);
      const member = ["newTask", "newProject", "newProspect", "newDeal"];
      assert.sameMembers(yield* projected(), member);
      assert.sameMembers(
        (yield* SpaceTools.catalogue(scope, {})).slots
          .map(({ id }) => id)
          .filter((slot) => commands.includes(slot)),
        member,
      );
      assert.isTrue(
        isChatError(
          yield* SpaceTools.shape(scope, {
            space: "new",
            create: "Secret",
            ops: [
              { op: "add", into: "home", part: { type: "slot", id: "secret", slot: "newExpense" } },
            ],
          }).pipe(Effect.flip),
        ),
      );
      yield* ownChatOf(dev);
      assert.notInclude(yield* projected(), "newDeal");
      assert.notInclude(yield* projected(), "newProspect");
    }).pipe(Effect.provide(layer)),
);

it.effect("the Chief builds a personal space atomically and can undo a slot removal", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* seed;
    yield* chiefRequest;
    const invalid = yield* SpaceTools.shape(scope, {
      ...cashDesk,
      ops: [
        ...cashDesk.ops,
        { op: "add", into: "home", part: { id: "bad", type: "slot", slot: "unknownSlot" } },
      ],
    });
    assert.isFalse(invalid.ok);
    assert.isEmpty(yield* sql`SELECT 1 FROM avalon_space_shapes WHERE org_id = ${orgId}`);

    const made = yield* createDesk();
    assert.isTrue(made.ok);
    if (!made.ok) return;
    assert.isDefined(made.space);
    assert.notStrictEqual(made.space, "new");
    assert.include(made.receipt, "Cash desk");
    assert.include(made.outline, "Cash desk");
    assert.include(made.outline, "setup");
    const target = { space: made.space };
    const first = yield* SpaceTools.read(scope, target);
    assert.strictEqual(first.rev, made.rev);
    assert.deepStrictEqual(first.definition.pages[0]!.blocks, [cashDesk.ops[0].part]);
    const mixed = yield* SpaceTools.shape(scope, {
      ...target,
      rev: first.rev,
      ops: [
        {
          op: "add",
          into: "home",
          after: "start",
          part: { id: "total", type: "figure", source: { list: "deals" }, agg: { op: "count" } },
        },
      ],
    });
    assert.isTrue(mixed.ok);
    const order = SpaceTools.read(scope, target).pipe(
      Effect.map((read) => read.definition.pages[0]!.blocks.map((block) => block.id)),
    );
    assert.deepStrictEqual(yield* order, ["total", "setup"]);
    const removed = yield* SpaceTools.shape(scope, {
      ...target,
      rev: mixed.rev,
      ops: [{ op: "remove", part: "setup" }],
    });
    assert.isTrue(removed.ok);
    assert.deepStrictEqual(yield* order, ["total"]);
    assert.isTrue((yield* SpaceTools.shape(scope, { ...target, rev: removed.rev, undo: true })).ok);
    assert.deepStrictEqual(yield* order, ["total", "setup"]);
    assert.strictEqual((yield* SpaceTools.catalogue(scope, target)).spaces[0]?.id, made.space);
    yield* ownChatOf(zoya);
    assert.isEmpty((yield* SpaceTools.catalogue(scope, target)).spaces);
    assert.isTrue(isChatError(yield* SpaceTools.read(scope, target).pipe(Effect.flip)));
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "the Chief edits the team layout independently of the owner's copy and respects editor grants",
  () =>
    Effect.gen(function* () {
      yield* seed;
      yield* chiefRequest;
      const made = yield* createDesk(true);
      assert.isTrue(made.ok);
      if (!made.ok) return;
      assert.isDefined(made.space);
      const mine = { space: made.space };
      const team = { ...mine, team: true } as const;
      const personal = yield* SpaceTools.shape(scope, {
        ...mine,
        ops: [{ op: "name", name: "My cash desk" }],
      });
      assert.isTrue(personal.ok);
      const shared = yield* SpaceTools.read(scope, team);
      assert.strictEqual(shared.rev, made.rev);
      assert.strictEqual(shared.from, "team");
      assert.include(shared.outline, "the team layout");
      assert.strictEqual(shared.definition.name, "Cash desk");
      const queue = {
        op: "add",
        into: "home",
        part: { id: "tasks", type: "slot", slot: "taskQueue" } as const,
      };
      const changed = yield* SpaceTools.shape(scope, {
        ...team,
        rev: shared.rev,
        ops: [{ op: "name", name: "Team cash desk" }, queue],
      });
      assert.isTrue(changed.ok);
      assert.strictEqual((yield* SpaceTools.read(scope, mine)).definition.name, "My cash desk");
      const updated = yield* SpaceTools.read(scope, team);
      assert.strictEqual(updated.definition.name, "Team cash desk");
      assert.deepStrictEqual(updated.definition.pages[0]!.blocks, [
        cashDesk.ops[0].part,
        queue.part,
      ]);
      yield* ownChatOf(zoya);
      const member = yield* SpaceTools.read(scope, mine);
      assert.strictEqual(member.definition.name, "Team cash desk");
      assert.notInclude(JSON.stringify(member), "bankAlerts");
      assert.isTrue(isChatError(yield* SpaceTools.read(scope, team).pipe(Effect.flip)));
      yield* grantEditor(made.space, changed.rev);
      const editor = yield* SpaceTools.read(scope, team);
      assert.strictEqual(editor.rev, changed.rev);
      assert.deepStrictEqual(editor.definition.pages[0]!.blocks, [queue.part]);
      assert.notInclude(JSON.stringify(editor), "bankAlerts");
      const create = { space: "new", team: true, create: "Task desk", ops: [queue] } as const;
      assert.isTrue(isChatError(yield* SpaceTools.shape(scope, create).pipe(Effect.flip)));
      const remove = yield* SpaceTools.shape(scope, {
        ...team,
        rev: editor.rev,
        ops: [{ op: "remove", part: "setup" }],
      }).pipe(Effect.catchIf(isChatError, () => Effect.succeed({ ok: false })));
      assert.isFalse(remove.ok);
      assert.strictEqual((yield* SpaceTools.read(scope, team)).rev, changed.rev);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a Chief can rebuild the five starters from empty pages without copying any records",
  () =>
    Effect.gen(function* () {
      yield* seed;
      yield* chiefRequest;
      const sql = yield* SqlClient.SqlClient;
      const records = sql`SELECT key, rev FROM avalon_records WHERE org_id=${orgId} ORDER BY key`;
      const before = yield* records;
      for (const source of ["tasks", "clients", "projects", "prospects", "money"]) {
        const { definition } = yield* SpaceTools.read(scope, { space: source });
        const ops = definition.pages.flatMap(({ id, blocks, ...rest }) => [
          ...(id === "home" ? [] : [{ op: "page.add", page: { id, ...rest } }]),
          ...blocks.map((part) => ({ op: "add", into: id, part })),
        ]);
        const made = yield* SpaceTools.shape(
          scope,
          decodeShape({ space: "new", create: "My " + source, ops }),
        );
        if (!made.ok) return assert.fail(JSON.stringify(made.errors));
        const rebuilt = yield* SpaceTools.read(scope, { space: made.space });
        assert.deepStrictEqual(rebuilt.definition.pages, definition.pages);
        if (source !== "prospects") {
          const home = yield* AvalonSpaces.view([owner], {
            orgId,
            space: made.space,
            homeOnly: true,
          });
          assert.isUndefined(home.seq);
          assert.isTrue(home.lists.every((list) => list.rows.length === 0));
        }
        if (source === "money") {
          assert.include(rebuilt.outline, "moneyBank");
          assert.include(rebuilt.outline, "bankAlerts");
          assert.include(rebuilt.outline, "bankStatement");
        }
      }
      assert.deepStrictEqual(yield* records, before);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a blank rebuild replaces the native home, refuses stale edits, and Undo restores the same record view",
  () =>
    Effect.gen(function* () {
      yield* seed;
      yield* chiefRequest;
      const money = { space: "money" };
      const first = yield* SpaceTools.read(scope, money);
      const rebuild = { ...money, rev: first.rev, blank: true, ops: cashDesk.ops } as const;
      const changed = yield* SpaceTools.shape(scope, rebuild);
      assert.isTrue(changed.ok);
      const current = yield* AvalonSpaces.view([owner], { orgId, ...money });
      assert.isTrue(current.body.composed);
      assert.deepStrictEqual(current.body.pages, [{ id: "home", blocks: [cashDesk.ops[0].part] }]);
      assert.isEmpty(current.lists);
      assert.isFalse((yield* SpaceTools.shape(scope, { ...rebuild, ops: [] })).ok);
      assert.isTrue(
        (yield* SpaceTools.shape(scope, { ...money, rev: changed.rev, undo: true })).ok,
      );
      assert.deepStrictEqual((yield* SpaceTools.read(scope, money)).definition, first.definition);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "undo after restoring a private Space skips retirement and undoes the last layout edit",
  () =>
    Effect.gen(function* () {
      yield* seed;
      yield* chiefRequest;
      const made = yield* createDesk();
      if (!made.ok || !made.space) return assert.fail("Expected a private Space");
      const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
      if (isChatError(caller)) return yield* caller;
      const target = { orgId, space: made.space };
      const first = yield* AvalonSpaces.view([owner], target);
      const edit = yield* AvalonSpaces.shape(caller, {
        ...target,
        rev: first.rev,
        ops: [{ op: "name", name: "Changed" }],
      });
      assert.isTrue(edit.ok);
      const archived = yield* AvalonSpaces.shape(caller, {
        ...target,
        rev: edit.rev,
        archive: true,
      });
      const restored = yield* AvalonSpaces.shape(caller, {
        ...target,
        rev: archived.rev,
        archive: false,
      });
      assert.strictEqual((yield* AvalonSpaces.view([owner], target)).body.name, "Changed");
      assert.isTrue(
        (yield* AvalonSpaces.shape(caller, { ...target, rev: restored.rev, undo: true })).ok,
      );
      const undone = yield* AvalonSpaces.view([owner], target);
      assert.deepStrictEqual(undone.body, first.body);
      assert.isFalse(undone.privateArchived);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "the Chief cannot read an archived team layout for an editor until the owner restores it",
  () =>
    Effect.gen(function* () {
      yield* seed;
      yield* chiefRequest;
      const made = yield* createDesk(true);
      if (!made.ok) return assert.fail("Expected a new team Space.");
      assert.isDefined(made.space);
      const target = { orgId, space: made.space, team: true } as const;
      yield* grantEditor(target.space, made.rev);
      const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
      if (isChatError(caller)) return yield* caller;
      const archived = yield* AvalonSpaces.shape(caller, {
        ...target,
        rev: made.rev,
        archive: true,
      });
      assert.isTrue(archived.ok);
      yield* ownChatOf(zoya);
      assert.strictEqual(
        yield* refused(SpaceTools.read(scope, { space: target.space })),
        "not_found",
      );
      assert.strictEqual(yield* refused(SpaceTools.read(scope, target)), "not_found");
      const restored = yield* AvalonSpaces.shape(caller, {
        ...target,
        rev: archived.rev,
        archive: false,
      });
      assert.isTrue(restored.ok);
      assert.strictEqual((yield* SpaceTools.read(scope, target)).rev, restored.rev);
    }).pipe(Effect.provide(layer)),
);

it.effect("starting over doesn't remove a team Money copy's original access gate", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* chiefRequest;
    const copy = "team-ledger1234567890";
    const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
    if (isChatError(caller)) return yield* caller;
    const made = yield* AvalonSpaces.shape(caller, {
      orgId,
      space: "money",
      team: true,
      rev: 0,
      create: { id: copy, name: "Ledger" },
    });
    assert.isTrue(made.ok);
    const rebuilt = yield* SpaceTools.shape(scope, {
      space: copy,
      team: true,
      rev: 1,
      blank: true,
      ops: [],
    });
    assert.isTrue(rebuilt.ok);
    yield* ownChatOf(zoya);
    assert.isEmpty((yield* SpaceTools.catalogue(scope, { space: copy })).spaces);
    assert.strictEqual(yield* refused(SpaceTools.read(scope, { space: copy })), "not_found");
  }).pipe(Effect.provide(layer)),
);

it.effect("a Money layout editor cannot erase owner controls with a blank rebuild", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* chiefRequest;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE avalon_people SET sees_money=1 WHERE person_id=${zoya}`;
    yield* scopesNamed(orgId);
    yield* grantEditor("money", 0);
    yield* ownChatOf(zoya);
    const team = { space: "money", team: true } as const;
    const before = yield* SpaceTools.read(scope, team);
    assert.isFalse(before.outline.includes("bankAlerts"));
    assert.strictEqual(
      yield* refused(SpaceTools.shape(scope, { ...team, rev: before.rev, blank: true, ops: [] })),
      "not_allowed",
    );
    assert.strictEqual((yield* SpaceTools.read(scope, team)).rev, before.rev);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a team layout or archive read that isn't theirs is refused as a read, naming their own view",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const said = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
          Effect.flip,
          Effect.map((error) => (isChatError(error) ? error : assert.fail(String(error)))),
        );
      // Another lead in Rhea's chat: the team layout is the Chief's to read.
      {
        const error = yield* said(SpaceTools.read(scope, { space: "money", team: true }));
        assert.strictEqual(error.reason, "not_allowed");
        assert.notMatch(error.message, /\b(build|edit|change)\b/u);
        assert.include(error.message, "own view");
      }
      const archived = yield* said(SpaceTools.catalogue(scope, { space: "archived" }));
      assert.strictEqual(archived.reason, "not_allowed");
      assert.notMatch(archived.message, /\b(build|edit|change)\b/u);
      assert.include(archived.message, "Spaces the asker opens");
      // The Chief in Zoya's direct chat, with Zoya no editor of the team Money layout.
      yield* chiefRequest;
      yield* ownChatOf(zoya);
      const error = yield* said(SpaceTools.read(scope, { space: "money", team: true }));
      assert.strictEqual(error.reason, "not_allowed");
      assert.notMatch(error.message, /\b(build|edit|change)\b/u);
      assert.include(error.message, "own view");
      assert.isString((yield* SpaceTools.read(scope, { space })).outline);
    }).pipe(Effect.provide(layer)),
);

it.effect("neither another lead in a DM nor the Chief in a group can create a space", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* seed;
    yield* chiefRequest;
    yield* sql`UPDATE avalon_leads SET domain = 'general' WHERE agent_id = ${lead}`;
    assert.isTrue(isChatError(yield* createDesk().pipe(Effect.flip)));
    assert.isTrue(
      isChatError(
        yield* SpaceTools.shape(scope, { space: "money", ops: cashDesk.ops }).pipe(Effect.flip),
      ),
    );
    yield* chiefRequest;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES ('own-chat-zoya', ${orgId}, 'own-chat', 'person', ${zoya}, 'member', ${at})`;
    yield* sql`UPDATE avalon_chats SET kind = 'team_group', direct_key = NULL WHERE chat_id = 'own-chat'`;
    yield* recordAudience(turn, yield* turnAudience(turn));
    assert.strictEqual(yield* chatAsker(turn), rhea);
    assert.isTrue(isChatError(yield* createDesk().pipe(Effect.flip)));
    assert.isEmpty(yield* sql`SELECT 1 FROM avalon_space_shapes WHERE org_id = ${orgId}`);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "the space tools work in a group chat for the one person who asked, changing only their own page",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      // Rhea's own chat: her layout, her catalogue.
      const mine = yield* SpaceTools.read(scope, { space });
      assert.strictEqual(mine.rev, 0);
      assert.isTrue(yield* sharedToolAllowed(turn, "space_read", {}));

      // Turn the chat into a group with Rhea, Zoya and Dev; Zoya asks to change her page.
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('own-chat-zoya', ${orgId}, 'own-chat', 'person', ${zoya}, 'member', ${at}),
          ('own-chat-dev', ${orgId}, 'own-chat', 'person', ${dev}, 'member', ${at})`;
      yield* sql`UPDATE avalon_chats SET kind = 'team_group', direct_key = NULL WHERE chat_id = 'own-chat'`;
      yield* sql`UPDATE avalon_messages SET author_person_id = ${zoya}, author_role = 'member'
        WHERE message_id = 'ask'`;
      yield* sql`UPDATE avalon_events SET json = json_set(json, '$.provenance.personId', ${zoya})
        WHERE event_id = 'ask-event'`;
      yield* recordAudience(turn, yield* turnAudience(turn));

      for (const tool of ["space_read", "space_shape", "space_catalogue"])
        assert.isTrue(yield* sharedToolAllowed(turn, tool, { space }), tool);

      const shaped = yield* SpaceTools.shape(scope, {
        space,
        ops: [{ op: "set", part: "pipeline", props: { layout: "table", groupBy: "owner" } }],
        why: "Zoya asked in group chat",
      });
      assert.isTrue(shaped.ok);

      // Zoya has Clients, but Dev in this chat does not. Refuse before changing her page.
      assert.strictEqual(
        yield* refused(
          SpaceTools.shape(scope, { space: "clients", ops: [{ op: "name", name: "Our clients" }] }),
        ),
        "not_allowed",
      );
      assert.lengthOf(
        yield* sql`SELECT 1 FROM avalon_space_shapes WHERE space_id = 'clients' AND person_id = ${zoya}`,
        0,
      );

      // Only Zoya's page changed; Rhea's and Dev's stay at rev 0 (starter).
      const zoyaView = yield* AvalonSpaces.view([{ _tag: "person", orgId, personId: zoya }], {
        orgId,
        space,
      });
      const rheaView = yield* AvalonSpaces.view([owner], { orgId, space });
      const devView = yield* AvalonSpaces.view([{ _tag: "person", orgId, personId: dev }], {
        orgId,
        space,
      });
      assert.strictEqual(zoyaView.rev, 1);
      assert.strictEqual(zoyaView.from, "mine");
      assert.strictEqual(rheaView.rev, 0);
      assert.strictEqual(rheaView.from, "starter");
      assert.strictEqual(devView.rev, 0);
      assert.strictEqual(devView.from, "starter");

      // When two people asked in the same turn, the asker is ambiguous and the tool refuses.
      yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_person_id,
          author_member_id, author_role, kind, body, mentions_json, status, created_at)
        VALUES ('ask-2', ${orgId}, 'own-chat', 2, 'human', ${rhea}, 'own-chat-person', 'owner',
          'text', 'Change mine too.', '[]', 'posted', ${at})`;
      const secondEvent = {
        _tag: "chat.message",
        orgId,
        agentId: lead,
        eventId: "ask-event-2",
        receivedAt: at,
        dedupeKey: null,
        provenance: { _tag: "human", personId: rhea, memberId: "own-chat-person" },
        chatId: "own-chat",
        messageId: "ask-2",
      };
      yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
          queued_at, state, wakeup_id)
        VALUES ('ask-event-2', ${orgId}, ${lead}, 'chat.message', 'P0', ${JSON.stringify(secondEvent)}, 1, 1,
          'claimed', 'wake')`;
      yield* recordAudience(turn, yield* turnAudience(turn));
      for (const tool of ["space_read", "space_shape", "space_catalogue"])
        assert.isFalse(yield* sharedToolAllowed(turn, tool, { space }), tool);
      assert.strictEqual(
        yield* refused(
          SpaceTools.shape(scope, { space, ops: [{ op: "name", name: "Ambiguous" }] }),
        ),
        "not_allowed",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "H1: in a group chat with a teammate without Money, space_read and space_shape hide confidential deals and other people's deal values just like records_query",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      const party = (yield* Clients.parties([owner], { orgId })).parties[0]!.key;
      // Add a non-confidential deal owned by Rhea (€3,000) alongside her confidential deal (€9,000) and Zoya's (€1,000).
      yield* Deals.create([owner], {
        orgId,
        party,
        title: "Invented open owner deal",
        clientRequestId: "open-owner-deal",
        value: { minor: 300_000, currency: "EUR" },
        owner: { _tag: "person", personId: rhea },
      });
      // Group chat with Rhea (owner, asks) and Zoya (member, Clients on, Money off).
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('own-chat-zoya', ${orgId}, 'own-chat', 'person', ${zoya}, 'member', ${at})`;
      yield* sql`UPDATE avalon_chats SET kind = 'team_group', direct_key = NULL WHERE chat_id = 'own-chat'`;
      yield* recordAudience(turn, yield* turnAudience(turn));

      const catalogue = yield* SpaceTools.catalogue(scope, {});
      assert.isFalse(catalogue.spaces.some((one) => one.id === "money"));
      assert.isTrue(catalogue.spaces.some((one) => one.id === "tasks"));
      const queried = JSON.stringify(yield* RecordReads.query(scope, { list: "deals" }));
      assert.notInclude(queried, "Invented stealth merger");
      assert.notInclude(queried, "9,000");
      assert.notInclude(queried, "3,000");
      assert.include(queried, "1,000");

      const readOpenValue = yield* SpaceTools.read(scope, { space, behind: "open-value" });
      const readText = JSON.stringify(readOpenValue);
      assert.notInclude(readText, "Invented stealth merger");
      assert.notInclude(readText, "9,000");
      assert.notInclude(readText, "900000");
      assert.notInclude(readText, "10,000");
      assert.notInclude(readText, "13,000");
      assert.notInclude(readText, "3,000");
      assert.notInclude(readText, "300000");
      assert.include(readText, "1,000");
      assert.isFalse(yield* turnSensitive(orgId, "wake"));

      const shaped = yield* SpaceTools.shape(scope, {
        space,
        ops: [{ op: "name", name: "Rhea Prospects" }],
      });
      assert.isTrue(shaped.ok);
      const shapedText = JSON.stringify(shaped);
      assert.notInclude(shapedText, "Invented stealth merger");
      assert.notInclude(shapedText, "9,000");
      assert.notInclude(shapedText, "3,000");
      assert.include(shapedText, "1,000");
      assert.isFalse(yield* turnSensitive(orgId, "wake"));
      // Rhea's own layout changed; Zoya's did not.
      assert.strictEqual((yield* AvalonSpaces.view([owner], { orgId, space })).rev, 1);
      assert.strictEqual(
        (yield* AvalonSpaces.view([{ _tag: "person", orgId, personId: zoya }], { orgId, space }))
          .rev,
        0,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "H2: a record change, reaction, or scheduled wake without a chat message or card tap cannot read or change anyone's page",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      // Replace the chat.message event with a record.changed event caused by Zoya waking Rhea's agent.
      const recordChangeEvent = {
        _tag: "record.changed",
        orgId,
        agentId: lead,
        eventId: "ask-event",
        receivedAt: at,
        dedupeKey: null,
        provenance: { _tag: "human", personId: zoya },
        chatId: "own-chat",
        recordId: "rec-1",
      };
      yield* sql`UPDATE avalon_events SET tag = 'record.changed', json = ${JSON.stringify(recordChangeEvent)}
        WHERE event_id = 'ask-event'`;
      yield* recordAudience(turn, yield* turnAudience(turn));

      for (const tool of ["space_read", "space_shape", "space_catalogue"])
        assert.isFalse(yield* sharedToolAllowed(turn, tool, { space }), tool);

      const err = yield* SpaceTools.shape(scope, {
        space,
        ops: [{ op: "name", name: "Changed unasked" }],
      }).pipe(Effect.flip);
      assert.isTrue(isChatError(err));
      assert.strictEqual((yield* AvalonSpaces.view([owner], { orgId, space })).rev, 0);
      assert.strictEqual(
        (yield* AvalonSpaces.view([{ _tag: "person", orgId, personId: zoya }], { orgId, space }))
          .rev,
        0,
      );

      // Even in Rhea's own owner-only turn, a reaction is not an asker.
      const reactionEvent = {
        _tag: "chat.reaction",
        orgId,
        agentId: lead,
        eventId: "ask-event",
        receivedAt: at,
        dedupeKey: null,
        provenance: { _tag: "human", personId: rhea },
        chatId: "own-chat",
        messageId: "ask",
      };
      yield* sql`UPDATE avalon_events SET tag = 'chat.reaction', json = ${JSON.stringify(reactionEvent)}
        WHERE event_id = 'ask-event'`;
      yield* recordAudience(turn, yield* turnAudience(turn));
      const reactionErr = yield* SpaceTools.read(scope, { space }).pipe(Effect.flip);
      assert.isTrue(isChatError(reactionErr));
      if (isChatError(reactionErr)) {
        assert.strictEqual(reactionErr.message, SPACE_ASKER_REFUSAL);
        assert.notInclude(reactionErr.message.toLowerCase(), "owner");
      }

      // Item 5: in a shared group turn with a record change, toolRefusal returns SPACE_ASKER_REFUSAL (never owner-only advice).
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
        VALUES ('group-chat', ${orgId}, 'team_group', 1, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('gm-rhea', ${orgId}, 'group-chat', 'person', ${rhea}, 'member', ${at}),
          ('gm-zoya', ${orgId}, 'group-chat', 'person', ${zoya}, 'member', ${at})`;
      yield* sql`UPDATE avalon_events SET tag = 'record.changed', json = ${JSON.stringify({ ...recordChangeEvent, chatId: "group-chat" })}
        WHERE event_id = 'ask-event'`;
      yield* recordAudience(turn, yield* turnAudience(turn));
      const groupRefusal = yield* toolRefusal(turn, "space_shape", { space });
      assert.strictEqual(groupRefusal, SPACE_ASKER_REFUSAL);
      assert.notInclude(groupRefusal!.toLowerCase(), "owner");

      // A scheduled run with no single person behind it gets SPACE_ASKER_REFUSAL (both via toolRefusal in a shared room and via SpaceTools).
      const systemSchedule = {
        _tag: "deferral.due",
        orgId,
        agentId: lead,
        eventId: "ask-event",
        receivedAt: at,
        dedupeKey: null,
        chatId: "group-chat",
        subject: { type: "scheduled_task", itemId: "sys-1" },
      };
      yield* sql`UPDATE avalon_events SET tag = 'deferral.due', json = ${JSON.stringify(systemSchedule)}
        WHERE event_id = 'ask-event'`;
      yield* recordAudience(turn, yield* turnAudience(turn));
      assert.strictEqual(yield* toolRefusal(turn, "space_shape", { space }), SPACE_ASKER_REFUSAL);
    }).pipe(Effect.provide(layer)),
);

/** A wake-up's own typed message, as `chatAsker` reads one. */
let typedSeq = 1;
const typedIn = (wake: string, id: string, by: AvalonPersonId, tag = "chat.message") =>
  Effect.gen(function* () {
    typedSeq += 1;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind,
        author_person_id, author_member_id, author_role, kind, body, mentions_json, status, created_at)
      VALUES (${id}, ${orgId}, 'own-chat', ${typedSeq}, 'human', ${by}, 'own-chat-person', 'member', 'text',
        'Every Monday, sum up my prospects page.', '[]', 'posted', ${at})`;
    const event = {
      _tag: tag,
      orgId,
      agentId: lead,
      eventId: `${id}-event`,
      receivedAt: at,
      dedupeKey: null,
      provenance: { _tag: "human", personId: by, memberId: "own-chat-person" },
      chatId: "own-chat",
      messageId: id,
    };
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state, wakeup_id)
      VALUES (${`${id}-event`}, ${orgId}, ${lead}, ${tag}, 'P0', ${JSON.stringify(event)}, 0, 0,
        'done', ${wake})`;
  });

/** This turn's only event, now a due reminder or routine. */
const dueNow = (
  subject: { readonly type: string; readonly itemId: string },
  origin?: AvalonPersonId,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const event = {
      _tag: "deferral.due",
      orgId,
      agentId: lead,
      eventId: "ask-event",
      receivedAt: at,
      dedupeKey: null,
      provenance: { _tag: "system" },
      chatId: "own-chat",
      subject,
      lateByMs: 0,
      origin: {
        agentId: lead,
        chatId: "own-chat",
        ...(origin === undefined ? {} : { personId: origin }),
      },
    };
    yield* sql`UPDATE avalon_events SET tag = 'deferral.due', json = ${JSON.stringify(event)}
      WHERE event_id = 'ask-event'`;
  });

/** A reminder kept in memory, as its firing leaves it in SQL, set up by `setter`. */
const rememberReminder = (itemId: string, setter: AvalonPersonId, state = "reminded") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due, snapshot_json,
        updated_at)
      VALUES (${orgId}, ${itemId}, ${state}, 0, 'remind',
        ${JSON.stringify({ source: { sourceEvent: "set-event" } })}, 0)`;
    yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
      VALUES (${orgId}, 'set-wake', ${`personal-deferral:${itemId}:set-event`}, ${setter})`;
  });

it.effect(
  "a due reminder or routine opens only its one live setter's page: never a reaction, a second asker, a removed person or a gone item",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      // Zoya set it in this chat, and is in it.
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('own-chat-zoya', ${orgId}, 'own-chat', 'person', ${zoya}, 'member', ${at})`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids, audience)
        VALUES ('set-wake', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'completed', '["set-event"]', 'shared')`;
      yield* typedIn("set-wake", "set", zoya);
      const asker = chatAsker(turn);

      // Kept in memory, made from Zoya's own typed message: hers, and her page alone changes.
      yield* rememberReminder("rem-1", zoya);
      yield* dueNow({ type: "reminder", itemId: "rem-1" }, zoya);
      yield* recordAudience(turn, yield* turnAudience(turn));
      assert.strictEqual(yield* asker, zoya);
      assert.isUndefined(yield* toolRefusal(turn, "space_shape", { space }));
      assert.isTrue(
        (yield* SpaceTools.shape(scope, { space, ops: [{ op: "name", name: "Zoya Mondays" }] })).ok,
      );
      const zoyaView = yield* AvalonSpaces.view([{ _tag: "person", orgId, personId: zoya }], {
        orgId,
        space,
      });
      assert.strictEqual(zoyaView.body.name, "Zoya Mondays");
      assert.strictEqual((yield* AvalonSpaces.view([owner], { orgId, space })).rev, 0);

      // Its origin naming someone else, a disarmed, undone, deleted or missing item: nobody.
      yield* dueNow({ type: "reminder", itemId: "rem-1" }, dev);
      assert.isNull(yield* asker);
      yield* dueNow({ type: "reminder", itemId: "rem-1" }, zoya);
      for (const state of ["disarmed", "undone"]) {
        yield* sql`UPDATE avalon_deferral_runs SET state = ${state} WHERE item_id = 'rem-1'`;
        assert.isNull(yield* asker, state);
      }
      yield* sql`UPDATE avalon_deferral_runs SET state = 'reminded' WHERE item_id = 'rem-1'`;
      assert.strictEqual(yield* asker, zoya);
      yield* sql`INSERT INTO avalon_scheduled_control (org_id, id, deleted_at)
        VALUES (${orgId}, 'deferral:rem-1:due', 1)`;
      assert.isNull(yield* asker);
      yield* sql`DELETE FROM avalon_scheduled_control WHERE id = 'deferral:rem-1:due'`;
      // Its setup bound to someone else: nobody.
      yield* sql`UPDATE avalon_lead_tool_calls SET request_hash = ${dev}
        WHERE call_key = 'personal-deferral:rem-1:set-event'`;
      assert.isNull(yield* asker);
      yield* sql`UPDATE avalon_lead_tool_calls SET request_hash = ${zoya}
        WHERE call_key = 'personal-deferral:rem-1:set-event'`;
      yield* sql`DELETE FROM avalon_deferral_runs WHERE item_id = 'rem-1'`;
      assert.isNull(yield* asker);
      yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due, snapshot_json,
          updated_at)
        VALUES (${orgId}, 'rem-1', 'reminded', 0, 'remind',
          ${JSON.stringify({ source: { sourceEvent: "set-event" } })}, 0)`;
      // A scheduled task kept in memory follows the same rule, through its own setup.
      yield* sql`INSERT INTO avalon_scheduled_tasks (org_id, item_id, chat_id, state, paused,
          recorded_at, updated_at)
        VALUES (${orgId}, 'task-1', 'own-chat', 'active', 0, ${at}, 0)`;
      yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
        VALUES (${orgId}, 'set-wake', 'personal-schedule:task-1:set-event', ${zoya})`;
      yield* dueNow({ type: "scheduled_task", itemId: "task-1" }, zoya);
      assert.strictEqual(yield* asker, zoya);
      yield* sql`UPDATE avalon_scheduled_tasks SET state = 'deleted' WHERE item_id = 'task-1'`;
      assert.isNull(yield* asker);
      yield* dueNow({ type: "reminder", itemId: "rem-1" }, zoya);

      // Two people typed in the wake-up that set it: nobody.
      yield* typedIn("set-wake", "set-dev", dev);
      assert.isNull(yield* asker);
      yield* sql`DELETE FROM avalon_events WHERE event_id = 'set-dev-event'`;
      assert.strictEqual(yield* asker, zoya);

      // Set from a reaction, not a typed message: nobody.
      yield* sql`UPDATE avalon_events SET tag = 'chat.reaction' WHERE event_id = 'set-event'`;
      assert.isNull(yield* asker);
      yield* sql`UPDATE avalon_events SET tag = 'chat.message' WHERE event_id = 'set-event'`;

      // A removed setter's own due reminder names nobody, even beside a live person's message:
      // a due item with no setter is nobody's ask (`turnActors`).
      yield* sql`UPDATE avalon_people SET removed_at = 1 WHERE person_id = ${zoya}`;
      yield* scopesNamed(orgId);
      assert.isNull(yield* asker);
      yield* typedIn("wake", "rhea-now", rhea);
      assert.isNull(yield* asker);
      yield* sql`DELETE FROM avalon_events WHERE event_id = 'rhea-now-event'`;
      yield* sql`UPDATE avalon_people SET removed_at = NULL WHERE person_id = ${zoya}`;
      yield* scopesNamed(orgId);

      // A native schedule decides for its own runs: its live setter, nobody once deleted.
      const schedule = (
        id: string,
        saidBy: AvalonPersonId,
        audience = "shared",
        source = "set-event",
      ) =>
        sql`INSERT INTO avalon_schedules (task_id, org_id, schedule_id, agent_id, chat_id, source_event,
            said_by, audience, content_sha256, inbox_thread_id, created_at, updated_at)
          VALUES (${`task-${id}`}, ${orgId}, ${id}, ${lead}, 'own-chat', ${source}, ${saidBy},
            ${audience}, 'sha', 'inbox', 0, 0)`;
      yield* schedule("weekly", zoya);
      yield* dueNow({ type: "scheduled_task", itemId: "weekly" }, zoya);
      assert.strictEqual(yield* asker, zoya);
      yield* dueNow({ type: "scheduled_task", itemId: "weekly" }, dev);
      assert.isNull(yield* asker);
      yield* dueNow({ type: "scheduled_task", itemId: "weekly" }, zoya);
      yield* sql`UPDATE avalon_schedules SET deleted_at = 1 WHERE schedule_id = 'weekly'`;
      assert.isNull(yield* asker);
      // Hard-deleted, with no item behind it in memory either: nobody.
      yield* sql`DELETE FROM avalon_schedules WHERE schedule_id = 'weekly'`;
      assert.isNull(yield* asker);
      // No person named in its origin and a member's: nobody.
      yield* schedule("members", zoya);
      yield* dueNow({ type: "scheduled_task", itemId: "members" });
      assert.isNull(yield* asker);

      // The owner's own routine carries no person in its origin, and opens her own page in a
      // wake-up of its own (this one became shared for good once Zoya's run read it).
      // Set from her own message, so no one else's words are behind it.
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids, audience)
        VALUES ('rhea-set-wake', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'completed', '["rhea-set-event"]', 'shared')`;
      yield* typedIn("rhea-set-wake", "rhea-set", rhea);
      yield* schedule("owners", rhea, "owner_only", "rhea-set-event");
      yield* sql`UPDATE avalon_wakeups SET audience = 'owner_only', shared_since = NULL
        WHERE wakeup_id = 'wake'`;
      yield* dueNow({ type: "scheduled_task", itemId: "owners" });
      yield* recordAudience(turn, yield* turnAudience(turn));
      assert.strictEqual(yield* asker, rhea);
      assert.isTrue(
        (yield* SpaceTools.shape(scope, { space, ops: [{ op: "name", name: "Rhea Mondays" }] })).ok,
      );
      assert.strictEqual(
        (yield* AvalonSpaces.view([owner], { orgId, space })).body.name,
        "Rhea Mondays",
      );
      assert.strictEqual(
        (yield* AvalonSpaces.view([{ _tag: "person", orgId, personId: zoya }], { orgId, space }))
          .body.name,
        "Zoya Mondays",
      );
    }).pipe(Effect.provide(layer)),
);

const GatedRead = Toolkit.make(
  Tool.make("space_read", {
    parameters: SpaceTools.SpaceReadInput,
    success: Schema.Struct({ ran: Schema.String }),
    failure: AvalonChatError,
    failureMode: "return",
  }).annotateMerge(SpaceTools.spaceReadTool.annotations),
);
const gatedReadHandlers = McpToolAccess.toLayer(GatedRead, {
  space_read: McpToolAccess.reads(() => Effect.succeed({ ran: "read" })),
});
const mcpClient = McpSchema.McpServerClient.of({
  clientId: 1,
  clientCapabilities: {},
  clientInfo: { name: "test", version: "1" },
  protocolVersion: "2025-06-18",
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  },
  getClient: Effect.die("unused"),
});

it.effect(
  "a due follow-up names its setter as a due reminder does, so a card held for an owner says who asked; one started again by someone else names nobody",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      // Zoya set it in this chat, and is in it.
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('own-chat-zoya', ${orgId}, 'own-chat', 'person', ${zoya}, 'member', ${at})`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids, audience)
        VALUES ('set-wake', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'completed', '["set-event"]', 'shared')`;
      yield* typedIn("set-wake", "set", zoya);
      yield* rememberReminder("fol-1", zoya, "started");
      yield* sql`UPDATE avalon_deferral_runs SET on_due = 'start' WHERE item_id = 'fol-1'`;
      yield* dueNow({ type: "deferral", itemId: "fol-1" }, zoya);
      yield* recordAudience(turn, yield* turnAudience(turn));
      assert.strictEqual(yield* chatAsker(turn), zoya);
      assert.deepStrictEqual(yield* turnHeldAskers(turn), [zoya]);
      // A teammate's follow-up is never the owner level's own ask.
      assert.isFalse(yield* turnAskerIsOwnerLevel(turn));
      // Started again by Dev: it runs as Dev's, not Zoya's, so it names no setter.
      yield* dueNow({ type: "deferral", itemId: "fol-1" }, dev);
      assert.isNull(yield* chatAsker(turn));
      assert.include(yield* turnHeldAskers(turn), zoya);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a due follow-up counts as the owner level's own ask only while its setter is owner level now and still in its chat",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      const meera = AvalonPersonId.make("meera");
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${meera}, ${orgId}, 'meera', 'Meera', ${at}, 'co_owner')`;
      yield* scopesNamed(orgId);
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('own-chat-meera', ${orgId}, 'own-chat', 'person', ${meera}, 'member', ${at})`;
      /** An owner-level person's follow-up as arming leaves it: where it was set, in `setFrom`. */
      const ownersFollowUp = (itemId: string, setter: AvalonPersonId) =>
        Effect.gen(function* () {
          yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
              started_at, status, event_ids, audience)
            VALUES (${`set-wake-${itemId}`}, ${orgId}, ${lead}, 'lead-thread', 'test', 0,
              'completed', '[]', 'owner_only')`;
          yield* typedIn(`set-wake-${itemId}`, `set-${itemId}`, setter);
          yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due,
              snapshot_json, updated_at)
            VALUES (${orgId}, ${itemId}, 'started', 0, 'start',
              ${JSON.stringify({ setFrom: `set-${itemId}-event` })}, 0)`;
          yield* sql`INSERT INTO avalon_scheduled_memory (org_id, id, item_id, owner_person_id, chat_id, title, words)
            VALUES (${orgId}, ${`deferral:${itemId}:due`}, ${itemId}, ${setter}, 'own-chat', 'Invented', 'Invented')`;
        });
      const asks = (itemId: string, origin?: AvalonPersonId) =>
        Effect.gen(function* () {
          yield* dueNow({ type: "deferral", itemId }, origin);
          yield* recordAudience(turn, yield* turnAudience(turn));
          return { asker: yield* chatAsker(turn), ownerLevel: yield* turnAskerIsOwnerLevel(turn) };
        });

      // The owner's own, still in the chat: named, and the owner level's ask.
      yield* ownersFollowUp("fol-r", rhea);
      assert.deepStrictEqual(yield* asks("fol-r"), { asker: rhea, ownerLevel: true });
      // A teammate started the owner's follow-up again: it runs as Dev's, and names nobody.
      assert.deepStrictEqual(yield* asks("fol-r", dev), { asker: null, ownerLevel: false });
      // A co-owner's, then that co-owner demoted: no longer anyone's owner-level ask.
      yield* ownersFollowUp("fol-m", meera);
      assert.strictEqual((yield* asks("fol-m")).asker, meera);
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${meera}`;
      yield* scopesNamed(orgId);
      assert.isNull((yield* asks("fol-m")).asker);
      // The owner left that chat: owner level still, but no longer asking there.
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE member_id = 'own-chat-person'`;
      assert.isNull((yield* asks("fol-r")).asker);
    }).pipe(Effect.provide(layer)),
);

/**
 * This turn's only event, due in the lead's own chat, built as the handlers build it there
 * (`reminder.ts`, `task.ts`, `nativeTask.ts`, `deferrals.ts`): no origin and no `chatId`.
 */
const dueInOwnChat = (subject: { readonly type: string; readonly itemId: string }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const event = {
      _tag: "deferral.due",
      orgId,
      agentId: lead,
      eventId: "ask-event",
      receivedAt: at,
      dedupeKey: `due:${subject.itemId}`,
      provenance: { _tag: "system" },
      subject,
      lateByMs: 0,
    };
    yield* sql`UPDATE avalon_events SET tag = 'deferral.due', json = ${JSON.stringify(event)}
      WHERE event_id = 'ask-event'`;
  });

it.effect(
  "the owner's own due reminder, routine and follow-up in their chat with the agent name the owner, as on main",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      yield* chiefRequest;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids, audience)
        VALUES ('set-wake', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'completed', '["set-event"]', 'owner_only')`;
      yield* typedIn("set-wake", "set", rhea);
      // A reminder and a follow-up as arming leaves them, and a routine with its setup.
      for (const [itemId, onDue] of [
        ["rem-o", "remind"],
        ["fol-o", "start"],
      ] as const)
        yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due,
            snapshot_json, updated_at)
          VALUES (${orgId}, ${itemId}, 'reminded', 0, ${onDue},
            ${JSON.stringify({ setFrom: "set-event" })}, 0)`;
      yield* sql`INSERT INTO avalon_scheduled_memory (org_id, id, item_id, owner_person_id, chat_id, title, words)
        VALUES (${orgId}, 'deferral:rem-o:due', 'rem-o', ${rhea}, 'own-chat', 'Invented', 'Invented'),
          (${orgId}, 'deferral:fol-o:due', 'fol-o', ${rhea}, 'own-chat', 'Invented', 'Invented'),
          (${orgId}, 'schedule:task-o', 'task-o', ${rhea}, 'own-chat', 'Invented', 'Invented')`;
      yield* sql`INSERT INTO avalon_scheduled_tasks (org_id, item_id, chat_id, state, paused,
          recorded_at, updated_at)
        VALUES (${orgId}, 'task-o', 'own-chat', 'active', 0, ${at}, 0)`;
      yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
        VALUES (${orgId}, 'set-wake', 'personal-schedule:task-o:set-event', ${rhea})`;
      for (const subject of [
        { type: "reminder", itemId: "rem-o" },
        { type: "scheduled_task", itemId: "task-o" },
        { type: "deferral", itemId: "fol-o" },
      ]) {
        yield* dueInOwnChat(subject);
        yield* recordAudience(turn, yield* turnAudience(turn));
        assert.strictEqual(yield* chatAsker(turn), rhea, subject.type);
        assert.isUndefined(yield* toolRefusal(turn, "space_shape", { space }), subject.type);
        assert.isTrue(isChatError(yield* createDesk().pipe(Effect.flip)), subject.type);
      }
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "an owner-level setter named in its origin counts as the owner level's ask only while still in its chat",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      const meera = AvalonPersonId.make("meera");
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${meera}, ${orgId}, 'meera', 'Meera', ${at}, 'co_owner')`;
      yield* scopesNamed(orgId);
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('own-chat-meera', ${orgId}, 'own-chat', 'person', ${meera}, 'member', ${at})`;
      const followUp = (itemId: string, setter: AvalonPersonId) =>
        Effect.gen(function* () {
          yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
              started_at, status, event_ids, audience)
            VALUES (${`set-wake-${itemId}`}, ${orgId}, ${lead}, 'lead-thread', 'test', 0,
              'completed', '[]', 'owner_only')`;
          yield* typedIn(`set-wake-${itemId}`, `set-${itemId}`, setter);
          yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due,
              snapshot_json, updated_at)
            VALUES (${orgId}, ${itemId}, 'started', 0, 'start',
              ${JSON.stringify({ setFrom: `set-${itemId}-event` })}, 0)`;
          yield* sql`INSERT INTO avalon_scheduled_memory (org_id, id, item_id, owner_person_id, chat_id, title, words)
            VALUES (${orgId}, ${`deferral:${itemId}:due`}, ${itemId}, ${setter}, 'own-chat', 'Invented', 'Invented')`;
        });
      const asks = (itemId: string, origin: AvalonPersonId) =>
        Effect.gen(function* () {
          yield* dueNow({ type: "deferral", itemId }, origin);
          yield* recordAudience(turn, yield* turnAudience(turn));
          return { asker: yield* chatAsker(turn), ownerLevel: yield* turnAskerIsOwnerLevel(turn) };
        });
      // A co-owner who doesn't own the agent: their run's origin names them.
      // Zoya reads the chat too, so the turn isn't the owner's alone.
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('own-chat-zoya', ${orgId}, 'own-chat', 'person', ${zoya}, 'member', ${at})`;
      yield* followUp("fol-m", meera);
      assert.deepStrictEqual(yield* asks("fol-m", meera), { asker: meera, ownerLevel: true });
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE member_id = 'own-chat-meera'`;
      assert.deepStrictEqual(yield* asks("fol-m", meera), { asker: null, ownerLevel: false });
      // The owner, who started their own follow-up again: its origin names them too.
      yield* followUp("fol-r", rhea);
      assert.strictEqual((yield* asks("fol-r", rhea)).asker, rhea);
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE member_id = 'own-chat-person'`;
      assert.isNull((yield* asks("fol-r", rhea)).asker);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a setter who has left the chat is not its asker any more, a teammate or a demoted co-owner alike",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      const meera = AvalonPersonId.make("meera");
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES (${meera}, ${orgId}, 'meera', 'Meera', ${at}, 'co_owner')`;
      yield* scopesNamed(orgId);
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('own-chat-zoya', ${orgId}, 'own-chat', 'person', ${zoya}, 'member', ${at}),
          ('own-chat-meera', ${orgId}, 'own-chat', 'person', ${meera}, 'member', ${at})`;
      const setBy = (itemId: string, setter: AvalonPersonId) =>
        Effect.gen(function* () {
          yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model,
              started_at, status, event_ids, audience)
            VALUES (${`set-wake-${itemId}`}, ${orgId}, ${lead}, 'lead-thread', 'test', 0,
              'completed', '[]', 'shared')`;
          yield* typedIn(`set-wake-${itemId}`, `set-${itemId}`, setter);
          yield* sql`INSERT INTO avalon_deferral_runs (org_id, item_id, state, due_at, on_due,
              snapshot_json, updated_at)
            VALUES (${orgId}, ${itemId}, 'reminded', 0, 'remind',
              ${JSON.stringify({ source: { sourceEvent: `set-${itemId}-event` } })}, 0)`;
          yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
            VALUES (${orgId}, ${`set-wake-${itemId}`}, ${`personal-deferral:${itemId}:set-${itemId}-event`}, ${setter})`;
        });
      const asker = (itemId: string, origin: AvalonPersonId) =>
        dueNow({ type: "reminder", itemId }, origin).pipe(Effect.andThen(chatAsker(turn)));
      // Zoya's reminder: hers while she is in the chat, nobody's once she has left it.
      yield* setBy("rem-z", zoya);
      assert.strictEqual(yield* asker("rem-z", zoya), zoya);
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE member_id = 'own-chat-zoya'`;
      assert.isNull(yield* asker("rem-z", zoya));
      // Meera's, named in its origin, Meera then made a member and gone from the chat: nobody's.
      yield* setBy("rem-m", meera);
      assert.strictEqual(yield* asker("rem-m", meera), meera);
      yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${meera}`;
      yield* scopesNamed(orgId);
      yield* sql`UPDATE avalon_chat_members SET left_at = ${at} WHERE member_id = 'own-chat-meera'`;
      assert.isNull(yield* asker("rem-m", meera));
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a teammate's own reminder kept in memory passes the live tool gate, which has no Memory service",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const server = yield* McpServer.McpServer;
      // What AvalonServer hands the gate in production: no Memory among them.
      const services = Context.make(AvalonIdentity, yield* AvalonIdentity).pipe(
        Context.add(SqlClient.SqlClient, sql),
      ) as unknown as Context.Context<Services>;
      const read = server.callTool({ name: "space_read", arguments: { space } }).pipe(
        Effect.provideService(McpSchema.McpServerClient, mcpClient),
        Effect.provideService(McpInvocationContext, scope),
        Effect.provideService(AvalonServer, {
          services: Option.some(services),
          subscribeForViewer: Option.none(),
          taskCardUpdater: Layer.empty,
        }),
        Effect.map((result) => JSON.stringify(result)),
        Effect.catch((refusal) => Effect.succeed(`refused: ${refusal.message}`)),
      );
      yield* seed;
      // Zoya set it in this chat, and is in it.
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('own-chat-zoya', ${orgId}, 'own-chat', 'person', ${zoya}, 'member', ${at})`;
      yield* sql`UPDATE avalon_wakeups SET thread_id = 'lead-thread' WHERE wakeup_id = 'wake'`;
      yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, thread_id, model, started_at,
          status, event_ids, audience)
        VALUES ('set-wake', ${orgId}, ${lead}, 'lead-thread', 'test', 0, 'completed', '["set-event"]', 'shared')`;
      yield* typedIn("set-wake", "set", zoya);
      yield* rememberReminder("rem-1", zoya);
      yield* dueNow({ type: "reminder", itemId: "rem-1" }, zoya);
      yield* recordAudience(turn, yield* turnAudience(turn));
      assert.include(yield* read, '"ran":"read"');
      // Once the reminder is undone, nobody asked: the plain refusal.
      yield* sql`UPDATE avalon_deferral_runs SET state = 'undone' WHERE item_id = 'rem-1'`;
      const refused = yield* read;
      assert.notInclude(refused, '"ran":"read"');
      assert.include(refused, SPACE_ASKER_REFUSAL);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          AvalonToolGate.layer,
          McpHttpServer.toolkitRegistration(GatedRead, gatedReadHandlers, { avalon: true }),
        ).pipe(
          Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
          Layer.provideMerge(layer),
        ),
      ),
    ),
);

it.effect("stores a 500-character agent change note whole without slicing at 200", () =>
  Effect.gen(function* () {
    yield* seed;
    const longWhy = "Invented agent rationale: " + "a".repeat(480);
    assert.isAbove(longWhy.length, 500);
    const out = yield* SpaceTools.shape(scope, {
      space,
      ops: [{ op: "name", name: "Prospects Wide" }],
      why: longWhy,
    });
    assert.isTrue(out.ok);
    const readBack = yield* SpaceTools.read(scope, { space });
    assert.strictEqual(readBack.history[0]?.why, longWhy);
  }).pipe(Effect.provide(layer)),
);

it.effect("space_read pages back through every layout change, with no change left out", () =>
  Effect.gen(function* () {
    yield* seed;
    for (let n = 1; n <= 12; n += 1) {
      const out = yield* SpaceTools.shape(scope, {
        space,
        ops: [{ op: "name", name: `Invented Prospects ${n}` }],
        why: `change ${n}`,
      });
      assert.isTrue(out.ok);
    }
    const first = yield* SpaceTools.read(scope, { space });
    assert.strictEqual(first.history.length, 5);
    const whys = first.history.map((note) => note.why);
    let before = first.historyBefore;
    while (before !== undefined) {
      const older = yield* SpaceTools.read(scope, { space, historyBefore: before });
      whys.push(...older.history.map((note) => note.why));
      before = older.historyBefore;
    }
    assert.deepStrictEqual(
      whys,
      Array.from({ length: 12 }, (_, n) => `change ${12 - n}`),
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a removed person's own turn reads and changes nothing of the space", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* seed;
    yield* ownChatOf(zoya);
    assert.strictEqual((yield* SpaceTools.read(scope, { space })).rev, 0);
    // What removing her stores: her places reset and the moment she left.
    yield* sql`UPDATE avalon_people SET removed_at = 1, sees_clients = 1 WHERE person_id = ${zoya}`;
    yield* scopesNamed(orgId);
    assert.strictEqual(yield* refused(SpaceTools.read(scope, { space })), "not_allowed");
    assert.strictEqual(yield* refused(SpaceTools.catalogue(scope, {})), "not_allowed");
    assert.strictEqual(
      yield* refused(SpaceTools.shape(scope, { space, ops: [{ op: "name", name: "Gone" }] })),
      "not_allowed",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a read or change whose page counted a private deal marks the turn", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* seed;
    assert.isFalse(yield* turnSensitive(orgId, "wake"));
    yield* SpaceTools.read(scope, { space });
    assert.isTrue(yield* turnSensitive(orgId, "wake"));
    yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
    const changed = yield* SpaceTools.shape(scope, {
      space,
      ops: [{ op: "name", name: "Prospects and deals" }],
    });
    assert.isTrue(changed.ok);
    assert.isTrue(yield* turnSensitive(orgId, "wake"));
    // Zoya's page counts no private deal: her turn stays unmarked.
    yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
    yield* ownChatOf(zoya);
    yield* SpaceTools.read(scope, { space });
    assert.isFalse(yield* turnSensitive(orgId, "wake"));
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "space_read on a custom team list marks an owner turn only when a hidden column is populated, leaving member reads and built-in sources unchanged",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      yield* chiefRequest;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
        VALUES (${orgId}, 'bookings', 'Bookings', 'BK', 0, 0, ${JSON.stringify({
          noun: "booking",
          states: ["open", "done", "dropped"],
          stateLabels: {},
          defaultState: "open",
          categories: [],
          fields: [
            { key: "note", label: "Note", type: "text", sensitive: false },
            { key: "privateNote", label: "Private note", type: "text", sensitive: true },
          ],
          sensitive: false,
          amount: true,
          currency: "INR",
          team: true,
          teamSince: 0,
        })})`;
      const made = yield* SpaceTools.shape(scope, {
        space: AvalonSpaceId.make("new"),
        create: "Bookings desk",
        team: true,
        ops: [
          {
            op: "add",
            into: "home",
            after: "start",
            part: {
              id: "bookings-list",
              type: "list",
              title: "Bookings",
              layout: "table",
              source: { list: "list:bookings" },
              columns: ["title", "note", "amount", "privateNote"],
            },
          },
        ],
      });
      if (!made.ok || !made.space)
        return assert.fail(`Expected Bookings desk: ${JSON.stringify(made)}`);
      const desk = made.space;

      // 1. Plain custom team-list entry (no amount, no sensitive field): owner read stays unmarked.
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
          created_by_kind, origin_key, created_at, updated_at, state, sensitive, amount_minor, currency, fields_json)
        VALUES (${orgId}, 'bk-1', 'bookings', 'BK-1', 'Plain booking', 'person', ${rhea},
          'person', 'seed:bk1', 1, 1, 'open', 0, NULL, NULL, '{"note":"Front desk"}')`;
      yield* scopesNamed(orgId);
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* SpaceTools.read(scope, { space: desk });
      assert.isFalse(yield* turnSensitive(orgId, "wake"));

      // 2. Populated amount on a custom team list: owner read marks the turn.
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
          created_by_kind, origin_key, created_at, updated_at, state, sensitive, amount_minor, currency, fields_json)
        VALUES (${orgId}, 'bk-2', 'bookings', 'BK-2', 'Priced booking', 'person', ${rhea},
          'person', 'seed:bk2', 2, 2, 'open', 0, 70000, 'INR', '{"note":"Front desk"}')`;
      yield* scopesNamed(orgId);
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* SpaceTools.read(scope, { space: desk });
      assert.isTrue(yield* turnSensitive(orgId, "wake"));

      // 3. Populated sensitive custom field (without amount): owner read marks the turn.
      yield* sql`DELETE FROM avalon_records WHERE org_id = ${orgId} AND record_id = 'bk-2'`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
          created_by_kind, origin_key, created_at, updated_at, state, sensitive, amount_minor, currency, fields_json)
        VALUES (${orgId}, 'bk-3', 'bookings', 'BK-3', 'Private note booking', 'person', ${rhea},
          'person', 'seed:bk3', 3, 3, 'open', 0, NULL, NULL, '{"note":"Front desk","privateNote":"VIP"}')`;
      yield* scopesNamed(orgId);
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* SpaceTools.read(scope, { space: desk });
      assert.isTrue(yield* turnSensitive(orgId, "wake"));

      // 4. Built-in source (`tasks` with a non-sensitive task carrying an amount): owner read stays unmarked as on main.
      yield* sql`INSERT OR IGNORE INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
        VALUES (${orgId}, 'work', 'Tasks', 'W', 1, 0, '{}')`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
          created_by_kind, origin_key, created_at, updated_at, state, sensitive, amount_minor, currency, fields_json)
        VALUES (${orgId}, 'w-amt', 'work', 'W-99', 'Priced task', 'person', ${rhea},
          'person', 'seed:w99', 4, 4, 'open', 0, 5000, 'INR', '{}')`;
      yield* scopesNamed(orgId);
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* SpaceTools.read(scope, { space: "tasks" });
      assert.isFalse(yield* turnSensitive(orgId, "wake"));

      // 5. Plain member read (no Money): values stripped, so neither populated amount nor sensitive field marks the turn.
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
          created_by_kind, origin_key, created_at, updated_at, state, sensitive, amount_minor, currency, fields_json)
        VALUES (${orgId}, 'bk-2', 'bookings', 'BK-2', 'Priced booking', 'person', ${rhea},
          'person', 'seed:bk2', 2, 2, 'open', 0, 70000, 'INR', '{"note":"Front desk"}')`;
      yield* scopesNamed(orgId);
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* ownChatOf(zoya);
      yield* SpaceTools.read(scope, { space: desk });
      assert.isFalse(yield* turnSensitive(orgId, "wake"));
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "space_read on a custom team list marks only when a shown part uses a populated hidden column, keeping clean team saves open",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const files = yield* AvalonFiles.AvalonFiles;
      yield* seed;
      yield* chiefRequest;
      const party = (yield* Clients.parties([owner], { orgId })).parties[0]!;
      const [partyRow] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
        WHERE org_id = ${orgId} AND key = ${party.key}`;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
        VALUES (${orgId}, 'bookings', 'Bookings', 'BK', 0, 0, ${JSON.stringify({
          noun: "booking",
          states: ["open", "done", "dropped"],
          stateLabels: {},
          defaultState: "open",
          categories: [],
          fields: [
            { key: "note", label: "Note", type: "text", sensitive: false },
            { key: "privateNote", label: "Private note", type: "text", sensitive: true },
            { key: "deposit", label: "Deposit", type: "money", sensitive: false },
          ],
          sensitive: false,
          amount: true,
          currency: "INR",
          team: true,
          teamSince: 0,
        })})`;
      // Entries 1..4 are newer and carry no hidden values; entry 5 (past outline sample) has amount + hidden note.
      for (const n of [1, 2, 3, 4]) {
        yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
            created_by_kind, origin_key, created_at, updated_at, state, sensitive, amount_minor, currency, fields_json)
          VALUES (${orgId}, ${`bk-${n}`}, 'bookings', ${`BK-${n}`}, ${`Plain booking ${n}`}, 'person', ${rhea},
            'person', ${`seed:bk${n}`}, ${10 + n}, ${10 + n}, 'open', 0, NULL, NULL, '{"note":"Lobby"}')`;
      }
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
          created_by_kind, origin_key, created_at, updated_at, state, sensitive, amount_minor, currency, fields_json)
        VALUES (${orgId}, 'bk-5', 'bookings', 'BK-5', 'Late priced booking', 'person', ${rhea},
          'person', 'seed:bk5', 1, 1, 'open', 0, 70000, 'INR', '{"note":"Suite","privateNote":"VIP"}')`;
      yield* scopesNamed(orgId);

      // 1. Three parts using NO hidden column (count figure, count-by-status chart, title+note list):
      // owner read stays unmarked, and a later save to the client's folder stays visible to Zoya.
      const cleanSpace = yield* SpaceTools.shape(scope, {
        space: AvalonSpaceId.make("new"),
        create: "Bookings overview",
        team: true,
        ops: [
          {
            op: "add",
            into: "home",
            after: "start",
            part: {
              id: "bk-count",
              type: "figure",
              title: "Bookings count",
              source: { list: "list:bookings" },
              agg: { op: "count" },
            },
          },
          {
            op: "add",
            into: "home",
            after: "bk-count",
            part: {
              id: "bk-chart",
              type: "chart",
              title: "By status",
              chart: "bar",
              source: { list: "list:bookings" },
              axis: "state",
              agg: { op: "count" },
            },
          },
          {
            op: "add",
            into: "home",
            after: "bk-chart",
            part: {
              id: "bk-plain",
              type: "list",
              title: "Bookings",
              layout: "table",
              source: { list: "list:bookings" },
              columns: ["title", "note"],
            },
          },
          {
            op: "add",
            into: "home",
            after: "bk-plain",
            part: {
              id: "bk-hidden-sum",
              type: "figure",
              title: "Hidden total",
              hidden: true,
              source: { list: "list:bookings" },
              agg: { op: "sum", field: "amount" },
            },
          },
        ],
      });
      if (!cleanSpace.ok || !cleanSpace.space)
        return assert.fail(`Expected clean space: ${JSON.stringify(cleanSpace)}`);
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* SpaceTools.read(scope, { space: cleanSpace.space });
      assert.isFalse(yield* turnSensitive(orgId, "wake"));
      const clientFolder = yield* files.folderFor(orgId, `client:${partyRow!.id}`);
      const saved = yield* files.saveForAgent(
        orgId,
        Effect.succeed({
          _tag: "agent",
          agentId: lead,
          people: [rhea],
          wakeupId: "wake",
          forPerson: rhea,
        }),
        { parentId: clientFolder, name: "Bookings notes.md" },
        "summary",
        () => Effect.succeed(new TextEncoder().encode("Five open bookings.")),
      );
      assert.isUndefined(saved.keptToOwners);
      const zoyaOpened = yield* files.get(
        orgId,
        { _tag: "person", personId: zoya, ownTap: true },
        { id: saved.id },
      );
      assert.strictEqual(zoyaOpened.item.audience, "team");

      // 2. A figure that only sums amount IS marked.
      const sumSpace = yield* SpaceTools.shape(scope, {
        space: AvalonSpaceId.make("new"),
        create: "Bookings total",
        team: true,
        ops: [
          {
            op: "add",
            into: "home",
            after: "start",
            part: {
              id: "bk-sum",
              type: "figure",
              title: "Total",
              source: { list: "list:bookings" },
              agg: { op: "sum", field: "amount" },
            },
          },
        ],
      });
      if (!sumSpace.ok || !sumSpace.space)
        return assert.fail(`Expected sum space: ${JSON.stringify(sumSpace)}`);
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* SpaceTools.read(scope, { space: sumSpace.space });
      assert.isTrue(yield* turnSensitive(orgId, "wake"));

      // 3. A list sorted by amount showing only titles IS marked.
      const sortedSpace = yield* SpaceTools.shape(scope, {
        space: AvalonSpaceId.make("new"),
        create: "Bookings by amount",
        team: true,
        ops: [
          {
            op: "add",
            into: "home",
            after: "start",
            part: {
              id: "bk-sorted",
              type: "list",
              title: "Sorted",
              layout: "table",
              source: { list: "list:bookings", sort: { field: "amount", dir: "desc" } },
              columns: ["title"],
            },
          },
        ],
      });
      if (!sortedSpace.ok || !sortedSpace.space)
        return assert.fail(`Expected sorted space: ${JSON.stringify(sortedSpace)}`);
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* SpaceTools.read(scope, { space: sortedSpace.space });
      assert.isTrue(yield* turnSensitive(orgId, "wake"));

      // 4. A list filtered by amount showing only titles IS marked (both `set` and `empty`).
      const filteredSpace = yield* SpaceTools.shape(scope, {
        space: AvalonSpaceId.make("new"),
        create: "Unpriced bookings",
        team: true,
        ops: [
          {
            op: "add",
            into: "home",
            after: "start",
            part: {
              id: "bk-filtered",
              type: "list",
              title: "Unpriced",
              layout: "table",
              source: { list: "list:bookings", where: [{ field: "amount", op: "empty" }] },
              columns: ["title"],
            },
          },
        ],
      });
      if (!filteredSpace.ok || !filteredSpace.space)
        return assert.fail(`Expected filtered space: ${JSON.stringify(filteredSpace)}`);
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* SpaceTools.read(scope, { space: filteredSpace.space });
      assert.isTrue(yield* turnSensitive(orgId, "wake"));

      // 5. A hidden value only on a late row (past outline sample) IS marked when its column is shown.
      const lateRowSpace = yield* SpaceTools.shape(scope, {
        space: AvalonSpaceId.make("new"),
        create: "Bookings amounts",
        team: true,
        ops: [
          {
            op: "add",
            into: "home",
            after: "start",
            part: {
              id: "bk-amounts",
              type: "list",
              title: "Amounts",
              layout: "table",
              source: { list: "list:bookings", sort: { field: "updated", dir: "desc" } },
              columns: ["title", "amount"],
            },
          },
        ],
      });
      if (!lateRowSpace.ok || !lateRowSpace.space)
        return assert.fail(`Expected late row space: ${JSON.stringify(lateRowSpace)}`);
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* SpaceTools.read(scope, { space: lateRowSpace.space });
      assert.isTrue(yield* turnSensitive(orgId, "wake"));

      // 6. A money-type field NOT flagged sensitive IS marked when shown, and NOT marked when unused.
      yield* sql`DELETE FROM avalon_records WHERE org_id = ${orgId} AND register_id = 'bookings'`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
          created_by_kind, origin_key, created_at, updated_at, state, sensitive, amount_minor, currency, fields_json)
        VALUES (${orgId}, 'bk-dep', 'bookings', 'BK-6', 'Deposit booking', 'person', ${rhea},
          'person', 'seed:bk6', 20, 20, 'open', 0, NULL, NULL,
          '{"note":"Front","deposit":{"minor":25000,"currency":"INR"}}')`;
      yield* scopesNamed(orgId);
      const depositSpace = yield* SpaceTools.shape(scope, {
        space: AvalonSpaceId.make("new"),
        create: "Deposits",
        team: true,
        ops: [
          {
            op: "add",
            into: "home",
            after: "start",
            part: {
              id: "bk-deposit",
              type: "list",
              title: "Deposits",
              layout: "table",
              source: { list: "list:bookings" },
              columns: ["title", "deposit"],
            },
          },
        ],
      });
      if (!depositSpace.ok || !depositSpace.space)
        return assert.fail(`Expected deposit space: ${JSON.stringify(depositSpace)}`);
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* SpaceTools.read(scope, { space: cleanSpace.space });
      assert.isFalse(yield* turnSensitive(orgId, "wake"));
      yield* SpaceTools.read(scope, { space: depositSpace.space });
      assert.isTrue(yield* turnSensitive(orgId, "wake"));
    }).pipe(Effect.provide(layerWithFiles)),
);

it.effect(
  "space_read on a custom team list with a plain link to a private client marks the owner turn, redacts the outline, and hides it from members",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      yield* chiefRequest;
      const secretClient = yield* Clients.createParty([owner], {
        orgId,
        name: "Invented Velvet Holdings",
        sensitive: true,
        clientRequestId: "velvet-private",
      });
      const publicClient = (yield* Clients.parties([owner], { orgId })).parties.find(
        (one) => one.key !== secretClient.key,
      )!;
      const [secretRow] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
        WHERE org_id = ${orgId} AND key = ${secretClient.key}`;
      const [publicRow] = yield* sql<{ id: string }>`SELECT record_id AS id FROM avalon_records
        WHERE org_id = ${orgId} AND key = ${publicClient.key}`;
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at, definition_json)
        VALUES (${orgId}, 'referrals', 'Referrals', 'RF', 0, 0, ${JSON.stringify({
          noun: "referral",
          states: ["open", "done", "dropped"],
          stateLabels: {},
          defaultState: "open",
          categories: [],
          fields: [
            { key: "client", label: "Client", type: "link", link: "clients", sensitive: false },
          ],
          sensitive: false,
          amount: false,
          currency: "INR",
          team: true,
          teamSince: 0,
        })})`;
      yield* sql`INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
          created_by_kind, origin_key, created_at, updated_at, state, sensitive, amount_minor, currency, fields_json)
        VALUES
          (${orgId}, 'rf-1', 'referrals', 'RF-1', 'Secret intro', 'person', ${rhea},
            'person', 'seed:rf1', 1, 1, 'open', 0, NULL, NULL, ${JSON.stringify({ client: secretRow!.id })}),
          (${orgId}, 'rf-2', 'referrals', 'RF-2', 'Open intro', 'person', ${rhea},
            'person', 'seed:rf2', 2, 2, 'open', 0, NULL, NULL, ${JSON.stringify({ client: publicRow!.id })})`;
      yield* scopesNamed(orgId);
      const made = yield* SpaceTools.shape(scope, {
        space: AvalonSpaceId.make("new"),
        create: "Referral tracker",
        team: true,
        ops: [
          {
            op: "add",
            into: "home",
            after: "start",
            part: {
              id: "rf-list",
              type: "list",
              title: "Referrals",
              layout: "table",
              source: { list: "list:referrals" },
              columns: ["title", "client"],
            },
          },
        ],
      });
      if (!made.ok || !made.space)
        return assert.fail(`Expected Referral tracker: ${JSON.stringify(made)}`);
      const tracker = made.space;

      // Owner read: marked sensitive, and outline does NOT print the private client's name.
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      const ownerRead = yield* SpaceTools.read(scope, { space: tracker });
      assert.isTrue(yield* turnSensitive(orgId, "wake"));
      assert.notInclude(ownerRead.outline, "Invented Velvet Holdings");
      assert.include(ownerRead.outline, publicClient.name);

      // Member read (Zoya has Clients place): sees the public link, sees nothing of the private client, stays unmarked.
      yield* sql`DELETE FROM avalon_wakeup_sensitive_reads`;
      yield* ownChatOf(zoya);
      const memberRead = yield* SpaceTools.read(scope, { space: tracker });
      assert.isFalse(yield* turnSensitive(orgId, "wake"));
      assert.notInclude(memberRead.outline, "Invented Velvet Holdings");
      assert.include(memberRead.outline, "Secret intro");
      assert.include(memberRead.outline, publicClient.name);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "a member reads a teammate's deal without its value or its value's changes: by key, in a list, in the client's history",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const party = (yield* Clients.parties([owner], { orgId })).parties[0]!.key;
      const theirs = yield* Deals.create([owner], {
        orgId,
        party,
        title: "Invented open retreat",
        clientRequestId: "retreat",
        value: { minor: 300_000, currency: "EUR" },
      });
      // Its value changes after it was made: neither value reaches her, nor does the change.
      yield* Deals.update([owner], {
        orgId,
        key: theirs.deal.key,
        rev: theirs.deal.rev,
        value: { minor: 555_500, currency: "EUR" },
      });
      yield* ownChatOf(zoya);
      const sheet = yield* RecordReads.get(scope, { key: theirs.deal.key });
      assert.strictEqual(sheet.title, "Invented open retreat");
      for (const amount of ["3,000", "300000", "5,555", "555500"])
        assert.notInclude(JSON.stringify(sheet), amount);
      // The client's History tab, as she opens it.
      const history = JSON.stringify(
        yield* Clients.history([{ _tag: "person", orgId, personId: zoya }], { orgId, key: party }),
      );
      assert.include(history, "Invented open retreat");
      for (const amount of ["3,000", "5,555"]) assert.notInclude(history, amount);
      assert.include(history, "1,000");
      const listed = yield* RecordReads.query(scope, { list: "deals" });
      const shown = JSON.stringify(listed);
      assert.include(shown, "Invented open retreat");
      assert.notInclude(shown, "3,000");
      assert.notInclude(shown, "300000");
      // Her own deal keeps its value.
      assert.include(shown, "1,000");
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "Chief space_shape enforces layout quality without mutating on refusal and saves icon on create or rebuild",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seed;
      yield* chiefRequest;

      // Command-only page without controlsOnly:true is refused with no DB write.
      const buttonOnly = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({
            space: "new",
            create: "Studio desk",
            ops: [
              { op: "add", into: "home", part: { id: "inv", type: "slot", slot: "newInvoice" } },
            ],
          }),
        ),
      );
      assert.isFalse(buttonOnly.ok);
      if (!buttonOnly.ok)
        assert.isTrue(buttonOnly.errors.some((one) => one.allowed?.includes("controlsOnly:true")));
      assert.isEmpty(yield* sql`SELECT 1 FROM avalon_space_shapes WHERE org_id = ${orgId}`);

      // Same button-only page succeeds with controlsOnly:true and persists optional icon.
      const allowedButtons = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({
            space: "new",
            create: "Studio desk",
            icon: "wrench",
            controlsOnly: true,
            ops: [
              { op: "add", into: "home", part: { id: "inv", type: "slot", slot: "newInvoice" } },
            ],
          }),
        ),
      );
      assert.isTrue(allowedButtons.ok);
      if (!allowedButtons.ok || !allowedButtons.space) return;
      assert.strictEqual(
        (yield* SpaceTools.read(scope, { space: allowedButtons.space })).definition.icon,
        "wrench",
      );

      // Bad work Space (commands before list, unrelated add, id-like title) is refused atomically.
      const badWork = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({
            space: "new",
            create: "Proof studio",
            icon: "stamp",
            ops: [
              {
                op: "add",
                into: "home",
                part: {
                  id: "bar",
                  type: "container",
                  direction: "row",
                  blocks: [
                    { id: "add-inv", type: "slot", slot: "newInvoice" },
                    { id: "add-task", type: "slot", slot: "newTask" },
                  ],
                },
              },
              {
                op: "add",
                into: "home",
                part: {
                  id: "proof-list",
                  type: "list",
                  title: "proof_tasks",
                  source: { list: "work" },
                  columns: ["title", "state"],
                  layout: "rows",
                },
              },
            ],
          }),
        ),
      );
      assert.isFalse(badWork.ok);
      if (!badWork.ok) {
        assert.isTrue(badWork.errors.some((one) => one.part === "bar"));
        assert.isTrue(badWork.errors.some((one) => one.part === "add-inv"));
        assert.isTrue(badWork.errors.some((one) => one.part === "proof-list"));
      }
      const savedIds = yield* sql<{
        id: string;
      }>`SELECT DISTINCT space_id AS id FROM avalon_space_shapes WHERE org_id = ${orgId}`;
      assert.deepStrictEqual(
        savedIds.map((one) => one.id),
        [allowedButtons.space],
      );

      // Fixed Space (figures and work first, related main add, human-readable titles, icon) saves cleanly.
      const goodWork = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({
            space: "new",
            create: "Proof studio",
            icon: "stamp",
            ops: [
              {
                op: "add",
                into: "home",
                part: {
                  id: "open-count",
                  type: "figure",
                  title: "Open proofs",
                  source: { list: "work" },
                  agg: { op: "count" },
                },
              },
              {
                op: "add",
                into: "home",
                part: {
                  id: "proof-list",
                  type: "list",
                  title: "Proofs",
                  source: { list: "work" },
                  columns: ["title", "state"],
                  layout: "rows",
                },
              },
              {
                op: "add",
                into: "home",
                part: { id: "add-task", type: "slot", slot: "newTask" },
              },
            ],
          }),
        ),
      );
      assert.isTrue(goodWork.ok);
      if (!goodWork.ok || !goodWork.space) return;
      const proofSpace = goodWork.space;
      const readGood = yield* SpaceTools.read(scope, { space: proofSpace });
      assert.strictEqual(readGood.definition.icon, "stamp");

      // Adding an unrelated add to an existing Space is refused and does not bump rev.
      const badAdd = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({
            space: proofSpace,
            rev: readGood.rev,
            ops: [
              { op: "add", into: "home", part: { id: "extra", type: "slot", slot: "newInvoice" } },
            ],
          }),
        ),
      );
      assert.isFalse(badAdd.ok);
      assert.strictEqual((yield* SpaceTools.read(scope, { space: proofSpace })).rev, readGood.rev);

      // Setting icon outside create/rebuild is refused; blank rebuild updates icon or keeps it when omitted.
      assert.strictEqual(
        yield* refused(
          SpaceTools.shape(
            scope,
            decodeShape({
              space: proofSpace,
              rev: readGood.rev,
              icon: "flag",
              ops: [{ op: "name", name: "Proofs" }],
            }),
          ),
        ),
        "invalid_state",
      );
      const rebuiltWithIcon = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({
            space: proofSpace,
            rev: readGood.rev,
            blank: true,
            icon: "flag",
            ops: [
              {
                op: "add",
                into: "home",
                part: { id: "queue", type: "slot", slot: "taskQueue", title: "Task queue" },
              },
            ],
          }),
        ),
      );
      assert.isTrue(rebuiltWithIcon.ok);
      assert.strictEqual(
        (yield* SpaceTools.read(scope, { space: proofSpace })).definition.icon,
        "flag",
      );
      const rebuiltKeepIcon = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({
            space: proofSpace,
            rev: rebuiltWithIcon.rev,
            blank: true,
            ops: [
              {
                op: "add",
                into: "home",
                part: { id: "queue", type: "slot", slot: "taskQueue", title: "Task queue" },
              },
            ],
          }),
        ),
      );
      assert.isTrue(rebuiltKeepIcon.ok);
      assert.strictEqual(
        (yield* SpaceTools.read(scope, { space: proofSpace })).definition.icon,
        "flag",
      );

      // Team-layout duplicate-list refusal leaves rev unchanged, and applying its returned fix succeeds.
      const dealCreated = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({
            space: "new",
            team: true,
            create: "Deal desk",
            ops: [
              {
                op: "add",
                into: "home",
                part: {
                  id: "deal-rows",
                  type: "list",
                  title: "Active deals",
                  source: { list: "deals", sort: { field: "expected", dir: "asc" } },
                  columns: ["title", "stage", "value"],
                  layout: "rows",
                  views: ["rows", "table"],
                },
              },
              { op: "add", into: "home", part: { id: "add-deal", type: "slot", slot: "newDeal" } },
            ],
          }),
        ),
      );
      assert.isTrue(dealCreated.ok);
      if (!dealCreated.ok || !dealCreated.space) return;
      const teamTarget = { space: dealCreated.space, team: true as const };
      const teamRev0 = (yield* SpaceTools.read(scope, teamTarget)).rev;
      const dupList = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({
            ...teamTarget,
            rev: teamRev0,
            ops: [
              {
                op: "add",
                into: "home",
                part: {
                  id: "deal-board",
                  type: "list",
                  title: "Deals board",
                  source: { list: "deals", sort: { field: "title", dir: "desc" } },
                  columns: ["title", "stage"],
                  layout: "board",
                  groupBy: "stage",
                },
              },
            ],
          }),
        ),
      );
      assert.isFalse(dupList.ok);
      if (dupList.ok) return;
      assert.strictEqual(dupList.errors[0]?.part, "deal-board");
      assert.deepStrictEqual(dupList.errors[0]?.fix, {
        op: "set",
        part: "deal-rows",
        props: { views: ["rows", "table", "board"] },
      });
      assert.strictEqual((yield* SpaceTools.read(scope, teamTarget)).rev, teamRev0);
      const fixedViews = decodeResult(
        yield* SpaceTools.shape(
          scope,
          yield* readShapeFix({ ...teamTarget, rev: teamRev0, ops: [dupList.errors[0]!.fix] }),
        ),
      );
      assert.isTrue(fixedViews.ok);
      if (!fixedViews.ok) return;

      const sideBypass = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({
            ...teamTarget,
            rev: fixedViews.rev,
            ops: [
              { op: "set", part: "add-deal", props: { column: "side" } },
              { op: "move", part: "add-deal", into: "home", after: "start" },
            ],
          }),
        ),
      );
      assert.isFalse(sideBypass.ok);
      if (!sideBypass.ok) assert.isTrue(sideBypass.errors.some((one) => one.part === "add-deal"));
      assert.strictEqual((yield* SpaceTools.read(scope, teamTarget)).rev, fixedViews.rev);

      const editProspects = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({
            space: "prospects",
            ops: [{ op: "set", part: "pipeline", props: { layout: "rows", groupBy: null } }],
          }),
        ),
      );
      assert.isTrue(editProspects.ok);
      if (!editProspects.ok) return;
      const restored = decodeResult(
        yield* SpaceTools.shape(
          scope,
          decodeShape({ space: "prospects", rev: editProspects.rev, restore: 0 }),
        ),
      );
      assert.isTrue(restored.ok);

      // controlsOnly without create/blank/ops or icon from a non-Chief lead is refused.
      assert.strictEqual(
        yield* refused(
          SpaceTools.shape(
            scope,
            decodeShape({
              space: proofSpace,
              rev: rebuiltKeepIcon.rev,
              undo: true,
              controlsOnly: true,
            }),
          ),
        ),
        "invalid_state",
      );
      yield* sql`UPDATE avalon_leads SET domain = 'general' WHERE agent_id = ${lead}`;
      assert.strictEqual(
        yield* refused(
          SpaceTools.shape(scope, decodeShape({ space: proofSpace, controlsOnly: true, ops: [] })),
        ),
        "not_allowed",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "agent sort changes keep the existing filter and say so, while explicit clears and screen edits remove it",
  () =>
    Effect.gen(function* () {
      yield* seed;
      yield* Clients.createParty([owner], {
        orgId,
        name: "Invented Cedar Co",
        clientRequestId: "cedar-client",
        prospect: false,
      });

      const sorted = yield* SpaceTools.shape(scope, {
        space,
        rev: 0,
        why: "Sort prospects by name",
        ops: [
          {
            op: "set",
            part: "prospects",
            props: { source: { list: "clients", sort: { field: "title", dir: "asc" } } },
          },
        ],
      });
      if (!sorted.ok) return assert.fail("Expected sort update to succeed");
      assert.include(sorted.receipt, "kept prospects filter");
      const afterSort = yield* SpaceTools.read(scope, { space, behind: "prospects" });
      const prospectsAfterSort = avalonSpaceBlocks(afterSort.definition).find(
        (part) => part.id === "prospects",
      );
      assert.deepStrictEqual(
        prospectsAfterSort && "source" in prospectsAfterSort ? prospectsAfterSort.source : null,
        {
          list: "clients",
          where: [{ field: "kind", op: "is", value: "prospect" }],
          sort: { field: "title", dir: "asc" },
        },
      );
      assert.isFalse(afterSort.behind?.some((row) => row.title === "Invented Cedar Co"));

      // Omitting both where and sort on the same list reports what was kept even on No change.
      const unchanged = yield* SpaceTools.shape(scope, {
        space,
        rev: sorted.rev,
        ops: [{ op: "set", part: "prospects", props: { source: { list: "clients" } } }],
      });
      if (!unchanged.ok) return assert.fail("Expected no-op source edit to succeed");
      assert.strictEqual(unchanged.rev, sorted.rev);
      assert.include(unchanged.receipt, "No change");
      assert.include(unchanged.receipt, "kept prospects filter and sort");

      // Explicit where: null clears the filter and returns regular clients too.
      const cleared = yield* SpaceTools.shape(scope, {
        space,
        rev: sorted.rev,
        ops: [
          {
            op: "set",
            part: "prospects",
            props: {
              source: { list: "clients", where: null, sort: { field: "title", dir: "asc" } },
            },
          },
        ],
      });
      if (!cleared.ok) return assert.fail("Expected explicit filter clear to succeed");
      assert.notInclude(cleared.receipt, "kept");
      const afterClear = yield* SpaceTools.read(scope, { space, behind: "prospects" });
      assert.isTrue(afterClear.behind?.some((row) => row.title === "Invented Cedar Co"));

      // Switching to a different list replaces source whole without carrying old sort/where.
      const switched = yield* SpaceTools.shape(scope, {
        space,
        rev: cleared.rev,
        ops: [
          {
            op: "set",
            part: "prospects",
            props: { source: { list: "deals" }, columns: ["title"] },
          },
        ],
      });
      if (!switched.ok) return assert.fail("Expected list switch to succeed");
      assert.notInclude(switched.receipt, "kept");
      const afterSwitch = yield* SpaceTools.read(scope, { space });
      const switchedPart = avalonSpaceBlocks(afterSwitch.definition).find(
        (part) => part.id === "prospects",
      );
      assert.deepStrictEqual(
        switchedPart && "source" in switchedPart ? switchedPart.source : null,
        { list: "deals" },
      );

      // Screen edits keep whole-source replacement when omitting where.
      const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
      if (isChatError(caller)) return assert.fail("Expected owner caller");
      const reset = yield* AvalonSpaces.shape(caller, {
        orgId,
        space,
        rev: switched.rev,
        restore: 0,
      });
      if (!reset.ok) return assert.fail("Expected restore to succeed");
      const screen = yield* AvalonSpaces.shape(caller, {
        orgId,
        space,
        rev: reset.rev,
        ops: [
          {
            op: "set",
            part: "prospects",
            props: { source: { list: "clients", sort: { field: "title", dir: "asc" } } },
          },
        ],
      });
      if (!screen.ok) return assert.fail("Expected screen edit to succeed");
      assert.notInclude(screen.receipt, "kept");
      const afterScreen = yield* SpaceTools.read(scope, { space, behind: "prospects" });
      assert.isTrue(afterScreen.behind?.some((row) => row.title === "Invented Cedar Co"));
    }).pipe(Effect.provide(layer)),
);

it.effect("space_read lists open Spaces when space is omitted, respecting visibility", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* chiefRequest;
    const mine = yield* createDesk();
    if (!mine.ok || !mine.space) return assert.fail("Expected personal Space");
    const archived = yield* SpaceTools.shape(
      scope,
      decodeShape({ ...cashDesk, create: "Archived desk" }),
    );
    if (!archived.ok || !archived.space) return assert.fail("Expected archived Space");
    const caller = AvalonSpaces.personCaller([owner], orgId, "avalon.spaces.shape");
    if (isChatError(caller)) return yield* caller;
    yield* AvalonSpaces.shape(caller, {
      orgId,
      space: archived.space,
      rev: archived.rev,
      archive: true,
    });

    const ownerListed = yield* SpaceTools.read(scope, {});
    const ownerIds = ownerListed.spaces.map((s) => s.id);
    assert.include(ownerIds, "tasks");
    assert.include(ownerIds, "money");
    assert.include(ownerIds, mine.space);
    assert.notInclude(ownerIds, archived.space);
    assert.strictEqual(ownerListed.spaces.find((s) => s.id === mine.space)?.name, "Cash desk");

    // Passing space-specific flags without space is refused.
    assert.strictEqual(
      yield* refused(SpaceTools.read(scope, { behind: "entries" })),
      "invalid_state",
    );

    // Zoya has Clients on (sees tasks/clients/prospects, not money or owner's personal Space).
    yield* ownChatOf(zoya);
    const zoyaIds = (yield* SpaceTools.read(scope, {})).spaces.map((s) => s.id);
    assert.include(zoyaIds, "tasks");
    assert.include(zoyaIds, "clients");
    assert.notInclude(zoyaIds, "money");
    assert.notInclude(zoyaIds, mine.space);

    // Dev has no Clients or Money places: sees neither those Spaces nor the owner's personal Space.
    yield* ownChatOf(dev);
    const devIds = (yield* SpaceTools.read(scope, {})).spaces.map((s) => s.id);
    assert.include(devIds, "tasks");
    assert.notInclude(devIds, "money");
    assert.notInclude(devIds, "clients");
    assert.notInclude(devIds, "prospects");
    assert.notInclude(devIds, mine.space);
  }).pipe(Effect.provide(layer)),
);
