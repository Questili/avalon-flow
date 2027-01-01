import * as NodeServices from "@effect/platform-node/NodeServices";
import { runsLate } from "./lead/cardTapDeliveries.ts";
import { withWorkLimitsForTest } from "./agentWorkLimits.testkit.ts";
import { assert, describe, it } from "@effect/vitest";
import {
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  AvalonWaitingId,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_HOST_TROUBLE_CARD,
  AvalonHostTroubleCard,
  type AvalonTroubleCause,
  type AvalonHostStatusRow,
} from "@t3tools/contracts/avalonHostCare";
import { AvalonEventId } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  AvalonTriggerFireId,
  AvalonTriggerFired,
  AvalonTriggerId,
} from "@t3tools/contracts/avalonTriggers";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { allTold, withNextTold } from "./bell/bell.testkit.ts";
import * as Statement from "effect/sql/Statement";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as Hub from "./chat/AvalonChatHub.ts";
import * as Repository from "./chat/AvalonChatRepository.ts";
import * as Chat from "./chat/AvalonChatService.ts";
import * as HostBackupCheck from "./host/backupCheck.ts";
import * as AvalonHostCare from "./host/AvalonHostCare.ts";
import * as OfflineCatchUp from "./host/offlineCatchUp.ts";
import { recordSkips } from "./host/offlineSkips.ts";
import { offlineCatchUpWords } from "./host/offlineWords.ts";
import { troubleCause, troubleDetail } from "./host/troubleCauses.ts";
import * as HostBackup from "./hostBackup.ts";
import * as AvalonEventQueue from "./lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "./persistence/AvalonPersistence.ts";
import { AvalonWakeupError } from "./lead/WakeupRunner.ts";
import { MemoryError, MemoryRecoveryHooks } from "./memory/Memory.ts";
import * as OwnerNotices from "./lead/OwnerNotices.ts";
import { makeMigratedSqliteLayer } from "./persistence/migratedSqlite.testkit.ts";
import { withFixtureClock } from "./fixtureClock.testkit.ts";

const HOUR = 60 * 60 * 1000;
const NOW = 1794009600000;
const orgId = AvalonOrgId.make("org-ambermill");
const encodeFire = Schema.encodeEffect(Schema.fromJsonString(AvalonTriggerFired));
const status = (fields: { ok: boolean; lastGoodAt: number | null; error?: string }) =>
  JSON.stringify({ ranAt: NOW, bytes: null, error: "", ...fields });

describe("backupProblem", () => {
  it("is quiet while the last good backup is at most 36 hours old, and names the last good one otherwise", () => {
    const cases: ReadonlyArray<
      readonly [string | undefined, { readonly lastGoodAt: number | null } | undefined]
    > = [
      [status({ ok: true, lastGoodAt: NOW - 36 * HOUR }), undefined],
      [
        status({ ok: false, lastGoodAt: NOW - 20 * HOUR, error: "the volume is not mounted." }),
        undefined,
      ],
      [status({ ok: true, lastGoodAt: NOW - 37 * HOUR }), { lastGoodAt: NOW - 37 * HOUR }],
      [
        status({
          ok: false,
          lastGoodAt: NOW - 72 * HOUR,
          error: "backup failed its integrity check.",
        }),
        { lastGoodAt: NOW - 72 * HOUR },
      ],
      [undefined, { lastGoodAt: null }],
      ["not json", { lastGoodAt: null }],
      [
        status({ ok: false, lastGoodAt: null, error: "no database at the data path." }),
        { lastGoodAt: null },
      ],
    ];
    for (const [file, told] of cases)
      assert.deepStrictEqual(HostBackup.backupProblem(file, NOW), told);
  });
});

/**
 * The host's commands, answered without running anything: `du` reads invented sizes (no test walks
 * a real folder), and the clean script isn't there. `seen` gets each command and its arguments.
 */
const fakeRunner = (seen: Array<ReadonlyArray<string>> = []) =>
  Layer.succeed(
    ProcessRunner.ProcessRunner,
    ProcessRunner.ProcessRunner.of({
      run: (input) =>
        Effect.sync(() => {
          seen.push([input.command, ...(input.args ?? [])]);
          const du = input.command === "du";
          return {
            stdout: du ? `1024\t${input.args?.at(-1) ?? ""}\n` : "",
            stderr: du ? "" : "not here",
            code: (du ? 0 : 127) as never,
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          };
        }),
    }),
  );

const config = (fields: Record<string, unknown>) =>
  ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true, ...fields }));
const sqlite = makeMigratedSqliteLayer();
const servicesWith = (
  fields: Record<string, unknown>,
  runner: Layer.Layer<ProcessRunner.ProcessRunner> = fakeRunner(),
  files: (fs: FileSystem.FileSystem) => FileSystem.FileSystem = (fs) => fs,
) =>
  AvalonHostCare.layerWithoutRunner.pipe(
    Layer.provide(runner),
    Layer.provideMerge(AvalonEventQueue.layer),
    Layer.provideMerge(Chat.layer),
    Layer.provideMerge(Hub.layer),
    Layer.provideMerge(Repository.layer),
    Layer.provideMerge(
      AvalonPersistence.layer.pipe(Layer.provideMerge(sqlite), Layer.provideMerge(config(fields))),
    ),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-host-backup-" })),
    Layer.provideMerge(
      Layer.effect(FileSystem.FileSystem, Effect.map(FileSystem.FileSystem, files)),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
const services = servicesWith({ AVALON_CHECKOUT: "/srv/avalon-current" });

// 10:00 in Kolkata, outside the owner's quiet hours (22:00 to 07:00 there).
const DAY_START = NOW + 4.5 * HOUR;
const daytimeServices = services.pipe(withFixtureClock(DAY_START));

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = DateTime.formatIso(DateTime.makeUnsafe(NOW));
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Ambermill', ${at})`;
  yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at,
      quiet_hours_json)
    VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, '{"from":"22:00","to":"07:00"}')`;
  yield* sql`INSERT INTO avalon_trigger_settings VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00',
    '02:00', 0, 1, '09:00', '{"from":"22:00","to":"07:00"}')`;
  for (const [agent, name, chat] of [
    ["chief", "Chief of staff", "rhea-chief"],
    ["finance", "Finance", "rhea-finance"],
  ] as const) {
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at, retired_at)
      VALUES (${agent}, ${orgId}, ${name}, 'lead', 'rhea', ${at}, NULL)`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES (${chat}, ${orgId}, 'direct', ${chat}, 0, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      VALUES (${`m-${chat}`}, ${orgId}, ${chat}, 'person', 'rhea', 'owner', ${at})`;
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
      VALUES (${agent}, ${orgId}, ${name}, 0, '{}', '[]', ${chat})`;
  }
});

const statusFor = (area: AvalonHostStatusRow["area"]) =>
  Effect.flatMap(AvalonHostCare.AvalonHostCare, (care) =>
    Effect.map(care.statusList(orgId), (rows) => rows.find((row) => row.area === area)!),
  );

const notices = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
    WHERE org_id = ${orgId} AND chat_id = 'rhea-chief' AND author_kind = 'system' ORDER BY seq`;
  return rows.map((row) => row.body);
});

it.effect.each(["retired", "none", "paused", "stopped"] as const)(
  "tells the owner once while every lead is %s, clears the notice on recovery, and tells a new episode again",
  (scenario) =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const down = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const at = DateTime.formatIso(DateTime.makeUnsafe(now));
        if (scenario === "paused")
          yield* sql`UPDATE avalon_agents SET paused_at = ${at} WHERE org_id = ${orgId}`;
        else if (scenario === "stopped")
          yield* sql`INSERT INTO avalon_org_state (org_id, paused, paused_at, paused_by)
            VALUES (${orgId}, 1, ${now}, 'rhea')
            ON CONFLICT (org_id) DO UPDATE SET paused = 1, paused_at = ${now}, paused_by = 'rhea'`;
        else yield* sql`UPDATE avalon_agents SET retired_at = ${at} WHERE org_id = ${orgId}`;
      });
      yield* down;
      if (scenario === "none") {
        const retiredAt = DateTime.formatIso(DateTime.makeUnsafe(DAY_START));
        yield* sql`UPDATE avalon_people SET access = 'owner' WHERE org_id = ${orgId} AND person_id = 'rhea'`;
        yield* sql`UPDATE avalon_chats SET archived_at = ${retiredAt} WHERE org_id = ${orgId}`;
        yield* sql`DELETE FROM avalon_leads WHERE org_id = ${orgId}`;
      }
      const messages = sql<{ body: string; resolvedAt: string | null }>`SELECT m.body,
        w.resolved_at AS "resolvedAt" FROM avalon_messages m
        JOIN avalon_waiting w ON w.org_id = m.org_id AND w.message_id = m.message_id
        WHERE m.org_id = ${orgId} AND m.message_id LIKE ${`${STORED_ID.noLead}%`}
        ORDER BY m.created_at, m.message_id`;
      const body =
        "No agent is running\n\nNobody is watching for you right now: Avalon Flow is stopped or every agent is paused or retired. Resume one, or add one, in Settings, Agents.";
      yield* HostBackupCheck.check();
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(yield* messages, [{ body, resolvedAt: null }]);
      // The same episode a day on: still the one notice.
      yield* TestClock.adjust("1 day");
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(yield* messages, [{ body, resolvedAt: null }]);
      if (scenario === "none")
        yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id)
          VALUES ('chief', ${orgId}, 'Chief of staff', 0, '{}', '[]', 'rhea-chief')`;
      if (scenario === "paused")
        yield* sql`UPDATE avalon_agents SET paused_at = NULL WHERE org_id = ${orgId} AND agent_id = 'chief'`;
      else if (scenario === "stopped")
        yield* sql`UPDATE avalon_org_state SET paused = 0, paused_at = NULL, paused_by = NULL WHERE org_id = ${orgId}`;
      else
        yield* sql`UPDATE avalon_agents SET retired_at = NULL WHERE org_id = ${orgId} AND agent_id = 'chief'`;
      const rhea = { _tag: "person" as const, orgId, personId: AvalonPersonId.make("rhea") };
      const list = yield* Stream.toQueue(
        (yield* Chat.AvalonChatService).subscribeChats([rhea], {}),
        {
          capacity: "unbounded",
        },
      );
      const first = yield* Queue.take(list);
      const unreadIn = (chats: ReadonlyArray<{ chatId: string; unread: number }>) =>
        chats.find((chat) => chat.chatId === "rhea-chief")?.unread;
      const care = yield* AvalonHostCare.AvalonHostCare;
      if (scenario === "retired") {
        assert.strictEqual(first._tag === "snapshot" ? unreadIn(first.chats) : null, 0);
        assert.strictEqual(
          first._tag === "snapshot"
            ? first.chats.find((row) => row.chatId === "rhea-chief")?.lastMessageAt
            : undefined,
          null,
        );
        assert.strictEqual(
          first._tag === "snapshot"
            ? first.chats.find((row) => row.chatId === "rhea-chief")?.lastMessage
            : undefined,
          null,
        );
      }
      const notices = (yield* care.status(orgId, rhea.personId)).notices;
      assert.isTrue(notices?.some((item) => item.body === body && item.waiting));
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
        VALUES ('other', ${orgId}, 'other', 'Other', ${DateTime.formatIso(DateTime.makeUnsafe(NOW))}, 'co_owner')`;
      assert.deepStrictEqual((yield* care.status(orgId, AvalonPersonId.make("other"))).notices, []);
      yield* TestClock.adjust("1 day");
      // A good backup, so the check posts nothing new and the row changes only by the notice.
      yield* (yield* FileSystem.FileSystem).writeFileString(
        (yield* Path.Path).join(
          (yield* ServerConfig.ServerConfig).stateDir,
          HostBackup.BACKUP_STATUS_FILE,
        ),
        status({ ok: true, lastGoodAt: DAY_START + 2 * 24 * HOUR }),
      );
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(
        (yield* messages).map((message) => [message.body, message.resolvedAt !== null]),
        [[body, true]],
      );
      // Settling the notice keeps the open chat list and badge quiet.
      if (scenario === "retired") {
        const event = yield* Queue.take(list);
        assert.strictEqual(event._tag, "waiting");
        const after = yield* Stream.runHead(
          (yield* Chat.AvalonChatService).subscribeChats([rhea], {}),
        );
        assert.strictEqual(
          Option.isSome(after) && after.value._tag === "snapshot"
            ? unreadIn(after.value.chats)
            : null,
          0,
        );
        assert.isTrue(
          (yield* care.status(orgId, rhea.personId)).notices?.some(
            (item) => item.body === body && !item.waiting,
          ),
        );
      }
      // Down again the same day: a new episode, told again.
      yield* TestClock.adjust("1 hour");
      yield* down;
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(
        (yield* messages).map((message) => message.resolvedAt === null),
        [false, true],
      );
    }).pipe(Effect.scoped, Effect.provide(daytimeServices)),
);

it.effect("one lead awake, with the others paused, is no notice", () =>
  Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    const at = DateTime.formatIso(DateTime.makeUnsafe(DAY_START));
    yield* sql`UPDATE avalon_agents SET paused_at = ${at} WHERE org_id = ${orgId} AND agent_id = 'chief'`;
    yield* HostBackupCheck.check();
    const told = yield* sql`SELECT 1 FROM avalon_messages
      WHERE org_id = ${orgId} AND message_id LIKE ${`${STORED_ID.noLead}%`} ORDER BY message_id`;
    assert.lengthOf(told, 0);
  }).pipe(Effect.provide(daytimeServices)),
);

it.effect(
  "a new company that has never had an agent is not failing, and its owner isn't told",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM avalon_leads WHERE org_id = ${orgId}`;
      yield* sql`DELETE FROM avalon_agents WHERE org_id = ${orgId}`;
      yield* HostBackupCheck.check();
      assert.strictEqual((yield* statusFor("agents")).state, "ok");
      const told = yield* sql`SELECT 1 FROM avalon_messages
      WHERE org_id = ${orgId} AND message_id LIKE ${`${STORED_ID.noLead}%`} ORDER BY message_id`;
      assert.lengthOf(told, 0);
    }).pipe(Effect.provide(daytimeServices)),
);

