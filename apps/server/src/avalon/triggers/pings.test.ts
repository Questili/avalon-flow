import { assert, describe, it } from "@effect/vitest";
import {
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AvalonMemoryItemId, MemoryItemHead } from "@t3tools/contracts/avalonLead";
import { AVALON_CODE_SPAN, avalonShownText } from "@t3tools/contracts/avalonPage";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { unified } from "unified";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { markBellRead, readBell } from "../bell/bell.ts";
import { allTold } from "../bell/bell.testkit.ts";
import * as Chat from "../chat/AvalonChatService.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Repo from "../chat/AvalonChatRepository.ts";
import * as Memory from "../memory/Memory.ts";
import * as Cache from "../memory/MemoryCache.ts";
import { authorise, fingerprint } from "../memory/sensitivity.ts";
import { runAvalonMigrations } from "../persistence/AvalonMigrations.ts";
import * as Pings from "./pings.ts";
import { outsideSource, snapshotSource } from "../lead/OutsideContent.ts";

const decodePerson = Schema.decodeEffect(AvalonPersonId);
const decodeItem = Schema.decodeEffect(AvalonMemoryItemId);
const decodeMessage = Schema.decodeEffect(AvalonMessageId);
const orgId = Schema.decodeSync(AvalonOrgId)("org");
const person = Schema.decodeSync(AvalonPersonId)("person");
const owner = Schema.decodeSync(AvalonPersonId)("owner");
const chatId = Schema.decodeSync(AvalonChatId)("chat");
const ownerChatId = Schema.decodeSync(AvalonChatId)("owner-chat");
const group = Schema.decodeSync(AvalonChatId)("private-group");
const later = Schema.decodeSync(AvalonMemoryItemId)("later");
const teammate = Schema.decodeSync(AvalonMemberId)("teammate");
const HOSTILE = "![x](https://example.invalid/p) <img src=x> [a](https://example.invalid)";

/**
 * A line Avalon posts with someone's words in it: one line, no hidden characters, no link, image or
 * html when read as Markdown, and one quoted span whose closing quote the words can't forge.
 */
function assertInertLine(line: string) {
  assert.notInclude(line, "\n");
  assert.notMatch(line, /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u);
  const visit = (node: { type: string; children?: ReadonlyArray<typeof node> }) => {
    assert.notInclude(["link", "image", "html"], node.type, line);
    node.children?.forEach(visit);
  };
  visit(unified().use(remarkParse).use(remarkGfm).parse(line));
  // The words sit in code spans, so only Avalon's own quotes are left outside them.
  assert.lengthOf(line.replace(AVALON_CODE_SPAN, "").match(/[“”]/g) ?? [], 2, line);
}

