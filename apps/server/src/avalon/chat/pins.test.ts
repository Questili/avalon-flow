// oxlint-disable effecttsgo/node-builtin-import -- the guard reads TypeScript files outside an Effect.
import { assert, it } from "@effect/vitest";
import { AvalonAgentId, AvalonChatId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { scopesNamed } from "../access/AvalonScopes.testkit.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import {
  addHalfShown,
  addTask,
  publishStarters,
  worksInTasks,
  writeAs,
} from "../spaceEngine/tasks.testkit.ts";
import { discussSpaceRecord } from "../work/taskDiscuss.ts";
import { fieldDateAt, ownerZone } from "../work/recordRows.ts";
import * as Chat from "./layer.ts";
import { AvalonIdentity, type PersonIdentity } from "./AvalonIdentity.ts";
import { AvalonChatRepository } from "./AvalonChatRepository.ts";
import { AvalonChatService } from "./AvalonChatService.ts";
import { AvalonGroups } from "./AvalonGroups.ts";
import { searchMessages } from "./messageSearch.ts";
import { AvalonChatPins } from "./pins.ts";
import { RECORD_CHAT_NAME } from "./recordChat.ts";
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
  yield* publishStarters(orgId, rhea.personId);
  yield* worksInTasks(orgId, zoya.personId, rhea.personId);
  const addZoya = groups.addMember([rhea], {
    ...input,
    principal: { _tag: "person", personId: zoya.personId },
  });
  const task = (title: string, also?: Record<string, string>) =>
    addTask(orgId, rhea.personId, { title, also: { shared: "yes", ...also } });
  return { sql, rhea, meera, zoya, repo, groups, chats, pins, input, addZoya, task };
});