it.effect(
  "tells the owner once the nightly dream has failed three nights in a row, outside quiet hours, and closes it when a night succeeds",
  () =>
    Effect.gen(function* () {
      // 23:00 in Kolkata: inside the owner's quiet hours.
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const night = (day: number, status: "failed" | "succeeded", failure: string | null) =>
        sql`INSERT INTO avalon_dream_runs (org_id, owner_date, dream_id, full, status, branch, head,
            material_from, material_until, failure, started_at, ended_at)
          VALUES (${orgId}, ${`2026-11-${day}`}, ${`dream_${day}`}, 0, ${status}, ${`dream/${day}`},
            ${status === "succeeded" ? "abc" : null}, 0, ${NOW}, ${failure}, ${NOW}, ${NOW})`;
      const told = sql<{ body: string; resolvedAt: string | null }>`SELECT m.body,
          w.resolved_at AS "resolvedAt" FROM avalon_messages m
        JOIN avalon_waiting w ON w.org_id = m.org_id AND w.message_id = m.message_id
        WHERE m.org_id = ${orgId} AND m.message_id LIKE ${`${STORED_ID.dreamFailed}%`}
        ORDER BY m.created_at, m.message_id`;
      const failure = `relationships/kestrel.md claims agent from ${STORED_ID.dreamAuthor}; the source was owner from rhea\nrelationships/kestrel.md quote: invented`;
      yield* night(10, "succeeded", null);
      yield* HostBackupCheck.check();
      assert.propertyVal(yield* statusFor("memory_nightly"), "state", "ok");
      yield* night(11, "failed", failure);
      yield* night(12, "failed", failure);
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(yield* told, []);
      yield* night(13, "failed", failure);
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(yield* told, []);
      assert.deepInclude(yield* statusFor("memory_nightly"), { state: "failing", action: null });
      // 10:00 the next morning.
      yield* TestClock.adjust(11 * HOUR);
      yield* HostBackupCheck.check();
      yield* HostBackupCheck.check();
      const body = `Avalon Flow's nightly memory update has failed three nights in a row\n\nEach night it reads the day and writes down what is worth remembering. That has not finished for three nights, so nothing new was remembered from them. Nothing it already remembered was lost, and tonight it will read those days again.\n\nFor whoever looks after it, the last night stopped on: A memory note claims agent from ${STORED_ID.dreamAuthor}; the source was owner from rhea.`;
      assert.deepStrictEqual(yield* told, [{ body, resolvedAt: null }]);
      yield* night(14, "failed", "The dream session failed");
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(yield* told, [{ body, resolvedAt: null }]);
      yield* night(15, "succeeded", null);
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(
        (yield* told).map((row) => row.resolvedAt !== null),
        [true],
      );
      assert.propertyVal(yield* statusFor("memory_nightly"), "state", "ok");
      for (const day of [16, 17, 18]) yield* night(day, "failed", failure);
      yield* HostBackupCheck.check();
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(
        (yield* told).map((row) => ({ body: row.body, open: row.resolvedAt === null })),
        [
          { body, open: false },
          { body, open: true },
        ],
      );
    }).pipe(Effect.provide(services.pipe(withFixtureClock(DAY_START + 13 * HOUR)))),
);

it.effect.each(["recovered", "cutoff", "consumed"] as const)(
  "shows a failed nightly update once no retry remains (%s)",
  (outcome) =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const start = yield* Clock.currentTimeMillis;
      const ownerDate = "2026-11-11";
      const dueAt = "2026-11-10T20:30:00.000Z";
      const fireId = AvalonTriggerFireId.make("fixture-dream");
      const payload = yield* encodeFire({
        fireId,
        orgId,
        dueAt,
        firedAt: dueAt,
        lateByMs: 0,
        payload: {
          kind: "time",
          triggerId: AvalonTriggerId.make("routine:dream_full"),
          subject: { type: "routine", routine: "dream_full" },
        },
      });
      yield* sql`INSERT INTO avalon_trigger_inbox (fire_id, org_id, payload_json, received_at)
        VALUES (${fireId}, ${orgId}, ${payload}, ${Date.parse(dueAt)})`;
      yield* sql`INSERT INTO avalon_dream_runs
        (org_id, owner_date, dream_id, full, status, branch, material_from, material_until, failure, started_at, ended_at)
        VALUES (${orgId}, ${ownerDate}, 'fixture', 1, 'failed', ${`dream/${ownerDate}`},
          0, ${start}, 'memory-write:dream-remote', ${Date.parse(dueAt)}, ${start})`;
      const told = sql<{ body: string }>`SELECT body FROM avalon_messages
        WHERE org_id = ${orgId} AND message_id LIKE ${`${STORED_ID.dreamFailed}%`} ORDER BY message_id`;

      yield* HostBackupCheck.check();
      assert.deepStrictEqual(yield* told, []);
      if (outcome === "recovered") {
        yield* sql`UPDATE avalon_dream_runs SET status = 'succeeded', head = 'abc', failure = NULL
          WHERE org_id = ${orgId} AND owner_date = ${ownerDate}`;
      }
      if (outcome !== "cutoff")
        yield* sql`UPDATE avalon_trigger_inbox SET consumed_at = ${start}
          WHERE org_id = ${orgId} AND fire_id = ${fireId}`;
      if (outcome !== "consumed") yield* TestClock.adjust("1 hour");
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(yield* told, []);
      assert.deepInclude(yield* statusFor("memory_nightly"), {
        state: outcome === "recovered" ? "ok" : "failing",
        action: null,
      });
    }).pipe(
      withWorkLimitsForTest(true),
      Effect.provide(services.pipe(withFixtureClock(Date.parse("2026-11-11T01:30:00Z")))),
    ),
);

it.effect("a nightly memory refusal tells the owner once per actionable cause", () =>
  Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    const night = (day: number, failure: string | null) =>
      sql`INSERT INTO avalon_dream_runs (org_id, owner_date, dream_id, full, status, branch, head,
          material_from, material_until, failure, started_at, ended_at)
        VALUES (${orgId}, ${`2026-11-${day}`}, ${`dream_${day}`}, 0,
          ${failure === null ? "succeeded" : "failed"}, ${`dream/${day}`},
          ${failure === null ? "abc" : null}, 0, ${NOW},
          ${failure}, ${NOW}, ${NOW})`;
    const told = sql<{ body: string; resolvedAt: string | null }>`SELECT m.body,
        w.resolved_at AS "resolvedAt" FROM avalon_messages m
      JOIN avalon_waiting w ON w.org_id = m.org_id AND w.message_id = m.message_id
      WHERE m.org_id = ${orgId} AND m.message_id LIKE ${`${STORED_ID.dreamFailed}%`}
      ORDER BY m.seq`;
    const checkout = "MemoryCheckoutInvalid: fixture private path";
    const setup = "memory-write:setup";
    yield* night(11, checkout);
    yield* HostBackupCheck.check();
    assert.lengthOf(yield* told, 1);
    yield* night(12, checkout);
    yield* HostBackupCheck.check();
    assert.lengthOf(yield* told, 1);
    yield* night(13, setup);
    yield* HostBackupCheck.check();
    assert.deepStrictEqual(
      (yield* told).map(({ resolvedAt }) => resolvedAt === null),
      [true, true],
    );
    yield* night(14, checkout);
    yield* HostBackupCheck.check();
    assert.lengthOf(yield* told, 2);
    yield* night(15, null);
    yield* HostBackupCheck.check();
    assert.deepStrictEqual(
      (yield* told).map(({ resolvedAt }) => resolvedAt === null),
      [false, false],
    );
    yield* night(16, setup);
    yield* HostBackupCheck.check();
    const rows = yield* told;
    assert.deepStrictEqual(
      rows.map(({ resolvedAt }) => resolvedAt === null),
      [false, false, true],
    );
    assert.include(rows[0]?.body, "copy of memory on this server");
    assert.include(rows[1]?.body, "isn't set up");
    for (const { body } of rows) {
      assert.notInclude(body, "fixture private");
      assert.notInclude(body, "Error");
      assert.notInclude(body, "MemoryCheckoutInvalid");
    }
  }).pipe(Effect.provide(daytimeServices)),
);

it.effect.each(["deleted-quotes", "online-copy"] as const)(
  "background %s refusals open one silent notice in the owner's private chat",
  (operation) =>
    Effect.gen(function* () {
      yield* seed;
      const sql = yield* SqlClient.SqlClient;
      const { writeEpisode } = yield* MemoryRecoveryHooks;
      if (writeEpisode === undefined) return assert.fail("Missing memory notices");
      const refusal = "storage";
      const area = operation === "online-copy" ? "memory_online" : "memory_writes";
      assert.propertyVal(yield* statusFor(area), "state", "ok");
      const at = yield* Clock.currentTimeMillis;
      yield* writeEpisode(orgId, operation, "remote");
      assert.deepInclude(yield* statusFor(area), {
        state: "failing",
        since: DateTime.formatIso(DateTime.makeUnsafe(at)),
        action: null,
      });
      assert.isEmpty(yield* notices);
      yield* Effect.all(
        [writeEpisode(orgId, operation, refusal), writeEpisode(orgId, operation, refusal)],
        { concurrency: "unbounded", discard: true },
      );
      if (operation === "online-copy") {
        const rows = yield* sql<{ body: string }>`SELECT body FROM avalon_messages
        WHERE org_id = ${orgId} AND message_id LIKE ${`${STORED_ID.memoryWrite}%`}`;
        assert.deepStrictEqual(rows, [
          {
            body: "Avalon Flow couldn't save the standing rules. Avalon Flow couldn't read or write what a memory update needed. Ask whoever looks after Avalon Flow to check it.",
          },
        ]);
      }
      yield* writeEpisode(orgId, operation, "scanner");
      yield* writeEpisode(orgId, operation, refusal);
      const rows = sql<{ chatId: string; person: string; silent: number; open: number }>`SELECT
        m.chat_id AS "chatId", w.person_id AS person, m.silent,
        w.resolved_at IS NULL AS open
      FROM avalon_messages m JOIN avalon_waiting w
        ON w.org_id = m.org_id AND w.message_id = m.message_id
      WHERE m.org_id = ${orgId} AND m.message_id LIKE ${`${STORED_ID.memoryWrite}%`}
      ORDER BY m.seq`;
      assert.deepStrictEqual(yield* rows, [
        { chatId: "rhea-chief", person: "rhea", silent: 1, open: 1 },
      ]);
      const chat = yield* Chat.AvalonChatService;
      const [answered] = yield* sql<{ waitingId: string }>`SELECT waiting_id AS "waitingId"
      FROM avalon_waiting WHERE org_id = ${orgId} AND message_id LIKE ${`${STORED_ID.memoryWrite}%:${refusal}:%`}`;
      if (answered === undefined) return assert.fail("Missing owner notice");
      yield* chat.resolveNotice({
        orgId,
        waitingId: AvalonWaitingId.make(answered.waitingId),
        resolution: "answered",
      });
      yield* writeEpisode(orgId, operation, refusal);
      assert.deepStrictEqual(
        (yield* rows).map(({ open }) => open),
        [0],
      );
      yield* TestClock.adjust("1 minute");
      yield* writeEpisode(orgId, operation, undefined);
      assert.deepInclude(yield* statusFor(area), {
        state: "ok",
        since: DateTime.formatIso(DateTime.makeUnsafe(at + 60_000)),
      });
      assert.deepStrictEqual(
        (yield* rows).map(({ open }) => open),
        [0],
      );
      yield* writeEpisode(orgId, operation, refusal);
      assert.deepStrictEqual(
        (yield* rows).map(({ open }) => open),
        [1],
      );
      assert.propertyVal(yield* statusFor(area), "state", "failing");
    }).pipe(
      Effect.provide(
        OwnerNotices.layer.pipe(
          Layer.provideMerge(services),
          withFixtureClock(DAY_START + 13 * HOUR),
        ),
      ),
    ),
);

