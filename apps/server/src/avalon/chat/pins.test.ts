// oxlint-disable effecttsgo/node-builtin-import -- the guard reads TypeScript files outside an Effect.
import { assert, it } from "@effect/vitest";
import {
  AVALON_SCOPE_COMPANY,
  AVALON_SCOPE_OWNERS,
  AvalonAgentId,
  AvalonPersonId,
  AvalonRecordId,
  avalonDeptScopeId,
  avalonPrivateScopeId,
  avalonProjectScopeId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Tracer from "effect/Tracer";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import { undoBatch } from "../work/importUndo.ts";
import { teamVisible } from "../work/teamView.ts";
import * as OwnerClients from "../work/ownerClients.ts";
import * as Chat from "./layer.ts";
import { AvalonIdentity } from "./AvalonIdentity.ts";
import { AvalonChatRepository } from "./AvalonChatRepository.ts";
import { AvalonChatService } from "./AvalonChatService.ts";
import { AvalonGroups } from "./AvalonGroups.ts";
import { AvalonChatPins } from "./pins.ts";
import { environment } from "./TaskCard.testkit.ts";

const layer = Chat.layerWithWork.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(environment),
);
const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { owner: rhea } = yield* AvalonIdentity;
  const { orgId } = rhea;
  const repo = yield* AvalonChatRepository;
  const groups = yield* AvalonGroups;
  const chats = yield* AvalonChatService;
  const records = yield* AvalonRecords.AvalonRecords;
  const pins = yield* AvalonChatPins;
  const createdAt = "2026-11-01T00:00:00.000Z";
  const member = Effect.fn("AvalonPins.testMember")(function* (
    displayName: string,
    access: "co_owner" | "member",
  ) {
    const handle = displayName.toLowerCase();
    const personId = AvalonPersonId.make(`avalon-person-${handle}`);
    yield* repo.insertPerson({
      orgId,
      personId,
      handle,
      displayName,
      githubLogin: null,
      createdAt,
    });
    yield* sql`UPDATE avalon_people SET access = ${access} WHERE person_id = ${personId}`;
    yield* scopesNamed(orgId);
    return { ...rhea, personId };
  });
  const meera = yield* member("Meera", "co_owner");
  const zoya = yield* member("Zoya", "member");
  const agentId = AvalonAgentId.make("avalon-agent-logistics");
  yield* repo.insertAgent({
    orgId,
    agentId,
    ownerPersonId: rhea.personId,
    displayName: "Logistics lead",
    role: "lead",
    createdAt,
  });
  const direct = yield* chats.createDirect(rhea, { orgId, agentId });
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
      worker_projects_json, owner_chat_id)
      VALUES (${agentId}, ${orgId}, 'Logistics lead', 0, '{}', '[]', ${direct.chatId})`;
  const group = yield* groups.create([rhea], {
    orgId,
    title: "Tidewater Freight",
    agentIds: [agentId],
    personIds: [meera.personId],
  });
  const input = { orgId, chatId: group.chatId };
  const create = Effect.fn("AvalonPins.testRecord")(function* (
    item: Parameters<typeof records.create>[2],
  ) {
    return (yield* records.create(orgId, { actor: { _tag: "system" }, via: "import" }, item)).row;
  });
  const project = yield* create({
    list: "projects",
    title: "Juniper Cold Chain handover 73451",
    owner: { _tag: "person", personId: rhea.personId },
    originKey: "import:pin-redaction:project:juniper-handover",
  });
  const addZoya = groups.addMember([rhea], {
    ...input,
    principal: { _tag: "person", personId: zoya.personId },
  });
  const task = (originKey: string) =>
    create({
      list: "work",
      title: "Check the cold room",
      owner: { _tag: "person", personId: rhea.personId },
      originKey,
    });
  return { sql, rhea, meera, zoya, chats, pins, input, project, addZoya, task, create };
});

it.effect("an entry and a chat are in their scope as they are made, with no later pass", () =>
  Effect.gen(function* () {
    const { sql, rhea, zoya, input, project, task, create, addZoya } = yield* setup;
    const { orgId } = input;
    const kept = yield* task("avalon-scope-kept");
    const shared = yield* create({
      list: "work",
      title: "Sweep the loading bay",
      owner: { _tag: "person", personId: rhea.personId },
      originKey: "avalon-scope-shared",
      team: true,
    });
    const inProject = yield* create({
      list: "work",
      title: "Label the cold-chain crates",
      owner: { _tag: "person", personId: rhea.personId },
      originKey: "avalon-scope-project-task",
      projectId: project.recordId,
    });
    const client = yield* create({
      list: "clients",
      title: "Juniper Cold Chain",
      owner: { _tag: "person", personId: rhea.personId },
      originKey: "avalon-scope-client",
    });
    const projectScope = avalonProjectScopeId(AvalonRecordId.make(project.recordId));
    const scopes = new Map(
      (yield* sql<{ id: string; scope: string | null }>`SELECT record_id AS id, scope_id AS scope
        FROM avalon_records WHERE org_id = ${orgId}`).map((row) => [row.id, row.scope]),
    );
    assert.deepStrictEqual(
      [kept, shared, inProject, client, project].map((row) => scopes.get(row.recordId)),
      [
        AVALON_SCOPE_OWNERS,
        AVALON_SCOPE_COMPANY,
        projectScope,
        avalonDeptScopeId("sales"),
        projectScope,
      ],
    );
    // A project is a scope from its first write: its lead runs it.
    assert.deepStrictEqual(
      yield* sql`SELECT person_id AS person, derived_role AS role FROM avalon_scope_members
        WHERE org_id = ${orgId} AND scope_id = ${projectScope}
          AND person_id = ${rhea.personId}`,
      [{ person: rhea.personId, role: "admin" }],
    );
    // One person's chat with an agent is theirs alone; a group is the owners' until moved.
    assert.deepStrictEqual(
      yield* sql`SELECT kind, scope_id AS scope FROM avalon_chats WHERE org_id = ${orgId}
        ORDER BY kind`,
      [
        { kind: "direct", scope: avalonPrivateScopeId(rhea.personId) },
        { kind: "team_group", scope: AVALON_SCOPE_OWNERS },
      ],
    );
    // What the team shares is Zoya's to read at once, and nothing else is.
    yield* addZoya;
    assert.deepStrictEqual(
      [
        ...(yield* teamVisible(
          orgId,
          zoya.personId,
          [kept, shared, inProject, client].map((row) => row.recordId),
        )),
      ],
      [shared.recordId],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("reads any number of pins in the same number of statements", () =>
  Effect.gen(function* () {
    const { sql, rhea, zoya, pins, input, task, addZoya } = yield* setup;
    yield* addZoya;
    const statementsOf = Effect.fn("test.statementsOf")(function* (
      who: Parameters<typeof pins.list>[0],
    ) {
      let count = 0;
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options);
          const end = span.end.bind(span);
          span.end = (endTime, exit) => {
            end(endTime, exit);
            if (typeof span.attributes.get("db.query.text") === "string") count += 1;
          };
          return span;
        },
      });
      const read = yield* pins.list(who, input).pipe(Effect.withTracer(tracer));
      return { count, pins: read.pins.length };
    });
    const pinNew = Effect.fn("test.pinNew")(function* (from: number, to: number) {
      for (let at = from; at < to; at += 1) {
        const row = yield* task(`import:pin-count:${at}`);
        yield* sql`INSERT INTO avalon_chat_pins (org_id, chat_id, record_id, pinned_by_person_id,
            pinned_at, pin_id)
          VALUES (${input.orgId}, ${input.chatId}, ${row.recordId}, ${rhea.personId}, ${at},
            ${`pin-count-${at}`})`;
      }
    });
    yield* pinNew(0, 3);
    const few = { owner: yield* statementsOf([rhea]), member: yield* statementsOf([zoya]) };
    yield* pinNew(3, 200);
    const many = { owner: yield* statementsOf([rhea]), member: yield* statementsOf([zoya]) };
    assert.strictEqual(many.owner.pins, 200);
    assert.strictEqual(many.member.pins, 200);
    assert.strictEqual(many.owner.count, few.owner.count);
    assert.strictEqual(many.member.count, few.member.count);
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses a project a group member cannot open", () =>
  Effect.gen(function* () {
    const { rhea, pins, input, project, addZoya } = yield* setup;
    yield* addZoya;
    const refusal = yield* Effect.flip(pins.pin([rhea], { ...input, key: project.key }));
    assert.strictEqual(
      refusal.message,
      "Not everyone in this chat can see this, so it can't be pinned here.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("withholds private source bytes after a demotion, a join, and hard deletion", () =>
  Effect.gen(function* () {
    const { sql, rhea, meera, zoya, pins, input, project, addZoya, create } = yield* setup;
    const {
      pins: [pinned],
    } = yield* pins.pin([meera], { ...input, key: project.key });
    if (pinned?._tag !== "project") return assert.fail("Expected a project pin");
    assert.strictEqual((yield* pins.list([meera], input)).pins[0]?._tag, "project");
    const open = yield* create({
      list: "work",
      title: "Check the cold room",
      owner: { _tag: "person", personId: zoya.personId },
      originKey: "import:pin-redaction:task:cold-room",
    });
    const {
      pins: [visible],
    } = yield* pins.pin([meera], { ...input, key: open.key });
    if (visible?._tag !== "task") return assert.fail("Expected a task pin");
    yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${meera.personId}`;
    yield* scopesNamed(input.orgId);
    const hidden = { _tag: "hidden", pinId: pinned.pinId } as const;
    const demoted = yield* pins.list([meera], input);
    assert.deepStrictEqual(demoted.pins, [{ _tag: "hidden", pinId: visible.pinId }, hidden]);
    const bytes = JSON.stringify(demoted);
    for (const secret of [project.title, "Juniper Cold Chain", "73451", project.key])
      assert.notInclude(bytes, secret);
    assert.deepInclude((yield* pins.list([rhea], input)).pins, pinned);
    yield* addZoya;
    assert.deepStrictEqual((yield* pins.list([zoya], input)).pins, [visible, hidden]);
    const attempt = yield* Effect.flip(pins.pin([zoya], { ...input, key: project.key }));
    assert.strictEqual(attempt.reason, "not_allowed");

    yield* undoBatch(input.orgId, rhea.personId, "pin-redaction", {
      apply: true,
      includeChanged: false,
    });

    const goneTask = { _tag: "gone", pinId: visible.pinId } as const;
    const goneProject = { _tag: "gone", pinId: pinned.pinId } as const;
    const goneBytes = JSON.stringify(yield* pins.list([zoya], input));
    assert.notInclude(goneBytes, "pinnedBy");
    assert.notInclude(goneBytes, "pinnedAt");
    assert.deepStrictEqual(JSON.parse(goneBytes), { pins: [goneTask, goneProject] });
    for (const reader of [rhea, meera]) {
      assert.deepStrictEqual((yield* pins.list([reader], input)).pins, [
        { ...goneTask, pinnedBy: visible.pinnedBy, pinnedAt: visible.pinnedAt },
        { ...goneProject, pinnedBy: pinned.pinnedBy, pinnedAt: pinned.pinnedAt },
      ]);
    }
    assert.deepStrictEqual((yield* pins.unpin([zoya], { ...input, pinId: pinned.pinId })).pins, [
      goneTask,
    ]);
  }).pipe(Effect.provide(layer)),
);