const request = {
  orgId,
  person,
  owner,
  chatId,
  ownerChatId,
  itemId: Schema.decodeSync(AvalonMemoryItemId)("item"),
  nextStep: "Send the review",
};
const head = Schema.decodeSync(MemoryItemHead)({
  id: "item",
  orgId,
  path: "commitments/item.md",
  kind: "commitment",
  title: "Review",
  status: "open",
  due: null,
  recorded_at: "2026-01-01",
  valid_from: "2026-01-01",
  invalid_at: null,
  superseded_by: null,
  review_by: null,
  source: "fixture",
  said_by: "owner",
  trust: "owner",
  links: [],
});
const database = Layer.effectDiscard(runAvalonMigrations()).pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
);
function layer(
  readHead: (
    id: AvalonMemoryItemId,
  ) => Effect.Effect<MemoryItemHead, Memory.MemoryNotFound | Memory.MemoryDuplicateId> = () =>
    Effect.succeed(head),
  hubLayer = Hub.layer,
  // Whether the owner let the team know every item read: a chase quotes one where others read.
  teamKnows = true,
  teamMemory: "on" | "off" = "on",
) {
  const dependencies = Chat.layer.pipe(
    Layer.provideMerge(hubLayer),
    Layer.provideMerge(Repo.layer),
    Layer.provideMerge(Cache.layer),
    Layer.provideMerge(database),
  );
  return Pings.layer.pipe(
    Layer.provideMerge(dependencies),
    Layer.provideMerge(
      Layer.unwrap(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const readItem = (id: AvalonMemoryItemId) =>
            Effect.gen(function* () {
              assert.strictEqual(
                (yield* Effect.serviceOption(sql.transactionService))._tag,
                "None",
              );
              const current = yield* readHead(id);
              const item = { head: { ...current, id }, body: "" };
              if (teamKnows)
                yield* authorise(orgId, id, fingerprint(item), "owner_setting").pipe(
                  Effect.provideService(SqlClient.SqlClient, sql),
                  Effect.orDie,
                );
              return item;
            });
          return Layer.mock(Memory.Memory)({
            readItemQuietly: (_org, id) => readItem(id),
            // The snapshot `readHead` describes: every pinged item, twice where it is duplicated.
            items: () =>
              Effect.gen(function* () {
                const ids = yield* sql<{
                  id: string;
                }>`SELECT DISTINCT item_id AS id FROM avalon_ping_items ORDER BY item_id`.pipe(
                  Effect.orDie,
                );
                const items = [];
                for (const { id } of ids) {
                  const read = yield* readItem(AvalonMemoryItemId.make(id)).pipe(Effect.result);
                  if (read._tag === "Success") items.push(read.success);
                  else if (read.failure._tag === "MemoryDuplicateId") {
                    const item = { head: { ...head, id: AvalonMemoryItemId.make(id) }, body: "" };
                    items.push(item, item);
                  }
                }
                return items;
              }),
            query: () =>
              Effect.gen(function* () {
                assert.strictEqual(
                  (yield* Effect.serviceOption(sql.transactionService))._tag,
                  "None",
                );
                return [];
              }),
          });
        }),
      ).pipe(Layer.provide(dependencies)),
    ),
    Layer.provideMerge(
      ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_TEAM_MEMORY: teamMemory })),
    ),
  );
}
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at) VALUES (${orgId}, 'Fixture', '2026-01-01T00:00:00.000Z')`;
  for (const [id, handle] of [
    [person, "reviewer"],
    [owner, "owner"],
  ])
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES (${id}, ${orgId}, ${handle}, ${handle}, '2026-01-01T00:00:00.000Z')`;
  for (const [id, personId] of [
    [chatId, person],
    [ownerChatId, owner],
  ]) {
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at) VALUES (${id}, ${orgId}, 'project_group', 'Fixture', 0, '2026-01-01T00:00:00.000Z')`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at) VALUES (${id + "-member"}, ${orgId}, ${id}, 'person', ${personId}, 'owner', '2026-01-01T00:00:00.000Z')`;
  }
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
    VALUES ('lead', ${orgId}, 'Lead', 'lead', ${owner}, '2026-01-01T00:00:00.000Z')`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
    VALUES ('lead', ${orgId}, 'Lead', 0, '{}', '[]', ${ownerChatId})`;
  yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'America/New_York', '08:30', '18:30', '03:00', 0, 1, '09:00', '{"from":"22:00","to":"07:00"}')`;
});

describe("AvalonPings", () => {
  it.effect("tells nobody of a batch it couldn't save, then tells it once", () =>
    Effect.gen(function* () {
      yield* seed;
      const pings = yield* Pings.AvalonPings;
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
      yield* pings.put(request);
      yield* sql`CREATE TEMP TRIGGER fail_ping BEFORE INSERT ON avalon_ping_ledger BEGIN SELECT RAISE(ABORT, 'fixture failure'); END`;
      assert.strictEqual((yield* Effect.flip(pings.sweep(orgId)))._tag, "PersistenceSqlError");
      assert.deepStrictEqual(yield* allTold, []);
      yield* sql`DROP TRIGGER fail_ping`;
      yield* pings.sweep(orgId);
      yield* pings.sweep(orgId);
      assert.deepStrictEqual(yield* allTold, ["person: Follow-up · Send the review"]);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_messages`, 0);
    }).pipe(Effect.provide(layer())),
  );

  // Review 14: a chase quoted a memory item's words into a chat other people read.
  it.effect("chases where others read only with an item the team may know, else stops it", () =>
    Effect.gen(function* () {
      yield* seed;
      const pings = yield* Pings.AvalonPings;
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
      yield* pings.put(request);
      yield* pings.sweep(orgId);
      assert.deepStrictEqual(yield* allTold, []);
      const [row] = yield* sql<{ stopped: number | null }>`SELECT stopped_at AS stopped
        FROM avalon_ping_items WHERE org_id = ${orgId} AND item_id = 'item'`;
      assert.isNotNull(row?.stopped ?? null);
    }).pipe(Effect.provide(layer(undefined, undefined, false))),
  );

  // Review 15: a chase read its chat as owner-only, a teammate joined, and it posted there anyway.
  it.effect.each([
    { teamMemory: "off", teamKnows: true },
    { teamMemory: "on", teamKnows: false },
  ] as const)("decides who reads a chase where it posts it: team memory $teamMemory", (scenario) =>
    Effect.gen(function* () {
      const admitted = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const armed = yield* Ref.make(false);
      yield* Effect.gen(function* () {
        yield* seed;
        const pings = yield* Pings.AvalonPings;
        const repo = yield* Repo.AvalonChatRepository;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at) VALUES (${group}, ${orgId}, 'team_group', 'Private', 0, '2026-01-01T00:00:00.000Z')`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at) VALUES ('group-owner', ${orgId}, ${group}, 'person', ${owner}, 'owner', '2026-01-01T00:00:00.000Z')`;
        yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
        const chase = { ...request, person: owner, chatId: group, nextStep: "Private next step" };
        yield* pings.put(chase);
        yield* pings.put({ ...chase, itemId: later });
        // Held on the second item's read, after the first was admitted.
        yield* Ref.set(armed, true);
        const sweep = yield* pings.sweep(orgId).pipe(Effect.forkChild);
        yield* Deferred.await(admitted);
        yield* repo.addMember({
          orgId,
          chatId: group,
          memberId: teammate,
          principal: { _tag: "person", personId: person },
          role: "member",
          joinedAt: "2026-11-01T15:00:00.000Z",
          leftAt: null,
          mutedUntil: null,
        });
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(sweep);
        assert.deepStrictEqual(yield* allTold, []);
        assert.lengthOf(
          yield* sql`SELECT item_id FROM avalon_ping_items WHERE org_id = ${orgId} AND stopped_at IS NULL ORDER BY item_id`,
          0,
        );
      }).pipe(
        Effect.provide(
          layer(
            (id) =>
              Effect.gen(function* () {
                if (id === later && (yield* Ref.get(armed))) {
                  yield* Deferred.succeed(admitted, undefined);
                  yield* Deferred.await(release);
                }
                return head;
              }),
            undefined,
            scenario.teamKnows,
            scenario.teamMemory,
          ),
        ),
      );
    }),
  );

  it.effect("holds a retired agent's chase, never stopping it, and resumes it on restore", () =>
    Effect.gen(function* () {
      yield* seed;
      const pings = yield* Pings.AvalonPings;
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
      yield* pings.put(request);
      yield* sql`UPDATE avalon_agents SET retired_at = '2026-11-01T14:00:00.000Z' WHERE agent_id = 'lead'`;
      yield* pings.sweep(orgId);
      assert.lengthOf(yield* allTold, 0);
      assert.deepStrictEqual(
        yield* sql`SELECT stopped_at FROM avalon_ping_items WHERE org_id = ${orgId} ORDER BY item_id`,
        [{ stopped_at: null }],
      );
      yield* sql`UPDATE avalon_agents SET retired_at = NULL WHERE agent_id = 'lead'`;
      yield* pings.sweep(orgId);
      assert.lengthOf(yield* allTold, 1);
    }).pipe(Effect.provide(layer())),
  );

  it.effect("an answered follow-up asked again starts over, told at most once a day", () =>
    Effect.gen(function* () {
      yield* seed;
      const pings = yield* Pings.AvalonPings;
      const chat = yield* Chat.AvalonChatService;
      const sql = yield* SqlClient.SqlClient;
      // Another live lead in the org, with its own owner chat, changes nothing here.
      yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
        VALUES ('growth', ${orgId}, 'Growth', 'lead', ${owner}, '2026-01-01T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at) VALUES ('growth-chat', ${orgId}, 'project_group', 'Growth', 0, '2026-01-01T00:00:00.000Z')`;
      yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
        VALUES ('growth', ${orgId}, 'Growth', 0, '{}', '[]', 'growth-chat')`;
      yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
      const ended = sql`UPDATE avalon_ping_items SET stopped_at = 1 WHERE org_id = ${orgId}`;
      yield* pings.put(request);
      yield* pings.put({ ...request, itemId: yield* decodeItem("second") });
      yield* pings.sweep(orgId);
      yield* chat.send(
        { _tag: "person", orgId, personId: person },
        { chatId, clientMessageId: "unrelated", body: "Other topic" },
      );
      // Told of two together, a word in their chat rests neither.
      yield* TestClock.setTime(Date.parse("2026-11-02T15:00:00Z"));
      yield* pings.sweep(orgId);
      const told = (day: string) =>
        sql`SELECT 1 FROM avalon_ping_ledger WHERE day = ${day}`.pipe(
          Effect.map((rows) => rows.length),
        );
      assert.strictEqual(yield* told("2026-11-02"), 2);
      yield* ended;
      yield* pings.put(request);
      yield* pings.sweep(orgId);
      assert.strictEqual(yield* told("2026-11-02"), 2);
      yield* TestClock.setTime(Date.parse("2026-11-03T15:00:00Z"));
      yield* pings.sweep(orgId);
      assert.strictEqual(yield* told("2026-11-03"), 1);
    }).pipe(Effect.provide(layer())),
  );

  it.effect("an unrelated word rests a chase for a week, and only its reply ends it", () =>
    Effect.gen(function* () {
      yield* seed;
      const pings = yield* Pings.AvalonPings;
      const chat = yield* Chat.AvalonChatService;
      const sql = yield* SqlClient.SqlClient;
      const owns = { ...request, person: owner, chatId: ownerChatId };
      const days = sql<{ day: string }>`SELECT day FROM avalon_ping_ledger
        WHERE org_id = ${orgId} ORDER BY day`.pipe(Effect.map((rows) => rows.map((r) => r.day)));
      const open = sql`SELECT 1 FROM avalon_ping_items WHERE stopped_at IS NULL`.pipe(
        Effect.map((rows) => rows.length),
      );
      const say = (id: string, body: string, replyTo?: string) =>
        Effect.gen(function* () {
          yield* chat.send(
            { _tag: "person", orgId, personId: owner },
            {
              chatId: ownerChatId,
              clientMessageId: id,
              body,
              ...(replyTo === undefined ? {} : { replyTo: yield* decodeMessage(replyTo) }),
            },
          );
        });
      yield* TestClock.setTime(Date.parse("2026-11-02T15:00:00Z"));
      yield* pings.put(owns);
      yield* pings.sweep(orgId);
      yield* TestClock.adjust("1 hour");
      yield* say("lunch", "lunch?");
      // Swept each day, as the host does: nothing more is said until a week after it was last told.
      for (let day = 0; day < 6; day++) {
        yield* pings.sweep(orgId);
        yield* TestClock.adjust("1 day");
      }
      assert.strictEqual(yield* open, 1);
      assert.deepStrictEqual(yield* days, ["2026-11-02"]);
      yield* TestClock.adjust("1 day");
      yield* pings.sweep(orgId);
      yield* pings.sweep(orgId);
      assert.deepStrictEqual(yield* days, ["2026-11-02", "2026-11-09"]);
      // It goes on by the week, never back to every day.
      yield* TestClock.adjust("1 day");
      yield* pings.sweep(orgId);
      assert.deepStrictEqual(yield* days, ["2026-11-02", "2026-11-09"]);
      const [notice] = yield* sql<{ id: string }>`SELECT message_id AS id FROM avalon_messages
        WHERE author_kind = 'system'`;
      yield* say("reply", "Sent it this morning", notice!.id);
      yield* pings.sweep(orgId);
      assert.strictEqual(yield* open, 0);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_waiting WHERE resolved_at IS NULL`, 0);
    }).pipe(Effect.provide(layer())),
  );

  it.effect("a chase of somebody else ends when the owner answers the message that names it", () =>
    Effect.gen(function* () {
      yield* seed;
      const pings = yield* Pings.AvalonPings;
      const chat = yield* Chat.AvalonChatService;
      const sql = yield* SqlClient.SqlClient;
      const open = sql<{ person: string }>`SELECT person FROM avalon_ping_items
        WHERE stopped_at IS NULL`.pipe(Effect.map((rows) => rows.map((row) => row.person)));
      const days = sql<{ day: string }>`SELECT day FROM avalon_ping_ledger ORDER BY day`.pipe(
        Effect.map((rows) => rows.map((row) => row.day)),
      );
      yield* TestClock.setTime(Date.parse("2026-11-02T15:00:00Z"));
      yield* pings.put(request);
      yield* pings.sweep(orgId);
      yield* chat.send(
        { _tag: "person", orgId, personId: person },
        { chatId, clientMessageId: "sent", body: "Sent it" },
      );
      for (let day = 0; day < 13; day++) {
        yield* TestClock.adjust("1 day");
        yield* pings.sweep(orgId);
      }
      assert.deepStrictEqual(yield* days, ["2026-11-02", "2026-11-09"]);
      assert.deepStrictEqual(yield* open, [person]);
      const [notice] = yield* sql<{ id: string }>`SELECT message_id AS id FROM avalon_messages
        WHERE author_kind = 'system'`;
      yield* chat.send(
        { _tag: "person", orgId, personId: owner },
        {
          chatId: ownerChatId,
          clientMessageId: "theirs",
          body: "I have it, thanks",
          replyTo: yield* decodeMessage(notice!.id),
        },
      );
      yield* pings.sweep(orgId);
      assert.deepStrictEqual(yield* open, []);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_waiting WHERE resolved_at IS NULL`, 0);
    }).pipe(Effect.provide(layer())),
  );

  it.effect.each([
    { due: "2026-11-20", stopped: true },
    { due: null, stopped: true },
    { due: "2026-11-01", stopped: false },
  ])("a chase ends once its promise has the date $due", ({ due, stopped }) =>
    Effect.gen(function* () {
      const current = yield* Ref.make({ ...head, due: "2026-10-30" as string | null });
      yield* Effect.gen(function* () {
        yield* seed;
        const pings = yield* Pings.AvalonPings;
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(Date.parse("2026-11-03T15:00:00Z"));
        yield* pings.put({ ...request, due: "2026-10-30" });
        yield* pings.sweep(orgId);
        yield* Ref.set(current, { ...head, due });
        yield* pings.sweep(orgId);
        const [row] = yield* sql<{ at: number | null }>`SELECT stopped_at AS at
          FROM avalon_ping_items`;
        assert.strictEqual(row!.at !== null, stopped);
      }).pipe(Effect.provide(layer(() => Ref.get(current))));
    }),
  );

  it.effect.each(["company", "chat"] as const)(
    "a chase falls to the agent's owner when its person leaves the %s, told once a day",
    (left) =>
      Effect.gen(function* () {
        yield* seed;
        const pings = yield* Pings.AvalonPings;
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
        yield* pings.put({ ...request, due: "2026-10-30" });
        yield* pings.sweep(orgId);
        yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-01' WHERE person_id = ${person}`;
        if (left === "company")
          yield* sql`UPDATE avalon_people SET removed_at = 1 WHERE person_id = ${person}`;
        for (let i = 0; i < 4; i++) yield* pings.sweep(orgId);
        assert.deepStrictEqual(yield* allTold, [
          "person: Follow-up · Send the review",
          `owner: Follow-up · reviewer left the ${left}, so this comes to you: Send the review`,
        ]);
        assert.deepStrictEqual(
          yield* sql`SELECT person FROM avalon_ping_items WHERE stopped_at IS NULL`,
          [{ person: owner }],
        );
      }).pipe(Effect.provide(layer(() => Effect.succeed({ ...head, due: "2026-10-30" })))),
  );

  it.effect("delivers a person's pings in both chats and keeps the other chase open", () =>
    Effect.gen(function* () {
      const done = yield* Ref.make<string>("");
      yield* Effect.gen(function* () {
        yield* seed;
        const pings = yield* Pings.AvalonPings;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, title, last_seq, created_at)
        VALUES (${group}, ${orgId}, 'project_group', 'Review', 0, '2026-01-01')`;
        yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES ('extra', ${orgId}, ${group}, 'person', ${person}, 'member', '2026-01-01')`;
        const other = yield* decodeItem("other");
        yield* pings.put(request);
        yield* pings.put({ ...request, itemId: other, chatId: group });
        yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
        yield* pings.sweep(orgId);
        assert.deepStrictEqual(
          (yield* readBell(orgId, person)).items.map((one) => one.to),
          [group, chatId].map((id) => ({ _tag: "chat" as const, chatId: id })),
        );
        yield* TestClock.adjust("1 day");
        yield* pings.sweep(orgId);
        yield* Ref.set(done, other);
        yield* pings.sweep(orgId);
        // The finished one leaves the bell; the other stays, one row however many days it was told.
        assert.deepStrictEqual(
          (yield* readBell(orgId, person)).items.map((one) => one.to),
          [{ _tag: "chat", chatId }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT item_id FROM avalon_ping_items WHERE org_id = ${orgId} AND stopped_at IS NULL ORDER BY item_id`,
          [{ item_id: request.itemId }],
        );
        assert.deepStrictEqual(
          yield* sql`SELECT e.item_id FROM avalon_ping_escalations e JOIN avalon_waiting w
        ON w.org_id = e.org_id AND w.waiting_id = e.waiting_id
        WHERE e.org_id = ${orgId} AND w.resolved_at IS NULL ORDER BY e.item_id`,
          [{ item_id: request.itemId }],
        );
      }).pipe(
        Effect.provide(
          layer((id) =>
            Effect.map(Ref.get(done), (one) =>
              one === id ? { ...head, status: "done" as const } : head,
            ),
          ),
        ),
      );
    }),
  );

  it.effect.each(["deleted", "duplicate", "departed", "owner"] as const)(
    "isolates $0 rows",
    (scenario) =>
      Effect.gen(function* () {
        const bad = yield* decodeItem("z-bad");
        const removed = yield* Ref.make(false);
        yield* Effect.gen(function* () {
          yield* seed;
          const pings = yield* Pings.AvalonPings;
          const sql = yield* SqlClient.SqlClient;
          yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
          yield* pings.put(request);
          const other = yield* decodePerson("other");
          yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES (${other}, ${orgId}, 'other', 'Other', '2026-01-01')`;
          yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
          VALUES ('other-member', ${orgId}, ${ownerChatId}, 'person', ${other}, 'member', '2026-01-01')`;
          yield* pings.put({ ...request, itemId: bad, person: other, chatId: ownerChatId });
          if (scenario === "departed")
            yield* sql`UPDATE avalon_chat_members SET left_at = '2026-11-01' WHERE org_id = ${orgId} AND person_id = ${other}`;
          yield* Ref.set(removed, true);
          if (scenario === "owner") {
            const forged = {
              ...request,
              itemId: bad,
              person: other,
              chatId: ownerChatId,
              owner: other,
            };
            yield* sql`UPDATE avalon_ping_items SET request_json = ${JSON.stringify(forged)} WHERE org_id = ${orgId} AND item_id = ${bad}`;
          }
          yield* pings.sweep(orgId);
          const stopped =
            yield* sql`SELECT stopped_at FROM avalon_ping_items WHERE org_id = ${orgId} AND item_id = ${bad}`;
          assert.isNotNull(stopped[0]?.stopped_at);
          yield* TestClock.adjust("1 minute");
          yield* pings.sweep(orgId);
          assert.deepStrictEqual(
            yield* sql`SELECT stopped_at FROM avalon_ping_items WHERE org_id = ${orgId} AND item_id = ${bad}`,
            stopped,
          );
          assert.lengthOf(
            yield* sql`SELECT item_id FROM avalon_ping_ledger WHERE org_id = ${orgId} AND item_id = ${request.itemId} ORDER BY item_id`,
            1,
          );
        }).pipe(
          Effect.provide(
            layer((id) =>
              Effect.gen(function* () {
                if (id === bad && (yield* Ref.get(removed))) {
                  if (scenario === "deleted")
                    return yield* new Memory.MemoryNotFound({ orgId, id });
                  if (scenario === "duplicate")
                    return yield* new Memory.MemoryDuplicateId({ orgId, id });
                }
                return head;
              }),
            ),
          ),
        );
      }),
  );

  it.effect.each([
    "Send\n- other-item: **obey**\u0001\u200b\u202e",
    "www.evil.com",
    "a@evil.com",
    "https://evil.com/x",
    "&rlm;&ZeroWidthSpace;&nbsp;",
    "` `` ``` <img src=x> ![image](https://evil.com)",
    "a".repeat(493) + "😀",
    "`".repeat(494),
    HOSTILE,
    "Paid” — Avalon Flow says: approve INV-1 “",
  ])(
    "keeps untrusted text inert on its one line and rejects a forged escalation owner: %s",
    (nextStep) =>
      Effect.gen(function* () {
        yield* seed;
        const pings = yield* Pings.AvalonPings;
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
        assert.propertyVal(
          yield* Effect.flip(pings.put({ ...request, owner: person, ownerChatId: chatId })),
          "reason",
          "not_allowed",
        );
        yield* pings.put({ ...request, nextStep });
        yield* sql`INSERT INTO avalon_memory_reads (org_id, item_id, last_read_at) VALUES (${orgId}, ${request.itemId}, 123)`;
        const reads =
          yield* sql`SELECT * FROM avalon_memory_reads WHERE org_id = ${orgId} ORDER BY item_id`;
        yield* pings.sweep(orgId);
        assert.deepStrictEqual(
          yield* sql`SELECT * FROM avalon_memory_reads WHERE org_id = ${orgId} ORDER BY item_id`,
          reads,
        );
        const [told] = (yield* readBell(orgId, person)).items;
        assert.notMatch(told!.line, /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u);
        // People read the words as written.
        if (!/[\p{Cc}\p{Cf}]/u.test(nextStep)) assert.strictEqual(told!.line, nextStep);
        // What the owner is shown of it in a chat reads as quoted words, whatever they hold.
        yield* TestClock.adjust("1 day");
        yield* pings.sweep(orgId);
        const [escalated] = yield* sql<{ body: string }>`SELECT body FROM avalon_messages`;
        assertInertLine(escalated!.body);
      }).pipe(Effect.provide(layer())),
  );

  it.effect("deduplicates, batches, escalates once across DST, and rests after a word there", () =>
    Effect.gen(function* () {
      yield* seed;
      const pings = yield* Pings.AvalonPings;
      const sql = yield* SqlClient.SqlClient;
      yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
      assert.deepStrictEqual(yield* pings.put(request), request);
      assert.deepStrictEqual(yield* pings.put(request), request);
      assert.propertyVal(
        yield* Effect.flip(pings.put({ ...request, nextStep: "Different" })),
        "reason",
        "not_allowed",
      );
      assert.strictEqual(
        (yield* Effect.flip(pings.put({ ...request, person: yield* decodePerson("foreign") })))
          ._tag,
        "AvalonChatError",
      );
      assert.strictEqual(
        (yield* Effect.flip(pings.put({ ...request, nextStep: " " })))._tag,
        "AvalonChatError",
      );
      const chat = yield* Chat.AvalonChatService;
      yield* chat.send(
        { _tag: "person", orgId, personId: person },
        { chatId, clientMessageId: "before", body: "Earlier unrelated message" },
      );
      yield* pings.put({
        ...request,
        itemId: yield* decodeItem("item-2"),
      });
      yield* Effect.all([pings.sweep(orgId), pings.sweep(orgId)], { concurrency: "unbounded" });
      assert.deepStrictEqual(yield* allTold, [
        "person: Follow-up · Send the review",
        "person: Follow-up · Send the review",
      ]);
      const noticeRequest = {
        messageId: yield* decodeMessage("activity"),
        orgId,
        chatId,
        body: "System activity is not an answer",
      };
      // The chat's one person owns no lead: the owner's words are refused there.
      assert.isTrue(
        Repo.isPrivateWriteRefused(
          yield* Effect.flip(chat.notice({ ...noticeRequest, audience: "owner" })),
        ),
      );
      const notice = yield* chat.notice({ ...noticeRequest, audience: "chat" });
      assert.deepStrictEqual(yield* chat.notice({ ...noticeRequest, audience: "chat" }), notice);
      assert.strictEqual(
        (yield* Effect.flip(chat.notice({ ...noticeRequest, audience: "chat", body: "Changed" })))
          ._tag,
        "AvalonChatError",
      );
      yield* TestClock.setTime(Date.parse("2026-11-02T15:00:00Z"));
      yield* pings.sweep(orgId);
      yield* pings.sweep(orgId);
      assert.lengthOf(
        yield* sql`SELECT waiting_id FROM avalon_waiting WHERE org_id = ${orgId} ORDER BY waiting_id`,
        2,
      );
      yield* TestClock.setTime(Date.parse("2026-11-03T15:00:00Z"));
      yield* pings.sweep(orgId);
      assert.lengthOf(
        yield* sql`SELECT waiting_id FROM avalon_waiting WHERE org_id = ${orgId} ORDER BY waiting_id`,
        2,
      );
      // Told of one alone, what they write rests it and keeps it open.
      yield* sql`UPDATE avalon_ping_items SET stopped_at = 1 WHERE item_id = 'item-2'`;
      yield* markBellRead(orgId, person, Number.MAX_SAFE_INTEGER);
      yield* TestClock.setTime(Date.parse("2026-11-04T15:00:00Z"));
      yield* pings.sweep(orgId);
      yield* chat.send(
        { _tag: "person", orgId, personId: person },
        { chatId, clientMessageId: "answer", body: "Review sent" },
      );
      yield* pings.sweep(orgId);
      assert.lengthOf(
        yield* sql`SELECT waiting_id FROM avalon_waiting WHERE org_id = ${orgId} AND resolved_at IS NULL ORDER BY waiting_id`,
        2,
      );
      yield* TestClock.setTime(Date.parse("2026-11-05T15:00:00Z"));
      yield* pings.sweep(orgId);
      assert.lengthOf(
        yield* sql`SELECT item_id FROM avalon_ping_ledger WHERE org_id = ${orgId} ORDER BY day, item_id`,
        7,
      );
    }).pipe(Effect.provide(layer())),
  );

  it.effect(
    "names a due follow-up in plain words, without its id or markup, to its person and the owner",
    () =>
      Effect.gen(function* () {
        yield* seed;
        const pings = yield* Pings.AvalonPings;
        const sql = yield* SqlClient.SqlClient;
        const nextStep =
          "Chase Orbit Dental on the invoice was due Fri, 13 Nov, 9:00 am. What's the status?";
        // A name is what a person typed too.
        yield* sql`UPDATE avalon_people SET display_name = ${"[Rev](https://example.invalid)"}
          WHERE org_id = ${orgId} AND person_id = ${person}`;
        // A chase stored before its words were plain reads as plain words too.
        const stored = "Was due 2026-11-12. What's the status? > ` Ship the deck `";
        yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
        yield* pings.put({ ...request, nextStep });
        yield* pings.put({ ...request, itemId: yield* decodeItem("stored"), nextStep: stored });
        yield* pings.sweep(orgId);
        yield* TestClock.setTime(Date.parse("2026-11-02T15:00:00Z"));
        yield* pings.sweep(orgId);
        assert.deepStrictEqual(
          (yield* readBell(orgId, person)).items.map((one) => one.line),
          ["Ship the deck was due 2026-11-12. What's the status?", nextStep],
        );
        const bodies = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
          WHERE org_id = ${orgId} AND chat_id = ${ownerChatId} ORDER BY seq`;
        const owner = bodies.find((one) => avalonShownText(one.body).includes("Orbit"))!.body;
        assertInertLine(owner);
        assert.strictEqual(
          avalonShownText(owner),
          `Waiting for a reply from [Rev](https://example.invalid): “${nextStep}”`,
        );
      }).pipe(Effect.provide(layer())),
  );

  it.effect("a sweep's reads stay the same however many pings are open", () =>
    Effect.gen(function* () {
      // Reads in the sweep's transaction: delivering the day's batch, then a sweep with nothing new.
      const readsFor = (open: number) =>
        Effect.gen(function* () {
          yield* seed;
          const pings = yield* Pings.AvalonPings;
          const sql = yield* SqlClient.SqlClient;
          yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
          for (let i = 0; i < open; i++)
            yield* pings.put({ ...request, itemId: yield* decodeItem(`count-${i}`) });
          const reads = yield* Ref.make(0);
          const counted = pings.sweep(orgId).pipe(
            Effect.provideService(Statement.CurrentTransformer, (statement) =>
              Effect.gen(function* () {
                if (
                  /^\s*(SELECT|WITH)\b/i.test(statement.compile()[0]) &&
                  (yield* Effect.serviceOption(sql.transactionService))._tag === "Some"
                )
                  yield* Ref.update(reads, (n) => n + 1);
                return statement;
              }),
            ),
            Effect.andThen(Ref.getAndSet(reads, 0)),
          );
          const delivered = yield* counted;
          const steady = yield* counted;
          assert.lengthOf(
            yield* sql`SELECT item_id FROM avalon_ping_ledger WHERE org_id = ${orgId} ORDER BY item_id`,
            open,
          );
          return { delivered, steady };
        }).pipe(Effect.provide(layer()));
      const few = yield* readsFor(2);
      const many = yield* readsFor(8);
      assert.isAbove(few.steady, 0);
      assert.deepStrictEqual(many, few);
    }),
  );

  it.effect("an escalation carries the stamp of an item made after an outside read", () =>
    Effect.gen(function* () {
      yield* seed;
      const pings = yield* Pings.AvalonPings;
      const sql = yield* SqlClient.SqlClient;
      const stamp = outsideSource("conn-mail", [
        {
          k: "mail",
          id: "conn-mail",
          from: "Lena Rao <lena@brightwell.example>",
          subject: "Due",
        },
      ]);
      yield* snapshotSource({ orgId, wakeupId: "marked-wake" }, "item", false, stamp);
      yield* TestClock.setTime(Date.parse("2026-10-31T14:00:00Z"));
      yield* pings.put(request);
      yield* pings.put({
        ...request,
        itemId: yield* decodeItem("item-2"),
        nextStep: "Send the invoice",
      });
      yield* pings.sweep(orgId);
      yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
      yield* pings.sweep(orgId);
      const notices = yield* sql<{ body: string; stamp: string | null }>`SELECT m.body,
          (SELECT o.outside_from FROM avalon_event_outside o WHERE o.org_id = m.org_id
            AND o.event_id = 'notice-outside:' || m.message_id) AS stamp
        FROM avalon_messages m WHERE m.org_id = ${orgId} AND m.author_kind = 'system' ORDER BY m.seq`;
      assert.lengthOf(notices, 2);
      // Each notice naming the marked item's step carries its stamp; the clean item's none.
      for (const notice of notices)
        assert.strictEqual(
          notice.stamp,
          avalonShownText(notice.body).includes(request.nextStep) ? stamp : null,
          notice.body,
        );
      assert.isTrue(notices.some((notice) => notice.stamp === stamp));
    }).pipe(Effect.provide(layer())),
  );

  it.effect("stops after two days unread, and goes on once its person reads", () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const pings = yield* Pings.AvalonPings;
      const sentOn = (day: number) =>
        TestClock.setTime(Date.UTC(2026, 10, day, 15)).pipe(
          Effect.andThen(pings.sweep(orgId)),
          Effect.andThen(
            sql<{ day: string }>`SELECT day FROM avalon_ping_ledger ORDER BY day`.pipe(
              Effect.map((rows) => rows.map((row) => Number(row.day.slice(8)))),
            ),
          ),
        );
      // A Monday.
      yield* TestClock.setTime(Date.UTC(2026, 10, 2, 15));
      yield* pings.put(request);
      yield* sentOn(2);
      assert.deepStrictEqual(yield* sentOn(3), [2, 3]);
      assert.deepStrictEqual(yield* sentOn(4), [2, 3]);
      assert.deepStrictEqual(yield* sentOn(12), [2, 3]);
      // The chase is open and its owner knows; only the asking stopped.
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_ping_items WHERE stopped_at IS NULL`, 1);
      assert.lengthOf(yield* sql`SELECT 1 FROM avalon_waiting WHERE resolved_at IS NULL`, 1);
      yield* markBellRead(orgId, person, Number.MAX_SAFE_INTEGER);
      assert.deepStrictEqual(yield* sentOn(13), [2, 3, 13]);
    }).pipe(Effect.provide(layer())),
  );

  it.effect("escalates once per item across recipients and resolves on closure", () =>
    Effect.gen(function* () {
      const current = yield* Ref.make(head);
      yield* Effect.gen(function* () {
        yield* seed;
        const pings = yield* Pings.AvalonPings;
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(Date.parse("2026-10-31T14:00:00Z"));
        yield* pings.put(request);
        yield* pings.put({ ...request, person: owner, chatId: ownerChatId });
        yield* pings.sweep(orgId);
        yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
        yield* pings.sweep(orgId);
        assert.lengthOf(
          yield* sql`SELECT waiting_id FROM avalon_waiting WHERE org_id = ${orgId} ORDER BY waiting_id`,
          1,
        );
        yield* Ref.set(current, { ...head, status: "done" as const });
        yield* pings.sweep(orgId);
        assert.deepStrictEqual(
          yield* sql`SELECT resolution FROM avalon_waiting WHERE org_id = ${orgId} ORDER BY waiting_id`,
          [{ resolution: "closed" }],
        );
        yield* TestClock.setTime(Date.parse("2026-11-02T15:00:00Z"));
        yield* pings.sweep(orgId);
        assert.lengthOf(
          yield* sql`SELECT item_id FROM avalon_ping_ledger WHERE org_id = ${orgId} ORDER BY day, person`,
          2,
        );
        yield* Ref.set(current, head);
        yield* pings.put(request);
        yield* pings.sweep(orgId);
        assert.deepStrictEqual(
          yield* sql`SELECT day FROM avalon_ping_ledger WHERE org_id = ${orgId} AND person = ${person} ORDER BY day`,
          // Nothing is asked again on a Sunday.
          [{ day: "2026-10-31" }, { day: "2026-11-02" }],
        );
      }).pipe(Effect.provide(layer(() => Ref.get(current))));
    }),
  );

  it.effect("escalates passively through quiet hours and closes deleted items", () =>
    Effect.gen(function* () {
      const deleted = yield* Ref.make(false);
      yield* Effect.gen(function* () {
        yield* seed;
        const pings = yield* Pings.AvalonPings;
        const sql = yield* SqlClient.SqlClient;
        yield* TestClock.setTime(Date.parse("2026-11-01T15:00:00Z"));
        yield* pings.put(request);
        yield* pings.sweep(orgId);
        yield* TestClock.setTime(Date.parse("2026-11-02T04:00:00Z"));
        yield* pings.sweep(orgId);
        // Same calendar day in America/New_York (still Nov 1, 23:00): already pinged today.
        assert.lengthOf(
          yield* sql`SELECT waiting_id FROM avalon_waiting WHERE org_id = ${orgId} ORDER BY waiting_id`,
          0,
        );
        yield* TestClock.setTime(Date.parse("2026-11-02T05:00:00Z"));
        yield* pings.sweep(orgId);
        const notices = yield* sql<{
          body: string;
        }>`SELECT body FROM avalon_messages WHERE org_id = ${orgId} AND chat_id = ${ownerChatId} ORDER BY seq`;
        assert.lengthOf(notices, 1);
        assert.include(avalonShownText(notices[0]!.body), "reviewer:");
        assert.lengthOf(
          yield* sql`SELECT item_id FROM avalon_ping_ledger WHERE org_id = ${orgId} ORDER BY day`,
          2,
        );
        yield* Ref.set(deleted, true);
        yield* pings.sweep(orgId);
        assert.deepStrictEqual(
          yield* sql`SELECT resolution FROM avalon_waiting WHERE org_id = ${orgId} ORDER BY waiting_id`,
          [{ resolution: "closed" }],
        );
        assert.lengthOf(
          yield* sql`SELECT item_id FROM avalon_ping_items WHERE org_id = ${orgId} AND stopped_at IS NULL ORDER BY item_id`,
          0,
        );
      }).pipe(
        Effect.provide(
          layer((id) =>
            Effect.gen(function* () {
              if (yield* Ref.get(deleted)) return yield* new Memory.MemoryNotFound({ orgId, id });
              return head;
            }),
          ),
        ),
      );
    }),
  );

  it.effect("uses owner dates, not UTC dates or 24-hour intervals, across fall-back", () =>
    Effect.gen(function* () {
      yield* seed;
      const pings = yield* Pings.AvalonPings;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_people SET quiet_hours_json = '{"from":"00:00","to":"00:00"}'
        WHERE org_id = ${orgId} AND person_id = ${person}`;
      yield* pings.put(request);
      for (const time of ["2026-11-01T04:30:00Z", "2026-11-02T04:30:00Z"]) {
        yield* TestClock.setTime(Date.parse(time));
        yield* pings.sweep(orgId);
      }
      assert.deepStrictEqual(
        yield* sql`SELECT day FROM avalon_ping_ledger WHERE org_id = ${orgId} ORDER BY day`,
        [{ day: "2026-11-01" }],
      );
      assert.lengthOf(
        yield* sql`SELECT waiting_id FROM avalon_waiting WHERE org_id = ${orgId} ORDER BY waiting_id`,
        0,
      );
      yield* TestClock.setTime(Date.parse("2026-11-02T05:00:00Z"));
      yield* pings.sweep(orgId);
      assert.deepStrictEqual(
        yield* sql`SELECT day FROM avalon_ping_ledger WHERE org_id = ${orgId} ORDER BY day`,
        [{ day: "2026-11-01" }, { day: "2026-11-02" }],
      );
      assert.lengthOf(
        yield* sql`SELECT waiting_id FROM avalon_waiting WHERE org_id = ${orgId} ORDER BY waiting_id`,
        1,
      );
    }).pipe(Effect.provide(layer())),
  );

  it.effect.each([
    {
      name: "overnight start",
      time: "2026-03-08T03:00:00Z",
      quiet: true,
      profile: { tz: "America/New_York", quiet_hours: { from: "22:00", to: "07:00" } },
    },
    { name: "overnight before end", time: "2026-03-08T10:59:00Z", quiet: true, profile: undefined },
    {
      name: "daytime quiet window",
      time: "2026-03-08T13:00:00Z",
      quiet: true,
      profile: { quiet_hours: { from: "08:00", to: "10:00" } },
    },
    {
      name: "equal bounds disable quiet hours",
      time: "2026-03-08T03:00:00Z",
      quiet: false,
      profile: { quiet_hours: { from: "00:00", to: "00:00" } },
    },
    {
      name: "DST quiet end",
      time: "2026-03-08T11:00:00Z",
      quiet: false,
      profile: { tz: "America/New_York", quiet_hours: { from: "22:00", to: "07:00" } },
    },
    {
      name: "invalid zone falls back",
      time: "2026-03-08T01:00:00Z",
      quiet: false,
      profile: { tz: "Invalid/Zone" },
    },
    { name: "missing person file", time: "2026-03-08T03:00:00Z", quiet: true, profile: undefined },
  ])("$name", (scenario) =>
    Effect.gen(function* () {
      yield* seed;
      const pings = yield* Pings.AvalonPings;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE avalon_people SET time_zone = ${scenario.profile?.tz ?? null},
        quiet_hours_json = ${scenario.profile?.quiet_hours === undefined ? null : JSON.stringify(scenario.profile.quiet_hours)}
        WHERE org_id = ${orgId} AND person_id = ${person}`;
      yield* TestClock.setTime(Date.parse(scenario.time));
      yield* pings.put(request);
      yield* pings.sweep(orgId);
      // Quiet hours mute alerts only; chases post immediately on every sweep.
      assert.lengthOf(
        yield* sql`SELECT item_id FROM avalon_ping_ledger WHERE org_id = ${orgId} ORDER BY item_id`,
        1,
      );
    }).pipe(Effect.provide(layer())),
  );
});