const decodeCard = Schema.decodeUnknownSync(Schema.fromJsonString(AvalonHostTroubleCard));
const cards = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ state: string; closed: string | null; awaiting: string }>`SELECT
      state_json AS state, closed_at AS closed, awaiting_json AS awaiting FROM avalon_widgets
    WHERE org_id = ${orgId} AND type = ${AVALON_HOST_TROUBLE_CARD} ORDER BY widget_id`;
  return rows.map((row) => ({
    ...decodeCard(row.state),
    open: row.closed === null,
    awaiting: row.awaiting,
  }));
});

it.effect(
  "keeps one backup notice open outside quiet hours, and closes it once a backup is good",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const fs = yield* FileSystem.FileSystem;
      const file = (yield* Path.Path).join(
        (yield* ServerConfig.ServerConfig).stateDir,
        HostBackup.BACKUP_STATUS_FILE,
      );
      yield* fs.writeFileString(file, status({ ok: true, lastGoodAt: NOW }));
      yield* HostBackupCheck.check();
      assert.propertyVal(yield* statusFor("backup"), "state", "ok");
      yield* fs.writeFileString(file, status({ ok: false, lastGoodAt: null }));
      // The status changes in quiet hours and the chat notice waits until morning.
      yield* TestClock.adjust("1 minute");
      yield* HostBackupCheck.check();
      assert.deepInclude(yield* statusFor("backup"), {
        state: "failing",
        since: DateTime.formatIso(DateTime.makeUnsafe(NOW + 60_000)),
      });
      assert.lengthOf(yield* cards, 0);
      yield* TestClock.setTime(DAY_START);
      yield* HostBackupCheck.check();
      yield* HostBackupCheck.check();
      yield* TestClock.adjust(24 * HOUR);
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(
        (yield* cards).map((card) => [
          card.cause,
          card.open,
          card.backupConfigured,
          card.lastGoodAt,
        ]),
        [["backup", true, false, undefined]],
      );
      assert.lengthOf(yield* notices, 1);
      // An old good backup: the same notice, now naming it.
      const lastGood = NOW - 24 * HOUR;
      yield* fs.writeFileString(
        file,
        status({ ok: false, lastGoodAt: lastGood, error: "the volume is not mounted." }),
      );
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(
        (yield* cards).map((card) => [card.open, card.lastGoodAt]),
        [[true, DateTime.formatIso(DateTime.makeUnsafe(lastGood))]],
      );
      yield* fs.writeFileString(file, status({ ok: true, lastGoodAt: DAY_START + 24 * HOUR }));
      yield* HostBackupCheck.check();
      assert.deepStrictEqual(
        (yield* cards).map((card) => card.open),
        [false],
      );
      assert.propertyVal(yield* statusFor("backup"), "state", "ok");
      assert.lengthOf(yield* notices, 1);
    }).pipe(Effect.provide(services.pipe(withFixtureClock(NOW)))),
);

it.effect(
  "measures Avalon's folders once an hour of use, not once for every hour the clock passed",
  () => {
    const seen: Array<ReadonlyArray<string>> = [];
    const walks = () => seen.filter(([command]) => command === "du").length;
    return Effect.gen(function* () {
      const care = yield* AvalonHostCare.AvalonHostCare;
      // Starting up measures (data, temporary files, builds, update backups), and so does the first
      // look once the clock is a day on.
      yield* care.status(orgId);
      yield* TestClock.adjust("1 minute");
      const looked = walks();
      assert.isAtMost(looked, 8);
      // A day passes with nobody looking: nothing walks.
      yield* TestClock.adjust(24 * HOUR);
      assert.strictEqual(walks(), looked);
      // Two looks an hour on measure once between them.
      yield* care.status(orgId);
      yield* care.status(orgId);
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(walks(), looked + 4);
    }).pipe(
      Effect.provide(
        servicesWith({ AVALON_CHECKOUT: "/srv/avalon-current" }, fakeRunner(seen)).pipe(
          withFixtureClock(NOW),
        ),
      ),
    );
  },
);

// The shape a wake-up failed with on a host whose /tmp quota was full.
const wakeupFailure = (errno: number, code: string) =>
  Cause.fail(
    new AvalonWakeupError({
      orgId,
      agentId: AvalonAgentId.make("chief"),
      cause: new MemoryError({
        orgId,
        operation: "prepareWakeup",
        cause: PlatformError.systemError({
          _tag: "Unknown",
          module: "FileSystem",
          method: "writeFile",
          pathOrDescriptor: "/tmp/avalon-x/config",
          cause: Object.assign(new Error(code), { errno, code, syscall: "open" }),
        }),
      }),
    }),
  );
const provider = (fields: {
  class:
    | "usage_limit"
    | "provider_error"
    | "transport_error"
    | "permission_error"
    | "validation_error"
    | "unknown";
  message: string;
  code?: string | null;
  resetAt?: string;
}) => ({ code: null, retryable: null, ...fields });

describe("usingText", () => {
  const GB = 1000 ** 3;
  const usage = (temporary: number, builds: number | null, backups: number | null) => ({
    temporary: temporary * GB,
    builds: builds === null ? null : builds * GB,
    backups: backups === null ? null : backups * GB,
    data: 3 * GB,
    measuredAt: "2026-11-22T09:00:00.000Z",
  });

  it("splits the space as Settings does, and says plainly when Avalon can't make room alone", () => {
    assert.strictEqual(
      AvalonHostCare.usingText(usage(40, 10, 20), { freeBytes: 0, totalBytes: 100 * GB }),
      "What's using the space: temporary files 40 GB, Avalon Flow's data 33 GB, everything else on this computer 27 GB.",
    );
    assert.strictEqual(
      AvalonHostCare.usingText(usage(1, null, 2), { freeBytes: 0, totalBytes: 200 * GB }),
      "What's using the space: everything else on this computer 194 GB, Avalon Flow's data 5.0 GB, temporary files 1.0 GB. Avalon Flow can't free this by itself: it can clear about 3.0 GB of the 200 GB in use. Whoever set up Avalon Flow's computer can make room.",
    );
    assert.strictEqual(AvalonHostCare.usingText(null, undefined), undefined);
  });
});

describe("troubleCause", () => {
  it("reads each cause from the failure's own chain, and an unknown one stays unknown", () => {
    const cases: ReadonlyArray<readonly [unknown, AvalonTroubleCause]> = [
      [wakeupFailure(-122, "Unknown system error -122"), "space"],
      [wakeupFailure(-28, "ENOSPC"), "space"],
      [
        provider({
          class: "provider_error",
          message: "Error: ENOSPC: no space left on device, write",
        }),
        "space",
      ],
      [
        provider({ class: "provider_error", message: "Disk quota exceeded (os error 122)" }),
        "space",
      ],
      [
        provider({
          class: "provider_error",
          message: "Invalid API key",
          code: "authentication_failed",
        }),
        "signin",
      ],
      [
        provider({ class: "permission_error", message: "Forbidden", code: "api_error_403" }),
        "access",
      ],
      [
        provider({
          class: "provider_error",
          message: "model: claude-x not found",
          code: "api_error_404",
        }),
        "model",
      ],
      [
        provider({
          class: "provider_error",
          message: "Claude Code: program exited before the turn started",
        }),
        "program",
      ],
      [
        provider({
          class: "usage_limit",
          message: "Claude API rate limit reached. Try again later.",
          code: "api_error_429",
          resetAt: "2026-11-07T06:00:00.000Z",
        }),
        "usage_limit",
      ],
      [provider({ class: "transport_error", message: "stream disconnected" }), "unreachable"],
      [
        provider({ class: "provider_error", message: "Overloaded", code: "api_error_529" }),
        "unreachable",
      ],
      // Non-Claude 401/403/5xx/529 failures across Codex, OpenCode, and Antigravity.
      [
        provider({ class: "provider_error", message: "Unauthorized", code: "unauthorized" }),
        "signin",
      ],
      [
        provider({
          class: "provider_error",
          message: "API key invalid",
          code: "ProviderAuthError",
        }),
        "signin",
      ],
      [
        provider({
          class: "provider_error",
          message: "The model provider failed the request (HTTP 401).",
          code: "APIError",
        }),
        "signin",
      ],
      [
        provider({
          class: "provider_error",
          message: "Request had invalid authentication credentials.",
          code: "UNAUTHENTICATED",
        }),
        "signin",
      ],
      [
        provider({ class: "provider_error", message: "Access denied", code: "forbidden" }),
        "access",
      ],
      [
        provider({
          class: "provider_error",
          message: "The model provider failed the request (HTTP 403).",
          code: "APIError",
        }),
        "access",
      ],
      [
        provider({
          class: "provider_error",
          message: "Caller does not have permission",
          code: "PERMISSION_DENIED",
        }),
        "access",
      ],
      [
        provider({
          class: "provider_error",
          message: "unexpected status 502 Bad Gateway",
          code: "responseStreamDisconnected",
        }),
        "unreachable",
      ],
      [
        provider({
          class: "provider_error",
          message: "The model provider failed the request (HTTP 503).",
          code: "APIError",
        }),
        "unreachable",
      ],
      [
        provider({
          class: "provider_error",
          message: "The model provider failed the request (HTTP 529).",
          code: "APIError",
        }),
        "unreachable",
      ],
      [
        provider({
          class: "provider_error",
          message: "The model provider failed the request (HTTP 530).",
          code: "APIError",
        }),
        "unreachable",
      ],
      [
        provider({
          class: "provider_error",
          message: "Upstream failure (HTTP status: 599).",
          code: "APIError",
        }),
        "unreachable",
      ],
      [
        provider({
          class: "provider_error",
          message: "Backend overloaded",
          code: "502 Bad Gateway",
        }),
        "unreachable",
      ],
      [
        provider({
          class: "provider_error",
          message: "The service is currently unavailable.",
          code: "UNAVAILABLE",
        }),
        "unreachable",
      ],
      [
        provider({
          class: "provider_error",
          message: "Internal error encountered.",
          code: "INTERNAL",
        }),
        "unreachable",
      ],
      [wakeupFailure(-61, "ECONNREFUSED"), "unreachable"],
      [wakeupFailure(-13, "EACCES"), "unknown"],
      // SQLite says so when its database, or the disk under it, is full.
      [Cause.die(new Error("database or disk is full")), "space"],
      [Cause.die(new Error("provider exited")), "unknown"],
      [
        provider({ class: "provider_error", message: "Something odd", code: "api_error_400" }),
        "unknown",
      ],
      [
        provider({
          class: "validation_error",
          message: "Validation error: 500 characters maximum",
          code: null,
        }),
        "unknown",
      ],
      [
        provider({
          class: "provider_error",
          message: "Validation error: 500 characters maximum",
          code: null,
        }),
        "unknown",
      ],
      [
        provider({
          class: "unknown",
          message: "Input error: 401 items exceeds limit",
          code: null,
        }),
        "unknown",
      ],
      [
        provider({
          class: "unknown",
          message: "Input error: 403 bytes maximum",
          code: null,
        }),
        "unknown",
      ],
      [
        provider({
          class: "validation_error",
          message: "HTTP 503 Service Unavailable",
          code: null,
        }),
        "unknown",
      ],
      // Out of credit, in each provider's own words: Claude Code, Codex, Gemini, OpenCode.
      ...(
        [
          ["provider_error", "Claude Code: Credit balance is too low", "api_error_400"],
          [
            "usage_limit",
            "Quota exceeded. Check your plan and billing details.",
            "usageLimitExceeded",
          ],
          ["usage_limit", "Project spend limit reached", "project_spend_limit_exceeded"],
          [
            "usage_limit",
            "Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and billing.",
            null,
          ],
          ["provider_error", "Payment required", "402"],
          [
            "provider_error",
            "Insufficient balance. Manage your billing here: https://x.example",
            null,
          ],
        ] as const
      ).map(
        ([failed, message, code]) =>
          [provider({ class: failed, message, code }), "no_credit"] as const,
      ),
      // A plan's own limit, and Gemini's rate limit, which pass by themselves.
      [
        provider({ class: "usage_limit", message: "You've hit your usage limit.", code: null }),
        "usage_limit",
      ],
      [
        provider({
          class: "usage_limit",
          message:
            "You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: requests, limit: 20. Please retry in 31.2s.",
          code: "429",
        }),
        "usage_limit",
      ],
      [null, "unknown"],
    ];
    for (const [failure, cause] of cases) assert.strictEqual(troubleCause(failure), cause);
    assert.strictEqual(
      troubleDetail(Cause.die(new Error("provider exited\nat line 2"))),
      "provider exited",
    );
  });
});