it.effect("counts only a viewer's own project tasks and recalculates after a Work change", () =>
  Effect.gen(function* () {
    const { sql, rhea, zoya, pins, input, project, addZoya, create } = yield* setup;
    yield* sql`UPDATE avalon_records SET fields_json = ${JSON.stringify({
      members: [`person:${zoya.personId}`],
    })} WHERE record_id = ${project.recordId}`;
    yield* scopesNamed(input.orgId);
    const owner = { _tag: "person" as const, personId: rhea.personId };
    const open = yield* create({
      list: "work",
      title: "Open the cold room",
      owner,
      originKey: "avalon-task-open-cold-room",
      projectId: project.recordId,
    });
    yield* create({
      list: "work",
      title: "Count the backup inventory",
      owner,
      originKey: "avalon-task-inventory",
      projectId: project.recordId,
      sensitive: true,
      state: "done",
    });
    yield* addZoya;
    const {
      pins: [pinned],
    } = yield* pins.pin([rhea], { ...input, key: project.key });
    assert.include(pinned, { _tag: "project", done: 1, total: 2 });
    assert.include((yield* pins.list([zoya], input)).pins[0], {
      _tag: "project",
      done: 0,
      total: 1,
    });
    yield* sql`UPDATE avalon_records SET state = 'done' WHERE record_id = ${open.recordId}`;
    assert.include((yield* pins.list([zoya], input)).pins[0], {
      _tag: "project",
      done: 1,
      total: 1,
    });
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps a dropped task shown and an undone import gone", () =>
  Effect.gen(function* () {
    const { sql, rhea, pins, input, task } = yield* setup;
    const dropped = yield* task("avalon-task-drop");
    const imported = yield* task("import:juniper:avalon-task-check");
    yield* pins.pin([rhea], { ...input, key: dropped.key });
    const {
      pins: [added],
    } = yield* pins.pin([rhea], { ...input, key: imported.key });
    if (added?._tag !== "task") return assert.fail("Expected a task pin");
    yield* sql`UPDATE avalon_records SET state = 'dropped' WHERE record_id = ${dropped.recordId}`;
    yield* undoBatch(input.orgId, rhea.personId, "juniper", { apply: true, includeChanged: false });
    const read = (yield* pins.list([rhea], input)).pins;
    assert.deepInclude(read, {
      _tag: "gone",
      pinId: added.pinId,
      pinnedAt: added.pinnedAt,
      pinnedBy: added.pinnedBy,
    });
    const one = read.find((pin) => pin._tag === "task");
    assert.strictEqual(one?.state, "dropped");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "deduplicates, keeps any number of, removes and clears pins, while refusing a guest's writes",
  () =>
    Effect.gen(function* () {
      const { sql, rhea, meera, chats, pins, input, task } = yield* setup;
      const [a, b, c, d] = yield* Effect.forEach(["a", "b", "c", "d"], (id) =>
        task(`avalon-task-${id}`),
      );
      const {
        pins: [first],
      } = yield* pins.pin([rhea], { ...input, key: a!.key });
      assert.isDefined(first);
      yield* pins.pin([rhea], { ...input, key: b!.key });
      yield* pins.pin([rhea], { ...input, key: c!.key });
      const repeat = yield* pins.pin([rhea], { ...input, key: a!.key });
      assert.deepInclude(repeat.pins, first);
      assert.lengthOf(repeat.pins, 3);
      // A fourth pin, past the three once refused, is kept beside them.
      const fourth = yield* pins.pin([rhea], { ...input, key: d!.key });
      assert.lengthOf(fourth.pins, 4);
      yield* sql`UPDATE avalon_chat_members SET role = 'guest'
      WHERE chat_id = ${input.chatId} AND person_id = ${meera.personId}`;
      assert.strictEqual(
        (yield* Effect.flip(pins.pin([meera], { ...input, key: a!.key }))).reason,
        "not_allowed",
      );
      assert.strictEqual(
        (yield* Effect.flip(pins.unpin([meera], { ...input, pinId: first.pinId }))).reason,
        "not_allowed",
      );
      yield* sql`UPDATE avalon_chat_members SET role = 'member'
      WHERE chat_id = ${input.chatId} AND person_id = ${meera.personId}`;
      assert.lengthOf((yield* pins.unpin([meera], { ...input, pinId: first.pinId })).pins, 3);
      yield* chats.clear([rhea], { ...input, preview: true });
      assert.lengthOf((yield* pins.list([rhea], input)).pins, 3);
      yield* chats.clear([rhea], input);
      assert.deepStrictEqual((yield* pins.list([rhea], input)).pins, []);
    }).pipe(Effect.provide(layer)),
);

it.effect("refuses Money goals and Money-shaped targets", () =>
  Effect.gen(function* () {
    const { rhea, pins, input, create } = yield* setup;
    for (const measure of ["revenue_received", "manual"]) {
      const goal = yield* create({
        list: "goals",
        title:
          measure === "manual"
            ? "Juniper Cold Chain manually tracked revenue"
            : "Juniper Cold Chain revenue",
        owner: { _tag: "person", personId: rhea.personId },
        originKey: `avalon-goal-${measure}`,
        fields: { measure, target: { minor: 73451, currency: "INR" } },
      });
      assert.strictEqual(
        (yield* Effect.flip(pins.pin([rhea], { ...input, key: goal.key }))).reason,
        "not_allowed",
      );
    }
  }).pipe(Effect.provide(layer)),
);

it("keeps access to live pins in the chat RPC wiring", () => {
  const avalon = NodePath.resolve(import.meta.dirname, "..");
  const allowed = new Set([
    "chat/pins.ts",
    "chat/rpcHandlers.ts",
    "chat/layer.ts",
    "AvalonServer.ts",
  ]);
  const access =
    /\bAvalonChatPins\b|\bchat(?:Pins?|Unpin)\b|\bavalon\.chat\.(?:pins?|unpin)\b|["'`](?:\.\/|[^"'\r\n`]*chat\/)pins(?:\.[jt]s)?["'`]/;
  const reached = NodeFS.readdirSync(avalon, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !/\.(?:test|spec|testkit)\.[^.]+$/.test(entry.name))
    .map((entry) =>
      NodePath.relative(avalon, NodePath.join(entry.parentPath, entry.name))
        .split(NodePath.sep)
        .join("/"),
    )
    .filter((path) => !allowed.has(path))
    .filter((path) => access.test(NodeFS.readFileSync(NodePath.join(avalon, path), "utf8")));
  assert.deepStrictEqual(reached, []);
});

it.effect("admits and reads a source only through its own screen's gates, as they change", () =>
  Effect.gen(function* () {
    const { sql, rhea, zoya, pins, input, project, addZoya, create } = yield* setup;
    yield* addZoya;
    const shown = () =>
      pins.list([zoya], input).pipe(Effect.map(({ pins }) => pins.map((pin) => pin._tag)));
    const members = (people: ReadonlyArray<string>) =>
      sql`UPDATE avalon_records SET fields_json = ${JSON.stringify({ members: people })}
        WHERE record_id = ${project.recordId}`.pipe(Effect.andThen(scopesNamed(input.orgId)));
    yield* members([`person:${zoya.personId}`]);
    yield* pins.pin([rhea], { ...input, key: project.key });
    assert.deepStrictEqual(yield* shown(), ["project"]);
    // A Clients place alone opens no project page, so it opens no pin of one either.
    yield* sql`UPDATE avalon_people SET sees_clients = 1 WHERE person_id = ${zoya.personId}`;
    yield* members([]);
    assert.deepStrictEqual(yield* shown(), ["hidden"]);
    const zoyas = { _tag: "person" as const, personId: zoya.personId };
    const open = yield* create({
      list: "work",
      title: "Open the cold room",
      owner: zoyas,
      originKey: "avalon-task-cold-room-open",
    });
    const secret = yield* create({
      list: "work",
      title: "Count the backup inventory",
      owner: { _tag: "person", personId: rhea.personId },
      originKey: "avalon-task-secret",
      sensitive: true,
    });
    assert.strictEqual(
      (yield* Effect.flip(pins.pin([rhea], { ...input, key: secret.key }))).reason,
      "not_allowed",
    );
    yield* pins.pin([rhea], { ...input, key: open.key });
    assert.deepStrictEqual(yield* shown(), ["task", "hidden"]);
    yield* sql`UPDATE avalon_records SET owner_id = ${rhea.personId}, sensitive = 1
      WHERE record_id = ${open.recordId}`;
    assert.deepStrictEqual(yield* shown(), ["hidden", "hidden"]);
    assert.deepStrictEqual(
      (yield* pins.list([rhea], input)).pins.map((pin) => pin._tag),
      ["task", "project"],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("shows a pinned project to exactly the people its own page opens for", () =>
  Effect.gen(function* () {
    const { sql, rhea, zoya, pins, input, project, addZoya } = yield* setup;
    yield* addZoya;
    const state = (one: {
      readonly inIt: boolean;
      readonly clients: boolean;
      readonly made: boolean;
      readonly sensitive: boolean;
    }) =>
      Effect.gen(function* () {
        yield* sql`UPDATE avalon_people SET sees_clients = ${one.clients ? 1 : 0}
          WHERE person_id = ${zoya.personId}`;
        yield* sql`UPDATE avalon_records SET sensitive = ${one.sensitive ? 1 : 0},
            fields_json = ${JSON.stringify({ members: one.inIt ? [`person:${zoya.personId}`] : [] })},
            created_by_kind = 'person',
            created_by_id = ${one.made ? zoya.personId : rhea.personId}
          WHERE record_id = ${project.recordId}`;
        yield* scopesNamed(input.orgId);
      });
    yield* state({ inIt: true, clients: false, made: false, sensitive: false });
    yield* pins.pin([rhea], { ...input, key: project.key });
    const outcomes: Array<boolean> = [];
    for (const inIt of [false, true])
      for (const clients of [false, true])
        for (const made of [false, true])
          for (const sensitive of [false, true]) {
            const one = { inIt, clients, made, sensitive };
            yield* state(one);
            const page = yield* Effect.exit(
              OwnerClients.project([zoya], { orgId: input.orgId, key: project.key }),
            );
            const [pin] = (yield* pins.list([zoya], input)).pins;
            assert.strictEqual(
              pin?._tag === "project",
              page._tag === "Success",
              JSON.stringify(one),
            );
            outcomes.push(page._tag === "Success");
          }
    assert.isTrue(outcomes.includes(true) && outcomes.includes(false));
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps a pin to its chat and out of archived groups", () =>
  Effect.gen(function* () {
    const { sql, rhea, meera, zoya, pins, input, addZoya, create } = yield* setup;
    yield* addZoya;
    const one = yield* create({
      list: "work",
      title: "Check the cold room",
      owner: { _tag: "person", personId: zoya.personId },
      originKey: "avalon-task-cold-room-one",
    });
    const {
      pins: [pinned],
    } = yield* pins.pin([rhea], { ...input, key: one.key });
    assert.isDefined(pinned);
    const other = yield* (yield* AvalonGroups).create([rhea], {
      orgId: input.orgId,
      title: "Juniper Cold Chain",
      agentIds: [],
      personIds: [meera.personId],
    });
    const elsewhere = { orgId: input.orgId, chatId: other.chatId };
    assert.deepStrictEqual(
      (yield* pins.unpin([rhea], { ...elsewhere, pinId: pinned.pinId })).pins,
      [],
    );
    assert.lengthOf((yield* pins.list([rhea], input)).pins, 1);
    yield* sql`UPDATE avalon_chats SET archived_at = 1 WHERE chat_id = ${input.chatId}`;
    for (const who of [rhea, zoya])
      assert.strictEqual((yield* Effect.flip(pins.list([who], input))).reason, "not_found");
    assert.strictEqual(
      (yield* Effect.flip(pins.unpin([rhea], { ...input, pinId: pinned.pinId }))).reason,
      "not_found",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("counts a milestone's steps by each reader's own tasks", () =>
  Effect.gen(function* () {
    const { sql, rhea, zoya, pins, input, project, addZoya, create } = yield* setup;
    const owner = { _tag: "person" as const, personId: rhea.personId };
    yield* sql`UPDATE avalon_records SET fields_json = ${JSON.stringify({
      members: [`person:${zoya.personId}`],
    })} WHERE record_id = ${project.recordId}`;
    yield* scopesNamed(input.orgId);
    const milestone = yield* create({
      list: "milestones",
      title: "Cold room ready",
      owner,
      originKey: "avalon-milestone-cold-room",
      projectId: project.recordId,
    });
    for (const [originKey, sensitive] of [
      ["avalon-task-milestone-open", false],
      ["avalon-task-milestone-secret", true],
    ] as const) {
      const linked = yield* create({
        list: "work",
        title: "Check the cold room",
        owner,
        originKey,
        sensitive,
        projectId: project.recordId,
      });
      yield* sql`UPDATE avalon_records SET fields_json = ${JSON.stringify({ milestone: milestone.key })}
        WHERE record_id = ${linked.recordId}`;
    }
    yield* addZoya;
    const {
      pins: [pinned],
    } = yield* pins.pin([rhea], { ...input, key: milestone.key });
    assert.deepInclude(pinned, { _tag: "task", steps: { done: 0, total: 2 } });
    assert.deepInclude((yield* pins.list([zoya], input)).pins[0], {
      _tag: "task",
      steps: { done: 0, total: 1 },
    });
  }).pipe(Effect.provide(layer)),
);

it.effect("hides a pinned goal whose target becomes Money", () =>
  Effect.gen(function* () {
    const { sql, rhea, pins, input, create } = yield* setup;
    const goal = yield* create({
      list: "goals",
      title: "Juniper Cold Chain deliveries",
      owner: { _tag: "person", personId: rhea.personId },
      originKey: "avalon-goal-deliveries",
      fields: { measure: "manual", target: "12", current: "3" },
    });
    const {
      pins: [pinned],
    } = yield* pins.pin([rhea], { ...input, key: goal.key });
    assert.include(pinned, { _tag: "goal", current: 3, target: 12 });
    if (pinned === undefined) return assert.fail("Expected a pin");
    yield* sql`UPDATE avalon_records SET fields_json = ${JSON.stringify({
      measure: "manual",
      target: { minor: 73451, currency: "INR" },
      current: "3",
    })} WHERE record_id = ${goal.recordId}`;
    assert.deepStrictEqual((yield* pins.list([rhea], input)).pins, [
      { _tag: "hidden", pinId: pinned.pinId },
    ]);
  }).pipe(Effect.provide(layer)),
);