it.effect("a record is pinned only where everyone can open it, and shows as they still can", () =>
  Effect.gen(function* () {
    const { rhea, meera, zoya, sql, pins, input, addZoya, task } = yield* setup;
    const board = yield* task("Juniper board pack 73451", { shared: "no", private: "yes" });
    const {
      pins: [pinned],
    } = yield* pins.pin([meera], { ...input, key: board });
    assert.deepInclude(pinned, {
      _tag: "record",
      key: board,
      space: "tasks",
      title: "Juniper board pack 73451",
      state: "open",
      stage: "Not started",
      late: false,
    });
    if (pinned?._tag !== "record") return assert.fail("Expected a record pin");
    yield* addZoya;
    const hidden = { _tag: "hidden", pinId: pinned.pinId } as const;
    assert.deepStrictEqual(yield* pins.list([zoya], input), { pins: [hidden] });
    const open = yield* task("Check the cold room", { due: "1969-12-30" });
    const {
      pins: [visible],
    } = yield* pins.pin([zoya], { ...input, key: open });
    const defaultDue = DateTime.formatIso(
      DateTime.makeUnsafe(fieldDateAt("1969-12-30", yield* ownerZone(input.orgId)).at),
    );
    assert.deepInclude(visible, {
      key: open,
      dueAt: defaultDue,
      dueAllDay: true,
      late: true,
    });
    // West of UTC: a bare due day ends at the last millisecond of that day in the company's zone.
    yield* sql`INSERT OR REPLACE INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
        dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
      VALUES (${input.orgId}, 'America/New_York', '08:30', '18:00', '02:00', 0, 1, '09:00', '[]')`;
    const ny = yield* pins.list([zoya], input);
    assert.deepInclude(ny.pins[0], {
      key: open,
      dueAt: "1969-12-31T04:59:59.999Z",
      dueAllDay: true,
    });
    yield* sql`DELETE FROM avalon_trigger_settings WHERE org_id = ${input.orgId}`;
    if (visible?._tag !== "record") return assert.fail("Expected a record pin");
    const secret = yield* task("Count the backup stock", { shared: "no", private: "yes" });
    for (const key of [secret, board, "tasks:999"])
      assert.strictEqual(
        (yield* Effect.flip(pins.pin([zoya], { ...input, key }))).message,
        "Not everyone in this chat can see this, so it can't be pinned here.",
      );
    assert.strictEqual(
      (yield* Effect.flip(pins.pin([rhea], { ...input, key: secret }))).reason,
      "not_allowed",
    );
    // Lowered to a member with no place in Tasks: nothing of either is left on the wire.
    yield* sql`UPDATE avalon_people SET access = 'member' WHERE person_id = ${meera.personId}`;
    yield* scopesNamed(input.orgId);
    assert.deepStrictEqual(yield* pins.list([meera], input), {
      pins: [{ _tag: "hidden", pinId: visible.pinId }, hidden],
    });

    yield* writeAs(input.orgId, rhea.personId, [
      {
        do: "edit",
        id: open,
        with: { what: "Check both cold rooms", shared: "no", private: "yes" },
      },
    ]);
    assert.deepStrictEqual((yield* pins.list([zoya], input)).pins, [
      { _tag: "hidden", pinId: visible.pinId },
      hidden,
    ]);
    assert.deepInclude((yield* pins.list([rhea], input)).pins[0], {
      title: "Check both cold rooms",
    });

    // As an undone add leaves it: the pin's record is no longer there.
    yield* sql`UPDATE avalon_chat_pins SET record_id = 'tasks:999' WHERE pin_id = ${pinned.pinId}`;
    const { pinnedAt, pinnedBy } = pinned;
    // Whoever can't open all there is isn't told which it was, not even whoever pinned it.
    for (const reader of [zoya, meera])
      assert.deepStrictEqual((yield* pins.list([reader], input)).pins[1], hidden);
    assert.deepStrictEqual((yield* pins.list([rhea], input)).pins[1], {
      _tag: "gone",
      pinId: pinned.pinId,
      pinnedAt,
      pinnedBy,
    });
    assert.lengthOf((yield* pins.unpin([zoya], { ...input, pinId: pinned.pinId })).pins, 1);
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

it.effect("keeps a pin to its chat and out of archived groups", () =>
  Effect.gen(function* () {
    const { sql, rhea, meera, zoya, pins, input, addZoya, task } = yield* setup;
    yield* addZoya;
    const one = yield* task("Check the cold room");
    const {
      pins: [pinned],
    } = yield* pins.pin([rhea], { ...input, key: one });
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

    // From the record: only the reader's own chats, and nothing of a record they can't open.
    const about = { orgId: input.orgId, key: one };
    const both = yield* pins.pin([rhea], { ...elsewhere, key: one });
    const here = { chatId: input.chatId, pinId: pinned.pinId };
    const there = { chatId: other.chatId, pinId: both.pins[0]!.pinId };
    const sorted = (found: { readonly pins: ReadonlyArray<typeof here> }) =>
      new Set(found.pins.map((pin) => `${pin.chatId} ${pin.pinId}`));
    assert.deepStrictEqual(
      sorted(yield* pins.pinnedIn([rhea], about)),
      sorted({ pins: [here, there] }),
    );
    assert.deepStrictEqual((yield* pins.pinnedIn([zoya], about)).pins, [here]);
    yield* writeAs(input.orgId, rhea.personId, [
      { do: "edit", id: one, with: { shared: "no", private: "yes" } },
    ]);
    assert.deepStrictEqual((yield* pins.pinnedIn([zoya], about)).pins, []);

    yield* sql`UPDATE avalon_chats SET archived_at = 1 WHERE chat_id = ${input.chatId}`;
    for (const who of [rhea, zoya])
      assert.strictEqual((yield* Effect.flip(pins.list([who], input))).reason, "not_found");
    assert.strictEqual(
      (yield* Effect.flip(pins.unpin([rhea], { ...input, pinId: pinned.pinId }))).reason,
      "not_found",
    );
    assert.deepStrictEqual((yield* pins.pinnedIn([rhea], about)).pins, [there]);
  }).pipe(Effect.provide(layer)),
);

const listOf = Effect.fn("AvalonPins.testList")(function* (person: PersonIdentity) {
  const head = yield* Stream.runHead((yield* AvalonChatService).subscribeChats([person], {}));
  if (Option.isNone(head) || head.value._tag !== "snapshot")
    return yield* Effect.die("no chat list");
  return head.value.chats;
});

it.effect("a chat about a record tells each person only what they are shown of it", () =>
  Effect.gen(function* () {
    const { sql, rhea, zoya, repo, groups, chats } = yield* setup;
    const { orgId } = rhea;
    const record = yield* addHalfShown(orgId, rhea.personId, zoya.personId);
    const discuss = (person: PersonIdentity) =>
      discussSpaceRecord([person], {
        orgId,
        record,
        ...(person === rhea ? { withPersonId: zoya.personId } : {}),
      });
    const full = {
      key: record,
      space: "audit",
      title: "Mug · Andheri",
      state: "open",
      stage: "Counting",
      dueAt: DateTime.formatIso(
        DateTime.makeUnsafe(fieldDateAt("1969-12-30", yield* ownerZone(orgId)).at),
      ),
      dueAllDay: true,
      late: true,
      closedAt: null,
      holderName: "Owner",
      holder: { _tag: "person", personId: rhea.personId },
    } as const;
    const part = {
      key: record,
      space: "audit",
      title: "Mug",
      state: "open",
      stage: null,
      dueAt: null,
      dueAllDay: false,
      late: false,
      closedAt: null,
    } as const;
    const opened = yield* discuss(rhea);
    if (opened._tag !== "chat") return assert.fail("Expected a chat");
    const { chatId } = opened.chat;
    yield* chats.send(rhea, {
      chatId,
      clientMessageId: "m-1",
      body: "Count the shelves",
    });
    for (const [person, task] of [
      [rhea, full],
      [zoya, part],
    ] as const) {
      const again = yield* discuss(person);
      const listed = (yield* listOf(person)).find((chat) => chat.chatId === chatId);
      const dialog = (yield* groups.members([person], { chatId })).chat;
      for (const chat of [again._tag === "chat" ? again.chat : undefined, listed, dialog]) {
        assert.strictEqual(chat?.title, task.title);
        assert.deepStrictEqual(chat?.task, task);
      }
      const hits = yield* searchMessages([person], { orgId, text: "shelves", messages: true });
      assert.deepStrictEqual(
        hits.map((hit) => hit.chat),
        [task.title],
      );
    }
    // What is kept, and so whatever prints it, says nothing of the record.
    const kept = Option.getOrThrow(yield* repo.getChat({ orgId, chatId }));
    assert.strictEqual(kept.title, RECORD_CHAT_NAME);
    assert.notProperty(kept, "task");
    // With the record gone, whoever still has the chat has it under that plain name.
    yield* sql`UPDATE avalon_chats SET task_record_id = 'things:999' WHERE chat_id = ${chatId}`;
    const left = (yield* listOf(rhea)).find((chat) => chat.chatId === chatId);
    assert.strictEqual(left?.title, RECORD_CHAT_NAME);
    assert.isUndefined(left?.task);
  }).pipe(Effect.provide(layer)),
);

it.effect("a list of 200 record chats asks the database no more often than one of three", () =>
  Effect.gen(function* () {
    const { sql, rhea, zoya, repo } = yield* setup;
    const { orgId } = rhea;
    let queries = 0;
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options);
        const end = span.end.bind(span);
        span.end = (endTime, exit) => {
          end(endTime, exit);
          if (span.attributes.has("db.query.text")) queries += 1;
        };
        return span;
      },
    });
    let made = 0;
    const add = Effect.fnUntraced(function* (count: number) {
      const ids = yield* writeAs(
        orgId,
        rhea.personId,
        Array.from({ length: count }, (_, index) => ({
          do: "add" as const,
          kind: "tasks",
          with: { what: `Shelf ${made + index}`, owner: rhea.personId, shared: "yes" },
        })),
      );
      for (const id of ids) {
        const chatId = AvalonChatId.make(`chat-${(made += 1)}`);
        yield* repo.createChat({
          orgId,
          chatId,
          kind: "team_group",
          title: RECORD_CHAT_NAME,
          teamId: null,
          directKey: null,
          lastMessageAt: null,
          createdAt: "2026-11-01T00:00:00.000Z",
          archivedAt: null,
          leadAgentId: null,
          taskRecordId: id,
        });
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind,
            person_id, role, joined_at)
          VALUES (${`m-${chatId}`}, ${orgId}, ${chatId}, 'person', ${zoya.personId}, 'member',
            '2026-11-01T00:00:00.000Z')`;
      }
    });
    const counted = Effect.fnUntraced(function* () {
      queries = 0;
      const rows = yield* listOf(zoya).pipe(Effect.withTracer(tracer));
      const titles = rows.flatMap((row) => (row.task === undefined ? [] : [row.title]));
      return { titles: new Set(titles).size, queries };
    });
    yield* add(3);
    const few = yield* counted();
    assert.strictEqual(few.titles, 3);
    assert.isAbove(few.queries, 0);
    yield* add(197);
    assert.deepStrictEqual(yield* counted(), { titles: 200, queries: few.queries });
  }).pipe(Effect.provide(layer)),
);