// Held as a trouble holds a turn: until a time still ahead.
const HELD_UNTIL = DAY_START + 5 * 60_000;
const queued = (eventId: string, agent: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_events (event_id, org_id, agent_id, tag, priority, json, received_at,
        queued_at, state, not_before, attempts)
      VALUES (${eventId}, ${orgId}, ${agent}, 'chat.message', 'P1', '{}', ${NOW}, ${NOW}, 'queued',
        ${HELD_UNTIL}, 0)`;
    return AvalonEventId.make(eventId);
  });

it.effect("makes one notice per cause whose count goes up, and closes it when a turn runs", () =>
  Effect.gen(function* () {
    yield* seed;
    const care = yield* AvalonHostCare.AvalonHostCare;
    const sql = yield* SqlClient.SqlClient;
    const chief = AvalonAgentId.make("chief");
    const finance = AvalonAgentId.make("finance");
    const first = yield* queued("e1", "chief");
    const second = yield* queued("e2", "finance");
    const hub = yield* Hub.AvalonChatHub;
    const chatEvents = yield* Stream.toQueue(yield* hub.subscribeAll, { capacity: "unbounded" });
    yield* care.failed({ orgId, agentId: chief, cause: "space", eventIds: [first] });
    const posted = yield* Queue.take(chatEvents);
    const changed = yield* Queue.take(chatEvents);
    if (posted.type !== "message.posted" || changed.type !== "widget.updated")
      return assert.fail("The held-turn card did not publish its message and widget");
    assert.strictEqual(posted.message.chatId, "rhea-chief");
    assert.strictEqual(changed.widget.chatId, posted.message.chatId);
    assert.strictEqual(changed.widget.widgetId, posted.message.widgetId);

    // The same turn failing again holds nothing new.
    yield* care.failed({ orgId, agentId: chief, cause: "space", eventIds: [first] });
    yield* care.failed({ orgId, agentId: finance, cause: "space", eventIds: [second] });
    yield* care.failed({ orgId, agentId: finance, cause: "signin", eventIds: [second] });
    assert.deepStrictEqual(
      (yield* cards).map((card) => [
        card.cause,
        card.count,
        card.agents.map((one) => one.name),
        card.open,
        card.awaiting,
      ]),
      [
        ["signin", 1, ["Finance"], true, "[]"],
        ["space", 2, ["Chief of staff", "Finance"], true, "[]"],
      ],
    );
    // Two notices, each one message: one push each, however many turns they count. The message
    // says what is wrong; the card carries the count and the way out.
    // The space message goes on to read this computer's real disk; usingText's own test pins that.
    const [spaceNotice, signinNotice] = (yield* notices).toSorted();
    assert.isTrue(
      spaceNotice?.startsWith(
        "Avalon Flow's computer ran out of space, so Chief of staff couldn't work.",
      ),
    );
    assert.strictEqual(
      signinNotice,
      "The AI account behind Finance is signed out, so it couldn't work.",
    );
    assert.isTrue(yield* care.troubleOpen(orgId, "space"));
    // A scheduled task's "couldn't finish" line says why, from the open notice.
    assert.strictEqual((yield* care.causeFor(orgId, chief))?.cause, "space");
    // Chief of staff ran a turn: space is back for everyone, but Finance is still signed out.
    yield* care.succeeded(orgId, chief);
    assert.isUndefined(yield* care.causeFor(orgId, chief));
    // Closed, its held turns woken: none has run yet, and the notice says only what has.
    assert.deepStrictEqual(
      (yield* cards).map((card) => [card.cause, card.open, card.closed?.ran]),
      [
        ["signin", true, undefined],
        ["space", false, 0],
      ],
    );
    const events = yield* sql<{ eventId: string; notBefore: number }>`SELECT event_id AS "eventId",
      not_before AS "notBefore" FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`;
    // Finance's turn is held by the sign-in trouble it hit last, so space coming back leaves it.
    assert.deepStrictEqual(events, [
      { eventId: "e1", notBefore: DAY_START },
      { eventId: "e2", notBefore: HELD_UNTIL },
    ]);
    // A new failure for space after it closed opens a fresh notice.
    yield* care.failed({ orgId, agentId: chief, cause: "space", eventIds: [first] });
    assert.deepStrictEqual(
      (yield* cards).map((card) => [card.cause, card.open]),
      [
        ["signin", true],
        ["space", false],
        ["space", true],
      ],
    );
    // Try again runs exactly the held turns; they stay listed until a turn proves the cause gone.
    yield* sql`UPDATE avalon_events SET not_before = ${DAY_START + HOUR}`;
    assert.deepStrictEqual(yield* care.retry(orgId), { requeued: 2 });
    // Try again ran the held turn before a turn proved space back: it counts as run, as a turn
    // the first notice held counts once it has finished.
    yield* sql`UPDATE avalon_events SET state = 'done' WHERE event_id = ${first}`;
    yield* care.succeeded(orgId, chief);
    assert.deepStrictEqual(
      (yield* cards).filter((card) => card.cause === "space").map((card) => card.closed?.ran),
      [0, 1],
    );
  }).pipe(Effect.provide(daytimeServices)),
);

// Two turns of one agent: the later fails signed out while the earlier still works. The earlier
// finishing proves nothing about the sign-in; a turn that started after the failure does.
it.effect("a turn that started before a sibling's sign-in failure leaves the trouble open", () =>
  Effect.gen(function* () {
    yield* seed;
    const care = yield* AvalonHostCare.AvalonHostCare;
    const sql = yield* SqlClient.SqlClient;
    const finance = AvalonAgentId.make("finance");
    const held = yield* queued("e2", "finance");
    const now = yield* Clock.currentTimeMillis;
    yield* sql`INSERT INTO avalon_wakeups (org_id, wakeup_id, agent_id, model, started_at, ended_at,
        status, event_ids)
      VALUES (${orgId}, 'signed-out', 'finance', 'test', ${now + 1}, ${now + 2}, 'failed', '[]')`;
    yield* care.failed({ orgId, agentId: finance, cause: "signin", eventIds: [held] });
    yield* care.succeeded(orgId, finance, now);
    assert.isTrue(yield* care.troubleOpen(orgId, "signin"));
    assert.deepStrictEqual(
      yield* sql`SELECT held_by IS NOT NULL AS held FROM avalon_events WHERE event_id = ${held}`,
      [{ held: 1 }],
    );
    yield* care.succeeded(orgId, finance, now + 3);
    assert.isFalse(yield* care.troubleOpen(orgId, "signin"));
  }).pipe(Effect.provide(daytimeServices)),
);

it.effect("tells the owner once when a quiet retry becomes work they must restart", () =>
  Effect.gen(function* () {
    yield* seed;
    const care = yield* AvalonHostCare.AvalonHostCare;
    const sql = yield* SqlClient.SqlClient;
    const eventId = yield* queued("out-of-retries", "chief");
    const failure = {
      orgId,
      agentId: AvalonAgentId.make("chief"),
      cause: "unknown" as const,
      eventIds: [eventId],
    };
    assert.propertyVal(yield* statusFor("agents"), "state", "ok");
    yield* care.failed(failure);
    assert.isEmpty(yield* notices);
    assert.deepInclude(yield* statusFor("agents"), { state: "failing", action: null });

    yield* sql`UPDATE avalon_events SET state = 'failed' WHERE org_id = ${orgId} AND event_id = ${eventId}`;
    yield* care.failed(failure);
    yield* care.failed(failure);
    assert.lengthOf(yield* notices, 1);
    assert.deepInclude((yield* cards)[0], { open: true, stopped: 1 });
    assert.isNotNull((yield* statusFor("agents")).action);

    assert.deepStrictEqual(yield* care.retry(orgId), { requeued: 1 });
    yield* care.succeeded(orgId, failure.agentId);
    assert.lengthOf(yield* notices, 1);
    assert.propertyVal(yield* statusFor("agents"), "state", "ok");
  }).pipe(Effect.provide(daytimeServices)),
);

it.effect("commits a trouble notice with its card, and repairs a legacy bare notice", () =>
  Effect.gen(function* () {
    yield* seed;
    const care = yield* AvalonHostCare.AvalonHostCare;
    const sql = yield* SqlClient.SqlClient;
    const failure = {
      orgId,
      agentId: AvalonAgentId.make("chief"),
      cause: "signin" as const,
      eventIds: [],
    };
    yield* sql`CREATE TEMP TRIGGER fail_trouble_card BEFORE INSERT ON avalon_widgets
      BEGIN SELECT RAISE(ABORT, 'invented temporary widget error'); END`;
    assert.isFalse(yield* care.failed(failure));
    const afterError = yield* notices;
    yield* sql`DROP TRIGGER fail_trouble_card`;
    assert.isTrue(yield* care.failed(failure));
    assert.deepStrictEqual(afterError, []);
    assert.lengthOf(yield* notices, 1);
    assert.lengthOf(yield* cards, 1);

    const [shown] = (yield* care.status(orgId)).agents.troubles;
    const { widgetId } = shown!;
    yield* sql`UPDATE avalon_messages SET widget_id = NULL WHERE org_id = ${orgId}
      AND message_id = ${widgetId}`;
    yield* sql`DELETE FROM avalon_widgets WHERE org_id = ${orgId} AND widget_id = ${widgetId}`;
    yield* sql`UPDATE avalon_troubles SET told_at = NULL WHERE org_id = ${orgId}
      AND trouble_id = ${widgetId}`;
    yield* care.refresh(orgId);
    assert.lengthOf(yield* notices, 1);
    assert.lengthOf(yield* cards, 1);
    assert.isTrue((yield* care.causeFor(orgId, failure.agentId))?.told);
  }).pipe(Effect.provide(daytimeServices)),
);

it.effect("a successful turn releases untouched space failures but not work stopped partway", () =>
  Effect.gen(function* () {
    yield* seed;
    const care = yield* AvalonHostCare.AvalonHostCare;
    const queue = yield* AvalonEventQueue.AvalonEventQueue;
    const sql = yield* SqlClient.SqlClient;
    const chief = AvalonAgentId.make("chief");
    const finance = AvalonAgentId.make("finance");
    const wakeupId = AvalonWakeupId.make("w-partway");
    const stranded = yield* queued("stranded", "chief");
    const untouched = yield* queued("untouched", "finance");
    yield* sql`INSERT INTO avalon_wakeups (wakeup_id, org_id, agent_id, model, started_at, status, event_ids)
      VALUES (${wakeupId}, ${orgId}, ${chief}, 'test', ${DAY_START}, 'running', '["stranded"]')`;
    yield* sql`UPDATE avalon_events SET state = 'claimed', wakeup_id = ${wakeupId}
      WHERE org_id = ${orgId} AND event_id = ${stranded}`;
    yield* sql`INSERT INTO avalon_lead_tool_calls (org_id, wakeup_id, call_key, request_hash)
      VALUES (${orgId}, ${wakeupId}, 'record_create', 'invented')`;
    const finished = yield* queue.finish({ orgId, wakeupId, status: "failed" });
    assert.strictEqual(finished.stranded, 1);
    yield* care.failed({ orgId, agentId: chief, cause: "space", eventIds: [stranded] });
    yield* care.failed({ orgId, agentId: finance, cause: "space", eventIds: [untouched] });

    yield* care.succeeded(orgId, finance);
    const events = sql<{ state: string; notBefore: number }>`SELECT state, not_before AS "notBefore"
      FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`;
    assert.deepStrictEqual(yield* events, [
      { state: "failed", notBefore: HELD_UNTIL },
      { state: "queued", notBefore: DAY_START },
    ]);
    assert.deepInclude((yield* cards)[0], { open: true, stopped: 1 });
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`UPDATE avalon_agents SET retired_at = ${DateTime.formatIso(DateTime.makeUnsafe(DAY_START))}
          WHERE org_id = ${orgId} AND agent_id = ${finance}`;
        yield* AvalonHostCare.closeRetiredTroubles(orgId, finance, DAY_START);
      }),
    );
    assert.isTrue(yield* care.troubleOpen(orgId, "space"));
    assert.deepStrictEqual(yield* care.retry(orgId), { requeued: 1 });
    assert.deepStrictEqual(yield* events, [
      { state: "queued", notBefore: DAY_START },
      { state: "expired", notBefore: DAY_START },
    ]);
  }).pipe(Effect.provide(daytimeServices)),
);

it.effect(
  "keeps a trouble's held turns on their own rows, however many, for Settings and Try again",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const care = yield* AvalonHostCare.AvalonHostCare;
      const sql = yield* SqlClient.SqlClient;
      const chief = AvalonAgentId.make("chief");
      const ids = yield* Effect.forEach(
        Array.from({ length: 600 }, (_, n) => n),
        (n) => queued(`e${String(n).padStart(3, "0")}`, "chief"),
      );
      yield* care.failed({ orgId, agentId: chief, cause: "signin", eventIds: ids });
      const shown = (yield* care.status(orgId)).agents.troubles;
      assert.deepStrictEqual(
        shown.map(({ card }) => [card.cause, card.count]),
        [["signin", 600]],
      );
      const held = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM avalon_events
      WHERE org_id = ${orgId} AND held_by = ${shown[0]!.widgetId}`;
      assert.deepStrictEqual(held, [{ n: 600 }]);
      yield* sql`UPDATE avalon_events SET not_before = ${DAY_START + HOUR}`;
      assert.deepStrictEqual(yield* care.retry(orgId), { requeued: 600 });
      // A second device's tap finds them all due already: it moved nothing, and says so.
      assert.deepStrictEqual(yield* care.retry(orgId), { requeued: 0 });
      // One used its last automatic try: only Try again runs it now, and the notice counts it.
      yield* sql`UPDATE avalon_events SET state = 'failed' WHERE event_id = 'e599'`;
      yield* care.refresh(orgId);
      assert.deepStrictEqual(
        (yield* cards).map((card) => [card.count, card.stopped]),
        [[599, 1]],
      );
      yield* sql`UPDATE avalon_events SET state = 'queued' WHERE event_id = 'e599'`;
      // A reminder among them has a time: the notice says so, and once it passes unrun the
      // reminder leaves the held count.
      yield* sql`INSERT INTO avalon_lead_deliveries (org_id, event_id, kind, agent_id, chat_id,
          widget_id, widget_type, state_json, fallback_body, deadline_at, status, created_at, updated_at)
        VALUES (${orgId}, 'e000', 'reminder', 'chief', 'rhea-chief', 'w', 'reminder', '{}', 'Call Dev',
          ${DAY_START + HOUR}, 'pending', ${DAY_START}, ${DAY_START})`;
      yield* care.refresh(orgId);
      assert.deepStrictEqual(
        (yield* cards).map((card) => [card.count, card.expiring]),
        [[600, 1]],
      );
      // A scheduled run and a card tap past their time still run late, as LeadDelivery decides
      // (`runsLate`): neither counts, unless the spend budget holds it, which lapses at its time.
      for (const [eventId, kind] of [
        ["e001", "scheduled_task"],
        ["e002", "card_tap"],
      ] as const)
        yield* sql`INSERT INTO avalon_lead_deliveries (org_id, event_id, kind, agent_id, chat_id,
            widget_id, widget_type, state_json, fallback_body, deadline_at, status, created_at, updated_at)
          VALUES (${orgId}, ${eventId}, ${kind}, 'chief', 'rhea-chief', ${`w-${eventId}`}, ${kind},
            '{}', 'Invented', ${DAY_START + HOUR}, 'pending', ${DAY_START}, ${DAY_START})`;
      yield* care.refresh(orgId);
      assert.deepStrictEqual(
        (yield* cards).map((card) => [card.count, card.expiring]),
        [[600, 1]],
      );
      yield* sql`UPDATE avalon_events SET budget_deferred = 1 WHERE event_id = 'e001'`;
      yield* care.refresh(orgId);
      assert.deepStrictEqual(
        (yield* cards).map((card) => [card.count, card.expiring]),
        [[600, 2]],
      );
      assert.isTrue(runsLate("card_tap", 0));
      assert.isFalse(runsLate("scheduled_task", 1));
      assert.isFalse(runsLate("routine", 0));
      yield* sql`DELETE FROM avalon_lead_deliveries WHERE event_id IN ('e001', 'e002')`;
      yield* sql`UPDATE avalon_events SET budget_deferred = 0 WHERE event_id = 'e001'`;
      yield* sql`UPDATE avalon_events SET state = 'expired' WHERE event_id = 'e000'`;
      yield* sql`UPDATE avalon_lead_deliveries SET status = 'fallback' WHERE event_id = 'e000'`;
      yield* care.refresh(orgId);
      assert.deepStrictEqual(
        (yield* cards).map((card) => [card.count, card.expiring]),
        [[599, undefined]],
      );
    }).pipe(Effect.provide(daytimeServices)),
);

it.effect(
  "an agent working again releases only its own held turns; the trouble closes when every agent has",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const care = yield* AvalonHostCare.AvalonHostCare;
      const sql = yield* SqlClient.SqlClient;
      const chief = AvalonAgentId.make("chief");
      const finance = AvalonAgentId.make("finance");
      const mine = yield* queued("c1", "chief");
      const theirs = yield* queued("f1", "finance");
      yield* care.failed({ orgId, agentId: chief, cause: "signin", eventIds: [mine] });
      yield* care.failed({ orgId, agentId: finance, cause: "signin", eventIds: [theirs] });
      const due = sql<{ eventId: string; notBefore: number }>`SELECT event_id AS "eventId",
      not_before AS "notBefore" FROM avalon_events WHERE org_id = ${orgId} ORDER BY event_id`;
      // Finance's account is signed in again; Chief of staff's is not.
      yield* care.succeeded(orgId, finance);
      assert.deepStrictEqual(
        (yield* cards).map((card) => [card.cause, card.open, card.agents.map((one) => one.name)]),
        [["signin", true, ["Chief of staff"]]],
      );
      assert.deepStrictEqual(yield* due, [
        { eventId: "c1", notBefore: HELD_UNTIL },
        { eventId: "f1", notBefore: DAY_START },
      ]);
      assert.strictEqual((yield* care.causeFor(orgId, chief))?.cause, "signin");
      assert.isUndefined(yield* care.causeFor(orgId, finance));
      // An agent the trouble never stopped proves nothing about it, even for the provider.
      yield* care.failed({ orgId, agentId: chief, cause: "unreachable", eventIds: [] });
      yield* care.succeeded(orgId, finance);
      assert.isTrue(yield* care.troubleOpen(orgId, "unreachable"));
      yield* sql`UPDATE avalon_events SET state = 'done' WHERE event_id = 'f1'`;
      const transactions: Array<unknown> = [];
      yield* care.succeeded(orgId, chief).pipe(
        Effect.provideService(Statement.CurrentTransformer, (statement) =>
          Effect.gen(function* () {
            const [source] = statement.compile();
            if (
              source.includes("AND e.held_by = a.trouble_id") ||
              source.includes("UPDATE avalon_troubles SET closed_at") ||
              source.includes("UPDATE avalon_events SET state = 'queued', wakeup_id = NULL")
            ) {
              transactions.push(
                Option.getOrUndefined(yield* Effect.serviceOption(sql.transactionService)),
              );
            }
            return statement;
          }),
        ),
      );
      assert.isAtLeast(transactions.length, 3);
      assert.isTrue(transactions.every((tx) => tx !== undefined));
      assert.deepStrictEqual(
        (yield* cards).map((card) => [card.cause, card.open]),
        [["signin", false]],
      );
      // Only the turn that finished counts as run.
      assert.strictEqual((yield* cards)[0]!.closed?.ran, 1);
    }).pipe(Effect.provide(daytimeServices)),
);

it.effect(
  "runs one automatic clean per trouble, recorded on it, however many turns fail for space",
  () => {
    let cleans = 0;
    const runner = Layer.succeed(
      ProcessRunner.ProcessRunner,
      ProcessRunner.ProcessRunner.of({
        run: (input) =>
          Effect.sync(() => {
            if (input.command === "bash") cleans += 1;
            return {
              stdout: "avalon-clean removed=0 freed_kb=0 failed=0\n",
              stderr: "",
              code: 0 as never,
              timedOut: false,
              stdoutTruncated: false,
              stderrTruncated: false,
              stdoutInvalidUtf8: false,
              stderrInvalidUtf8: false,
            };
          }),
      }),
    );
    return Effect.gen(function* () {
      yield* seed;
      const care = yield* AvalonHostCare.AvalonHostCare;
      const sql = yield* SqlClient.SqlClient;
      const chief = AvalonAgentId.make("chief");
      const finance = AvalonAgentId.make("finance");
      // The first failure spends the trouble's clean; every later one, any agent's, does not.
      assert.isTrue(yield* care.spaceFailed(orgId, chief));
      assert.isFalse(yield* care.spaceFailed(orgId, chief));
      assert.isFalse(yield* care.spaceFailed(orgId, finance));
      assert.strictEqual(cleans, 1);
      const spent = yield* sql<{ spent: number }>`SELECT auto_clean_at IS NOT NULL AS spent
      FROM avalon_troubles WHERE org_id = ${orgId} ORDER BY trouble_id`;
      assert.deepStrictEqual(spent, [{ spent: 1 }]);
      // A person's tap runs another.
      yield* care.freeSpace(orgId);
      assert.strictEqual(cleans, 2);
      // Space came back; a new trouble later has its own clean.
      yield* care.succeeded(orgId, chief);
      assert.isTrue(yield* care.spaceFailed(orgId, finance));
      assert.strictEqual(cleans, 3);
    }).pipe(
      Effect.provide(
        servicesWith({ AVALON_CHECKOUT: "/srv/avalon-current" }, runner).pipe(
          withFixtureClock(DAY_START),
        ),
      ),
    );
  },
);

it.effect(
  "tells the owner in a chat only they read, and keeps the trouble when there is none",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const care = yield* AvalonHostCare.AvalonHostCare;
      const sql = yield* SqlClient.SqlClient;
      const at = DateTime.formatIso(DateTime.makeUnsafe(NOW));
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at)
      VALUES ('meera', ${orgId}, 'meera', 'Meera', ${at})`;
      const share = (chat: string) =>
        sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES (${`meera-${chat}`}, ${orgId}, ${chat}, 'person', 'meera', 'member', ${at})`;
      const told = sql<{ chatId: string }>`SELECT chat_id AS "chatId" FROM avalon_messages
      WHERE org_id = ${orgId} AND author_kind = 'system' ORDER BY seq`;
      // Rhea shared her chat with Chief of staff: the notice goes to her private chat with Finance.
      yield* share("rhea-chief");
      const chief = AvalonAgentId.make("chief");
      assert.isTrue(
        yield* care.failed({
          orgId,
          agentId: chief,
          cause: "signin",
          eventIds: [yield* queued("c1", "chief")],
        }),
      );
      assert.deepStrictEqual(yield* told, [{ chatId: "rhea-finance" }]);
      // Every chat of hers is shared: nobody is told, but the trouble stands and Settings shows it.
      yield* share("rhea-finance");
      assert.isFalse(
        yield* care.failed({
          orgId,
          agentId: chief,
          cause: "model",
          eventIds: [yield* queued("c2", "chief")],
        }),
      );
      assert.lengthOf(yield* told, 1);
      assert.deepStrictEqual(
        (yield* care.status(orgId)).agents.troubles.map(({ card }) => [card.cause, card.count]),
        [
          ["model", 1],
          ["signin", 1],
        ],
      );
    }).pipe(Effect.provide(daytimeServices)),
);

it.effect("a storage failure before a turn cleans once and reports recovery quietly", () => {
  let cleans = 0;
  const runner = Layer.succeed(
    ProcessRunner.ProcessRunner,
    ProcessRunner.ProcessRunner.of({
      run: (input) =>
        Effect.sync(() => {
          if (input.command === "bash") cleans += 1;
          return {
            stdout: "avalon-clean removed=1 freed_kb=4096 failed=0\n",
            stderr: "",
            code: 0 as never,
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          };
        }),
    }),
  );
  return Effect.gen(function* () {
    yield* seed;
    const care = yield* AvalonHostCare.AvalonHostCare;
    assert.propertyVal(yield* statusFor("disk_space"), "state", "ok");
    yield* TestClock.adjust("1 minute");
    yield* care.storageFailed(orgId);
    yield* care.storageFailed(orgId);
    assert.strictEqual(cleans, 1);
    assert.propertyVal(yield* statusFor("disk_space"), "state", "failing");
    yield* TestClock.adjust("1 minute");
    yield* care.storageRecovered(orgId);
    assert.propertyVal(yield* statusFor("disk_space"), "state", "ok");
    assert.deepStrictEqual(yield* notices, []);
    assert.deepStrictEqual(yield* cards, []);
    yield* care.storageRecovered(orgId);
    assert.deepStrictEqual(yield* notices, []);
  }).pipe(
    Effect.provide(
      servicesWith({ AVALON_CHECKOUT: "/srv/avalon-current" }, runner).pipe(
        withFixtureClock(DAY_START),
      ),
    ),
  );
});

it.effect.each([{}, { AVALON_CHECKOUT: "/srv/avalon-current" }])(
  "says backups are not set up, and what to do, on a computer with none (%o)",
  (fields) =>
    Effect.gen(function* () {
      yield* seed;
      assert.deepInclude(yield* statusFor("backup"), {
        state: "needs_attention",
        sentence: "Not set up. If this computer's disk fails, the company's data is lost.",
        action: "Ask whoever looks after Avalon Flow's computer to set up nightly backups.",
      });
    }).pipe(Effect.provide(servicesWith(fields).pipe(withFixtureClock(DAY_START)))),
);

it.effect("Back up now says why it can't start, and a good backup closes the notice at once", () =>
  Effect.gen(function* () {
    yield* seed;
    const care = yield* AvalonHostCare.AvalonHostCare;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    assert.deepStrictEqual(yield* care.backUpNow(orgId), {
      started: false,
      reason: "not_set_up",
    });
    yield* fs.writeFileString(path.join(stateDir, "avalon-dev-backup.env"), "");
    yield* care.checkBackup(orgId, { lastGoodAt: null });
    assert.deepStrictEqual(
      (yield* cards).map((card) => [card.cause, card.open]),
      [["backup", true]],
    );
    assert.deepStrictEqual(yield* care.backUpNow(orgId), { started: true });
    assert.deepStrictEqual(
      (yield* cards).map((card) => [card.cause, card.open]),
      [["backup", false]],
    );
  }).pipe(
    Effect.provide(
      servicesWith({ AVALON_DEV_HOST_CARE: "/srv/avalon-dev" }).pipe(withFixtureClock(DAY_START)),
    ),
  ),
);

it.effect("a Back up now that fails tells the owner, even with a recent good backup", () => {
  const lastGood = DAY_START - HOUR;
  const started = Deferred.makeUnsafe<void>();
  const ended = Deferred.makeUnsafe<void>();
  const answer = (stdout: string, code: number) => ({
    stdout,
    stderr: "",
    code: code as never,
    timedOut: false,
    stdoutTruncated: false,
    stderrTruncated: false,
    stdoutInvalidUtf8: false,
    stderrInvalidUtf8: false,
  });
  const runner = Layer.succeed(
    ProcessRunner.ProcessRunner,
    ProcessRunner.ProcessRunner.of({
      run: (input) => {
        const args = input.args ?? [];
        if (args.includes("start"))
          return Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(ended)),
            Effect.as(answer("", 1)),
          );
        return Effect.succeed(
          input.command === "du"
            ? answer(`1024\t${args.at(-1) ?? ""}\n`, 0)
            : args.includes("cat")
              ? answer("", 0)
              : args.includes("is-active")
                ? answer("failed\n", 3)
                : answer("", 127),
        );
      },
    }),
  );
  return withNextTold((nextTold) =>
    Effect.gen(function* () {
      yield* seed;
      const care = yield* AvalonHostCare.AvalonHostCare;
      const fs = yield* FileSystem.FileSystem;
      const statusFile = (yield* Path.Path).join(
        (yield* ServerConfig.ServerConfig).stateDir,
        HostBackup.BACKUP_STATUS_FILE,
      );
      assert.deepStrictEqual(yield* care.backUpNow(orgId), { started: true });
      yield* Deferred.await(started);
      // backup.sh records its own failure, as it does when the backup drive is missing.
      yield* fs.writeFileString(
        statusFile,
        JSON.stringify({
          ranAt: DAY_START,
          ok: false,
          lastGoodAt: lastGood,
          error: "the volume is not mounted",
        }),
      );
      yield* Deferred.succeed(ended, undefined);
      yield* nextTold;
      const [failed, ...more] = yield* allTold;
      assert.deepStrictEqual(more, []);
      assert.match(failed!, /^rhea: Back up now failed · the volume is not mounted\. /);
      assert.include(failed, "The last good backup is from");
      // The good backup is recent, so no backup trouble opened: this notice is how it's heard.
      assert.deepStrictEqual(yield* cards, []);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        servicesWith({ AVALON_CHECKOUT: "/srv/avalon-current" }, runner, (fs) => ({
          ...fs,
          // Nightly backups are set up on this host: its backup.env is there.
          exists: (path) =>
            path.endsWith("/.config/avalon/backup.env") ? Effect.succeed(true) : fs.exists(path),
        })).pipe(withFixtureClock(DAY_START)),
      ),
    ),
  );
});

it.effect("a server stop cuts the disk measure quietly, and it walks no further", () => {
  const walked: Array<string> = [];
  const walking = Deferred.makeUnsafe<void>();
  const failed = Deferred.makeUnsafe<void>();
  const warnings: Array<string> = [];
  let cut = false;
  let breaks = false;
  const runner = Layer.succeed(
    ProcessRunner.ProcessRunner,
    ProcessRunner.ProcessRunner.of({
      run: (input) =>
        breaks
          ? Effect.die(new Error("du crashed"))
          : Effect.sync(() => walked.push(input.args?.at(-1) ?? "")).pipe(
              Effect.andThen(Deferred.succeed(walking, undefined)),
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => Effect.sync(() => (cut = true))),
            ),
    }),
  );
  const care = Layer.fresh(AvalonHostCare.layerWithoutRunner).pipe(Layer.provide(runner));
  return Effect.gen(function* () {
    // Its own care, started and stopped as the server's would be.
    const server = yield* Scope.make();
    yield* Layer.buildWithScope(care, server);
    yield* Deferred.await(walking);
    yield* Scope.close(server, Exit.void);
    assert.isTrue(cut);
    assert.lengthOf(walked, 1);
    assert.notInclude(warnings, "Avalon disk measure failed");
    // A walk that fails, not one a stop cut, is still told.
    breaks = true;
    const again = yield* Scope.make();
    yield* Layer.buildWithScope(care, again);
    yield* Deferred.await(failed);
    yield* Scope.close(again, Exit.void);
    assert.include(warnings, "Avalon disk measure failed");
  }).pipe(
    Effect.provide(
      Layer.merge(
        services.pipe(withFixtureClock(NOW)),
        Logger.layer(
          [
            Logger.make(({ message }) => {
              const text = String(Array.isArray(message) ? message[0] : message);
              warnings.push(text);
              if (text === "Avalon disk measure failed") Deferred.doneUnsafe(failed, Exit.void);
            }),
          ],
          { mergeWithExisting: false },
        ),
      ),
    ),
  );
});

it.effect(
  "a server stop cuts Back up now's wait without a failure notice, and lets a result being told finish within its bound",
  () => {
    const seen: Array<string> = [];
    const waiting = Deferred.makeUnsafe<void>();
    const reading = Deferred.makeUnsafe<void>();
    const stuck = Deferred.makeUnsafe<void>();
    const stopAsked = Deferred.makeUnsafe<void>();
    const warnings: Array<string> = [];
    let backupEnds = false;
    let holdRead: "no" | "until stopped" | "for good" = "no";
    const answer = (stdout: string, code: number) => ({
      stdout,
      stderr: "",
      code: code as never,
      timedOut: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      stdoutInvalidUtf8: false,
      stderrInvalidUtf8: false,
    });
    const runner = Layer.succeed(
      ProcessRunner.ProcessRunner,
      ProcessRunner.ProcessRunner.of({
        run: (input) =>
          Effect.suspend(() => {
            const args = input.args ?? [];
            if (input.command === "du") return Effect.succeed(answer(`1024\t${args.at(-1)}\n`, 0));
            seen.push(args[1] ?? "");
            if (args.includes("start") && !backupEnds)
              return Deferred.succeed(waiting, undefined).pipe(
                Effect.andThen(Effect.never),
                Effect.onInterrupt(() => Effect.sync(() => seen.push("wait cut"))),
              );
            // The unit ends without backup.sh recording why, so Avalon records and tells it.
            return Effect.succeed(args.includes("start") ? answer("", 1) : answer("", 0));
          }),
      }),
    );
    return Effect.gen(function* () {
      yield* seed;
      const statusFile = (yield* Path.Path).join(
        (yield* ServerConfig.ServerConfig).stateDir,
        HostBackup.BACKUP_STATUS_FILE,
      );
      const care = Layer.fresh(AvalonHostCare.layerWithoutRunner).pipe(Layer.provide(runner));

      const first = yield* Scope.make();
      const tapped = Context.get(
        yield* Layer.buildWithScope(care, first),
        AvalonHostCare.AvalonHostCare,
      );
      assert.deepStrictEqual(yield* tapped.backUpNow(orgId), { started: true });
      yield* Deferred.await(waiting);
      yield* Scope.close(first, Exit.void);
      assert.deepStrictEqual(seen, ["cat", "start", "wait cut"]);
      assert.isFalse(yield* (yield* FileSystem.FileSystem).exists(statusFile));
      assert.deepStrictEqual(yield* notices, []);

      seen.length = 0;
      backupEnds = true;
      holdRead = "until stopped";
      const second = yield* Scope.make();
      const told = Context.get(
        yield* Layer.buildWithScope(care, second),
        AvalonHostCare.AvalonHostCare,
      );
      // Runs first when the stop comes, before the stop waits for the care's work.
      yield* Scope.addFinalizer(second, Deferred.succeed(stopAsked, undefined));
      assert.deepStrictEqual(yield* told.backUpNow(orgId), { started: true });
      yield* Deferred.await(reading);
      yield* Scope.close(second, Exit.void);
      assert.deepStrictEqual(seen, ["cat", "start"]);
      // The recheck's card in the chat, and the tapped run's own row in the bell.
      assert.lengthOf(yield* notices, 1);
      const rung = yield* allTold;
      assert.lengthOf(rung, 1);
      assert.match(rung[0]!, /Back up now failed · The backup stopped before it could record/);

      // A result that can't be recorded holds the stop for ten seconds at most.
      holdRead = "for good";
      const third = yield* Scope.make();
      const held = Context.get(
        yield* Layer.buildWithScope(care, third),
        AvalonHostCare.AvalonHostCare,
      );
      assert.deepStrictEqual(yield* held.backUpNow(orgId), { started: true });
      yield* Deferred.await(stuck);
      const stopping = yield* Scope.close(third, Exit.void).pipe(Effect.forkChild);
      yield* TestClock.adjust("10 seconds");
      yield* Fiber.join(stopping);
      assert.include(warnings, "Avalon gave up recording a tapped backup's result");
      assert.lengthOf(yield* allTold, 1);
    }).pipe(
      Effect.provide(
        Layer.merge(
          servicesWith({ AVALON_CHECKOUT: "/srv/avalon-current" }, runner, (fs) => ({
            ...fs,
            exists: (path) =>
              path.endsWith("/.config/avalon/backup.env") ? Effect.succeed(true) : fs.exists(path),
            // Recording the result is under way when the stop comes, and goes on once it has.
            readFileString: (path, encoding) =>
              holdRead === "no" || !path.endsWith(HostBackup.BACKUP_STATUS_FILE)
                ? fs.readFileString(path, encoding)
                : holdRead === "for good"
                  ? Deferred.succeed(stuck, undefined).pipe(Effect.andThen(Effect.never))
                  : Deferred.succeed(reading, undefined).pipe(
                      Effect.andThen(Deferred.await(stopAsked)),
                      Effect.andThen(Effect.sync(() => (holdRead = "no"))),
                      Effect.andThen(fs.readFileString(path, encoding)),
                    ),
          })).pipe(withFixtureClock(DAY_START)),
          Logger.layer(
            [
              Logger.make(({ message }) => {
                warnings.push(String(Array.isArray(message) ? message[0] : message));
              }),
            ],
            { mergeWithExisting: false },
          ),
        ),
      ),
    );
  },
);

it("a tapped backup that ended before backup.sh recorded it is recorded as failed", () => {
  const asked = 5_000;
  const earlier = JSON.stringify({ ranAt: 1_000, ok: true, lastGoodAt: 1_000, error: "" });
  const record = HostBackup.unrecordedRun(earlier, asked, 9_000, "The backup didn't start.");
  assert.deepStrictEqual(Option.getOrUndefined(HostBackup.backupRecord(record)), {
    ranAt: 9_000,
    ok: false,
    lastGoodAt: 1_000,
    error: "The backup didn't start.",
  });
  assert.strictEqual(
    HostBackup.unrecordedRun(undefined, asked, 9_000, "The backup didn't start.")?.includes(
      '"lastGoodAt":null',
    ),
    true,
  );
  // backup.sh got to it and said why itself: its words stand.
  const recorded = JSON.stringify({ ranAt: 6_000, ok: false, lastGoodAt: 1_000, error: "disk" });
  assert.isUndefined(HostBackup.unrecordedRun(recorded, asked, 9_000, "The backup didn't start."));
});

describe("after Back up now's wait ends", () => {
  const asked = 5_000;
  const good = JSON.stringify({ ranAt: 1_000, ok: true, lastGoodAt: 1_000, error: "" });
  const output = (code: number) =>
    ({
      stdout: "",
      stderr: "",
      code,
      timedOut: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      stdoutInvalidUtf8: false,
      stderrInvalidUtf8: false,
    }) as unknown as ProcessRunner.ProcessRunOutput;
  const settle = (
    run: Effect.Effect<ProcessRunner.ProcessRunOutput, ProcessRunner.ProcessRunError>,
    stillRunning: boolean,
    before: string,
  ) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped();
      const statusFile = `${folder}/${HostBackup.BACKUP_STATUS_FILE}`;
      yield* fs.writeFileString(statusFile, before);
      const outcome = yield* HostBackup.settleTappedBackup({
        orgId,
        statusFile,
        askedAt: asked,
        run: run.pipe(Effect.tap(() => Effect.orDie(fs.writeFileString(statusFile, before)))),
        stillRunning: Effect.succeed(stillRunning),
      });
      const record = Option.getOrUndefined(
        HostBackup.backupRecord(yield* fs.readFileString(statusFile)),
      );
      return { outcome, record, files: yield* fs.readDirectory(folder) };
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

  it.effect("a wait that ran out while the backup still runs records nothing", () =>
    Effect.gen(function* () {
      const timedOut = Effect.fail(
        new ProcessRunner.ProcessTimeoutError({
          command: "systemctl",
          argumentCount: 4,
          timeoutMs: 1,
        }),
      );
      const { outcome, record } = yield* settle(timedOut, true, good);
      assert.strictEqual(outcome, "running");
      assert.propertyVal(record, "ok", true);
    }),
  );

  it.effect("a record backup.sh wrote for this run is kept", () =>
    Effect.gen(function* () {
      const fresh = JSON.stringify({ ranAt: 6_000, ok: true, lastGoodAt: 6_000, error: "" });
      const { outcome, record } = yield* settle(Effect.succeed(output(1)), false, fresh);
      assert.strictEqual(outcome, "recorded");
      assert.deepStrictEqual(record, { ranAt: 6_000, ok: true, lastGoodAt: 6_000, error: "" });
    }),
  );

  it.effect("backup.sh's own record, as it prints it in milliseconds, is read and kept", () =>
    Effect.gen(function* () {
      // ops/avalon/host/backup.sh record(): ranAt and lastGoodAt from `date +%s%3N`, plus bytes.
      const script =
        '{"ranAt":6123,"ok":false,"lastGoodAt":1000,"bytes":null,"error":"destination /mnt/x does not exist."}\n';
      const { outcome, record } = yield* settle(Effect.succeed(output(1)), false, script);
      assert.strictEqual(outcome, "recorded");
      assert.deepStrictEqual(record, {
        ranAt: 6_123,
        ok: false,
        lastGoodAt: 1_000,
        error: "destination /mnt/x does not exist.",
      });
    }),
  );

  it.effect("a status write that fails leaves no draft behind", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped();
      // The status file is a folder here, so renaming the draft over it fails.
      const statusFile = `${folder}/${HostBackup.BACKUP_STATUS_FILE}`;
      yield* fs.makeDirectory(`${statusFile}/blocked`, { recursive: true });
      const failed = yield* HostBackup.settleTappedBackup({
        orgId,
        statusFile,
        askedAt: asked,
        run: Effect.succeed(output(1)),
        stillRunning: Effect.succeed(false),
      }).pipe(Effect.flip);
      assert.strictEqual(failed._tag, "PlatformError");
      assert.deepStrictEqual(yield* fs.readDirectory(folder), [HostBackup.BACKUP_STATUS_FILE]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("a run that ended with no record of its own shows as failed", () =>
    Effect.gen(function* () {
      const { outcome, record, files } = yield* settle(Effect.succeed(output(1)), false, good);
      assert.strictEqual(outcome, "failed");
      assert.include(record, { ok: false, lastGoodAt: 1_000 });
      assert.deepStrictEqual(files, [HostBackup.BACKUP_STATUS_FILE]);
    }),
  );
});

const space =
  (left: Record<string, number>) =>
  (folder: string): Effect.Effect<Option.Option<HostBackup.SpaceReading>> =>
    Effect.succeedSome({ folder, freeBytes: left[folder] ?? 100, totalBytes: 100 });

it.effect("clears temporary files below 20% free and tells the owner once if it stays low", () =>
  Effect.gen(function* () {
    yield* seed;
    let cleans = 0;
    const clean = Effect.sync(() => {
      cleans += 1;
      return { ran: true };
    });
    yield* HostBackup.warnIfLowOnSpace(
      orgId,
      ["/avalon-tmp", "/home"],
      space({ "/avalon-tmp": 20 }),
      clean,
    );
    assert.strictEqual(cleans, 0);
    // The clean gave enough back: nobody hears of it.
    let left = 5;
    const freed = Effect.sync(() => {
      left = 50;
      return { ran: true };
    });
    yield* HostBackup.warnIfLowOnSpace(
      orgId,
      ["/home"],
      (folder) => space({ "/home": left })(folder),
      freed,
    );
    assert.lengthOf(yield* allTold, 0);
    yield* HostBackup.warnIfLowOnSpace(
      orgId,
      ["/avalon-tmp", "/home"],
      space({ "/home": 19 }),
      clean,
    );
    yield* HostBackup.warnIfLowOnSpace(
      orgId,
      ["/avalon-tmp", "/home"],
      space({ "/home": 5 }),
      clean,
    );
    assert.strictEqual(cleans, 2);
    assert.deepStrictEqual(yield* allTold, [`rhea: Low on space · ${HostBackup.LOW_ON_SPACE}`]);
    const missing = (yield* Path.Path).join((yield* ServerConfig.ServerConfig).stateDir, "gone");
    yield* HostBackup.warnIfLowOnSpace(orgId, [missing]);
    assert.propertyVal(yield* statusFor("disk_space"), "state", "needs_attention");
    yield* HostBackup.warnIfLowOnSpace(orgId, ["/home"], space({ "/home": 50 }), clean);
    assert.propertyVal(yield* statusFor("disk_space"), "state", "ok");
    yield* HostBackup.warnIfLowOnSpace(orgId, ["/home"], space({ "/home": 5 }), clean);
    assert.lengthOf(yield* allTold, 1);
    yield* TestClock.adjust(24 * HOUR);
    yield* HostBackup.warnIfLowOnSpace(orgId, ["/home"], space({ "/home": 5 }), clean);
    assert.lengthOf(yield* allTold, 1);
    yield* HostBackup.warnIfLowOnSpace(orgId, ["/home"], space({ "/home": 50 }), clean);
    yield* HostBackup.warnIfLowOnSpace(orgId, ["/home"], space({ "/home": 5 }), clean);
    assert.lengthOf(yield* allTold, 2);
  }).pipe(Effect.provide(services.pipe(withFixtureClock(NOW)))),
);

it.effect("keeps skipped-work status through quiet restarts", () =>
  Effect.gen(function* () {
    const minute = 60_000;
    yield* seed;
    yield* OfflineCatchUp.markStarted();
    yield* TestClock.adjust(3 * HOUR - minute);
    yield* OfflineCatchUp.markStarted();
    yield* OfflineCatchUp.deliverPending();
    assert.deepStrictEqual(yield* allTold, []);

    const sql = yield* SqlClient.SqlClient;
    const from = DAY_START + 3 * HOUR - minute;
    yield* recordSkips(orgId, "message", [
      { ref: "a-month-ago", reason: "older_than_a_day", at: from - 31 * 24 * HOUR },
      { ref: "at-the-last-heartbeat", reason: "older_than_a_day", at: from },
    ]);
    yield* TestClock.adjust(3 * HOUR + minute);
    yield* OfflineCatchUp.markStarted();
    const start = DAY_START + 6 * HOUR;
    // Skipped while it was off: counted. At the last heartbeat or after the restart: recorded only.
    const older = [1, 2, 3].map((n) => ({
      ref: `old-${n}`,
      reason: "older_than_a_day" as const,
      at: from + n * minute,
    }));
    yield* recordSkips(orgId, "message", [...older, ...older]);
    yield* recordSkips(orgId, "scheduled", [
      { ref: "routine:1", reason: "time_passed", at: from + HOUR },
      { ref: "routine:2", reason: "time_passed", at: start },
      { ref: "routine:3", reason: "time_passed", at: start + 1 },
    ]);
    yield* recordSkips(orgId, "check_in", [
      { ref: "ns:evening:1", reason: "outside_hours", at: from + 2 * HOUR },
    ]);
    assert.deepStrictEqual(
      yield* sql`SELECT ref FROM avalon_offline_skips WHERE ref = 'a-month-ago'`,
      [],
      "a skip older than the keep goes at start",
    );
    yield* sql`INSERT INTO avalon_events (org_id, event_id, agent_id, tag, priority, json, received_at, queued_at)
      VALUES
        (${orgId}, 'caught-chief', 'chief', 'chat.message', 'P2', '{"messageId":"same"}', ${start - HOUR}, ${start}),
        (${orgId}, 'caught-finance', 'finance', 'chat.message', 'P2', '{"messageId":"same"}', ${start - HOUR}, ${start}),
        (${orgId}, 'already-handled', 'chief', 'chat.message', 'P2', '{"messageId":"before"}', ${start - HOUR}, ${start - 1}),
        (${orgId}, 'live', 'chief', 'chat.message', 'P2', '{"messageId":"live"}', ${start + 1}, ${start + 1})`;
    yield* sql`INSERT INTO avalon_connections
      (org_id, connection_id, label, kind, url_host, auth, reach, state, created_at, updated_at)
      VALUES (${orgId}, 'mail', 'Inbox', 'builtin', 'mail.invalid', 'oauth', 'closed', 'active', ${start}, ${start})`;
    yield* sql`INSERT INTO avalon_arrivals
      (org_id, arrival_id, connection_id, message_id, received_at, noticed_at, class, state, reason)
      VALUES
        (${orgId}, 'classified', 'mail', 'm1', ${start - HOUR}, ${start}, 'other', 'settled', 'classified'),
        (${orgId}, 'parked', 'mail', 'm2', ${start - HOUR}, ${start}, NULL, 'parked', NULL),
        (${orgId}, 'gap', 'mail', 'gap', ${start - HOUR}, ${start}, 'gap', 'settled', 'gap'),
        (${orgId}, 'duplicate', 'mail', 'm4', ${start - HOUR}, ${start}, 'other', 'settled',
          'also recorded in another connected mailbox')`;
    yield* OfflineCatchUp.deliverPending();
    const first =
      "rhea: Avalon Flow was offline · From 12:59 pm to 4:00 pm. Caught up 3 messages; 3 older messages, 2 scheduled runs and 1 check-in were skipped.";
    assert.deepStrictEqual(yield* allTold, [first]);
    assert.deepInclude(yield* statusFor("last_restart"), {
      state: "needs_attention",
      since: DateTime.formatIso(DateTime.makeUnsafe(start)),
    });

    const observation = sql`SELECT state, episode, since_at, checked_at, action FROM avalon_host_status
      WHERE org_id = ${orgId} AND area = 'last_restart' AND source = ''`;
    const unhandled = yield* observation;
    assert.deepStrictEqual(unhandled, [
      {
        state: "needs_attention",
        episode: String(from),
        since_at: start,
        checked_at: start,
        action: "Open the affected chat or scheduled task to try the work again.",
      },
    ]);

    yield* TestClock.adjust(minute / 2);
    yield* OfflineCatchUp.markStarted();
    yield* OfflineCatchUp.deliverPending();
    assert.deepStrictEqual(yield* allTold, [first]);

    assert.deepStrictEqual(yield* observation, unhandled);

    yield* TestClock.adjust(4 * HOUR);
    yield* OfflineCatchUp.markStarted();
    yield* OfflineCatchUp.deliverPending();
    assert.deepStrictEqual(yield* allTold, [first]);
    assert.deepStrictEqual(yield* observation, unhandled);
    assert.deepStrictEqual(yield* cards, []);
    assert.lengthOf(yield* sql`SELECT event_id FROM avalon_events`, 4);
  }).pipe(Effect.provide(daytimeServices)),
);

it.effect("Mark as handled clears only the named restart, once, and never a newer one", () =>
  Effect.gen(function* () {
    yield* seed;
    const care = yield* AvalonHostCare.AvalonHostCare;
    const from = DAY_START - 4 * HOUR;
    const notice = { from, to: DAY_START, caughtUp: 0, older: 1 };
    yield* care.postOfflineNotice(orgId, notice);
    assert.deepInclude(yield* statusFor("last_restart"), {
      state: "needs_attention",
      episode: String(from),
    });
    yield* TestClock.adjust("1 minute");
    assert.deepStrictEqual(yield* care.restartHandled(orgId, String(from - HOUR)), {
      cleared: false,
    });
    assert.propertyVal(yield* statusFor("last_restart"), "state", "needs_attention");

    // A newer restart that also skipped work replaces the episode; the older one's tap misses it.
    const newer = { from: DAY_START, to: DAY_START + 60_000, caughtUp: 0, scheduled: 1 };
    yield* care.postOfflineNotice(orgId, newer);
    assert.deepStrictEqual(yield* care.restartHandled(orgId, String(from)), { cleared: false });
    assert.deepInclude(yield* statusFor("last_restart"), {
      state: "needs_attention",
      episode: String(DAY_START),
    });

    assert.deepStrictEqual(yield* care.restartHandled(orgId, String(DAY_START)), {
      cleared: true,
    });
    const handled = yield* statusFor("last_restart");
    assert.deepInclude(handled, { state: "ok", sentence: "Avalon Flow started.", action: null });
    assert.notProperty(handled, "episode");
    assert.deepStrictEqual(yield* care.restartHandled(orgId, String(DAY_START)), {
      cleared: false,
    });
    assert.deepStrictEqual(yield* statusFor("last_restart"), handled);

    yield* TestClock.adjust("1 minute");
    yield* OfflineCatchUp.markStarted();
    yield* care.postOfflineNotice(orgId, notice);
    assert.deepInclude(yield* statusFor("last_restart"), {
      state: "ok",
      since: DateTime.formatIso(DateTime.makeUnsafe(DAY_START + 2 * 60_000)),
      checkedAt: DateTime.formatIso(DateTime.makeUnsafe(DAY_START + 2 * 60_000)),
      sentence: "Avalon Flow started.",
      action: null,
    });
    assert.lengthOf(yield* allTold, 2);
  }).pipe(Effect.provide(daytimeServices)),
);

it.effect("the bell says what was skipped at once, also in quiet hours, and counts it once", () =>
  Effect.gen(function* () {
    yield* seed;
    yield* OfflineCatchUp.markStarted();
    yield* TestClock.setTime(NOW);
    yield* OfflineCatchUp.markStarted();
    yield* recordSkips(orgId, "message", [
      { ref: "older", reason: "older_than_a_day", at: NOW - HOUR },
    ]);
    yield* OfflineCatchUp.deliverPending();
    const told = yield* allTold;
    assert.lengthOf(told, 1);
    assert.match(told[0]!, /· From .+ to .+\. 1 older message was skipped\.$/);
    assert.propertyVal(yield* statusFor("last_restart"), "state", "needs_attention");
    yield* recordSkips(orgId, "check_in", [
      { ref: "ns:late", reason: "time_passed", at: NOW - HOUR },
    ]);
    yield* TestClock.setTime(DAY_START);
    yield* OfflineCatchUp.deliverPending();
    assert.deepStrictEqual(yield* allTold, told);
    assert.lengthOf(yield* cards, 0);
  }).pipe(Effect.provide(services.pipe(withFixtureClock(NOW - 4 * HOUR)))),
);

it.effect("writes the offline line with known counts, omitted counts and singular nouns", () =>
  Effect.sync(() => {
    const cases = [
      [
        { caughtUp: 4, older: 3, scheduled: 2, checkIns: 2 },
        " Caught up 4 messages; 3 older messages, 2 scheduled runs and 2 check-ins were skipped.",
      ],
      [
        { caughtUp: 4, older: 0, scheduled: 2, checkIns: 2 },
        " Caught up 4 messages; 2 scheduled runs and 2 check-ins were skipped.",
      ],
      [
        { caughtUp: 4, older: 3, scheduled: 0, checkIns: 2 },
        " Caught up 4 messages; 3 older messages and 2 check-ins were skipped.",
      ],
      [
        { caughtUp: 4, older: 3, scheduled: 2, checkIns: 0 },
        " Caught up 4 messages; 3 older messages and 2 scheduled runs were skipped.",
      ],
      [
        { caughtUp: 0, older: 3, scheduled: 2, checkIns: 2 },
        " 3 older messages, 2 scheduled runs and 2 check-ins were skipped.",
      ],
      [
        { caughtUp: 4, older: 0, scheduled: 2, checkIns: 0 },
        " Caught up 4 messages; 2 scheduled runs were skipped.",
      ],
      [
        { caughtUp: 1, older: 1, scheduled: 1, checkIns: 1 },
        " Caught up 1 message; 1 older message, 1 scheduled run and 1 check-in were skipped.",
      ],
      [
        { caughtUp: 1, older: 0, scheduled: 1, checkIns: 0 },
        " Caught up 1 message; 1 scheduled run was skipped.",
      ],
      [
        { caughtUp: 1, older: 0, scheduled: 0, checkIns: 0 },
        " Caught up 1 message; nothing was skipped.",
      ],
      [{ caughtUp: 0, older: 0, scheduled: 0, checkIns: 0 }, " Nothing arrived while it was off."],
      [{ caughtUp: 2 }, " Caught up 2 messages."],
      [{ caughtUp: 0 }, ""],
    ] as const;
    for (const [counts, tail] of cases)
      assert.strictEqual(
        offlineCatchUpWords("Monday", "Tuesday", counts),
        `From Monday to Tuesday.${tail}`,
      );
  }),
);

it.effect("tells of the downtime after the chat and scheduled startup passes", () =>
  withNextTold((nextTold) =>
    Effect.gen(function* () {
      yield* seed;
      yield* OfflineCatchUp.markStarted();
      yield* TestClock.setTime(DAY_START);
      const sql = yield* SqlClient.SqlClient;
      yield* recordSkips(orgId, "message", [
        { ref: "older-than-retention", reason: "older_than_a_day", at: DAY_START - 31 * 24 * HOUR },
      ]);
      const oldSkip = sql`SELECT ref FROM avalon_offline_skips WHERE ref = 'older-than-retention'`;
      const initialPass = Context.get(
        yield* Layer.build(OfflineCatchUp.layer),
        OfflineCatchUp.InitialPass,
      );
      assert.isDefined(initialPass);
      if (initialPass === undefined) return;
      yield* initialPass.started;
      const heartbeat = sql<{
        at: number;
      }>`SELECT last_alive_at AS at FROM avalon_org_state WHERE org_id = ${orgId}`;
      assert.deepStrictEqual(yield* heartbeat, [{ at: DAY_START }]);
      assert.strictEqual((yield* initialPass.lastAlive)?.get(orgId), DAY_START - 4 * HOUR);
      assert.deepInclude(yield* statusFor("last_restart"), {
        state: "ok",
        since: DateTime.formatIso(DateTime.makeUnsafe(DAY_START)),
      });
      assert.deepStrictEqual(yield* oldSkip, [{ ref: "older-than-retention" }]);
      // Recorded by a first pass: the line is read only after a pass begun once they all ended.
      yield* recordSkips(orgId, "message", [
        { ref: "older", reason: "older_than_a_day", at: DAY_START - HOUR },
      ]);

      const scheduler = yield* Layer.build(Scheduler.layer);
      yield* initialPass.observe(Context.get(scheduler, Scheduler.Scheduler)).register(
        "avalon-arrivals",
        sql`INSERT INTO avalon_events (org_id, event_id, agent_id, tag, priority, json, received_at, queued_at)
        VALUES (${orgId}, 'on-start', 'chief', 'chat.message', 'P2', '{"messageId":"on-start"}',
          ${DAY_START - HOUR}, ${DAY_START})`.pipe(Effect.asVoid),
      );
      yield* initialPass.sourcesRegistered(true);
      assert.lengthOf(yield* allTold, 0);
      yield* initialPass.chatDone([]);
      // Two ticks of the five-second scheduler: the second begins after every first pass ended.
      yield* TestClock.adjust("10 seconds");
      yield* nextTold;
      assert.deepStrictEqual(yield* heartbeat, [{ at: DAY_START }]);
      assert.deepStrictEqual(yield* oldSkip, []);
      assert.deepStrictEqual(yield* allTold, [
        "rhea: Avalon Flow was offline · From 6:00 am to 10:00 am. Caught up 1 message; 1 older message was skipped.",
      ]);
    }).pipe(Effect.scoped, Effect.provide(services.pipe(withFixtureClock(DAY_START - 4 * HOUR)))),
  ),
);

it.effect(
  "reports genuine downtime after a failed chat scan without including the intervening uptime",
  () =>
    withNextTold((nextTold) =>
      Effect.gen(function* () {
        yield* seed;
        yield* OfflineCatchUp.markStarted();
        yield* TestClock.setTime(DAY_START);
        const sql = yield* SqlClient.SqlClient;
        yield* recordSkips(orgId, "scheduled", [
          { ref: "during-downtime", reason: "time_passed", at: DAY_START - HOUR },
        ]);
        const buildPass = Effect.gen(function* () {
          const context = yield* Layer.build(OfflineCatchUp.layer);
          const pass = Context.get(context, OfflineCatchUp.InitialPass);
          if (pass === undefined) return yield* Effect.die("Initial pass unavailable");
          return pass;
        });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const pass = yield* buildPass;
            yield* pass.started;
            yield* pass.chatDone(null);
            yield* TestClock.adjust(5 * HOUR);
            assert.deepStrictEqual(yield* sql`SELECT last_alive_at FROM avalon_org_state`, [
              { last_alive_at: DAY_START + 5 * HOUR },
            ]);
            assert.deepStrictEqual(yield* allTold, []);
          }),
        );

        yield* TestClock.adjust("2 minutes");
        const pass = yield* buildPass;
        assert.strictEqual((yield* pass.lastAlive)?.get(orgId), DAY_START - 4 * HOUR);
        yield* pass.sourcesRegistered(false);
        yield* pass.chatDone([]);
        yield* nextTold;
        assert.deepStrictEqual(yield* allTold, [
          "rhea: Avalon Flow was offline · From 6:00 am to 10:00 am. 1 scheduled run was skipped.",
        ]);
      }).pipe(Effect.scoped, Effect.provide(services.pipe(withFixtureClock(DAY_START - 4 * HOUR)))),
    ),
);

const stoppedMailbox = {
  orgId,
  connections: [{ connectionId: "dispatch", name: "Dispatch", since: DAY_START }],
};

it.effect(
  "a mailbox retry outage clears silently and a sign-in failure still gets one notice",
  () =>
    Effect.gen(function* () {
      yield* seed;
      const care = yield* AvalonHostCare.AvalonHostCare;
      const transient = {
        ...stoppedMailbox,
        connections: [{ ...stoppedMailbox.connections[0]!, needsSignIn: false }],
      };
      assert.propertyVal(yield* statusFor("connections"), "state", "ok");
      yield* care.mailboxStopped?.(transient) ?? Effect.void;
      assert.isEmpty(yield* notices);
      assert.deepInclude(yield* statusFor("connections"), { state: "failing", action: null });
      yield* care.mailboxesRead?.({ orgId }) ?? Effect.void;
      assert.isEmpty(yield* notices);
      assert.propertyVal(yield* statusFor("connections"), "state", "ok");
      yield* care.mailboxStopped?.(stoppedMailbox) ?? Effect.void;
      yield* care.mailboxStopped?.(stoppedMailbox) ?? Effect.void;
      assert.lengthOf(yield* notices, 1);
    }).pipe(Effect.provide(daytimeServices)),
);

it.effect("a mailbox trouble reopens within a day without posting again", () =>
  Effect.gen(function* () {
    yield* seed;
    const care = yield* AvalonHostCare.AvalonHostCare;
    assert.propertyVal(yield* statusFor("connections"), "state", "ok");
    yield* care.mailboxStopped?.(stoppedMailbox) ?? Effect.void;
    assert.lengthOf(yield* notices, 1);
    assert.deepInclude(yield* statusFor("connections"), {
      state: "failing",
      action: "Sign in again in Settings › Connections.",
    });
    yield* care.mailboxesRead?.({ orgId }) ?? Effect.void;
    assert.propertyVal(yield* statusFor("connections"), "state", "ok");
    assert.strictEqual((yield* cards)[0]?.open, false);
    yield* TestClock.adjust("1 hour");
    yield* care.mailboxStopped?.(stoppedMailbox) ?? Effect.void;
    assert.lengthOf(yield* notices, 1);
    assert.deepStrictEqual(
      (yield* cards).map((card) => [card.open, card.agents]),
      [[true, []]],
    );
  }).pipe(Effect.provide(daytimeServices)),
);

it.effect("a mailbox trouble after a day posts once", () =>
  Effect.gen(function* () {
    yield* seed;
    const care = yield* AvalonHostCare.AvalonHostCare;
    yield* care.mailboxStopped?.(stoppedMailbox) ?? Effect.void;
    assert.lengthOf(yield* notices, 1);
    yield* care.mailboxesRead?.({ orgId }) ?? Effect.void;
    yield* TestClock.adjust("24 hours");
    yield* care.mailboxStopped?.(stoppedMailbox) ?? Effect.void;
    yield* care.mailboxStopped?.(stoppedMailbox) ?? Effect.void;
    assert.lengthOf(yield* notices, 2);
    assert.deepStrictEqual(
      (yield* cards).map((card) => card.open),
      [false, true],
    );
  }).pipe(Effect.provide(daytimeServices)),
);

it.effect("creates the owner's direct chat for the mailbox trouble when every chat is shared", () =>
  Effect.gen(function* () {
    yield* seed;
    const sql = yield* SqlClient.SqlClient;
    const at = DateTime.formatIso(DateTime.makeUnsafe(DAY_START));
    yield* sql`UPDATE avalon_people SET access = 'owner' WHERE person_id = 'rhea'`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, 'member')`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
      SELECT 'zoya-' || chat_id, org_id, chat_id, 'person', 'zoya', 'member', ${at} FROM avalon_chats`;
    const care = yield* AvalonHostCare.AvalonHostCare;
    yield* care.mailboxStopped?.(stoppedMailbox) ?? Effect.void;
    assert.deepStrictEqual(
      yield* sql`SELECT c.direct_key AS target, m.author_kind AS author FROM avalon_messages m
        JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id WHERE c.org_id = ${orgId}`,
      [{ target: "rhea:chief", author: "system" }],
    );
    assert.deepStrictEqual(
      yield* sql`SELECT m.person_id AS person FROM avalon_chat_members m JOIN avalon_chats c
        ON c.org_id = m.org_id AND c.chat_id = m.chat_id WHERE c.org_id = ${orgId}
        AND c.direct_key = 'rhea:chief' AND m.principal_kind = 'person'`,
      [{ person: "rhea" }],
    );
  }).pipe(Effect.provide(daytimeServices)),
);
