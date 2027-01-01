// oxlint-disable effecttsgo/node-builtin-import -- puts real database files back, as the scripts do.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonChatId, AvalonMemberId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as AvalonChatRepository from "../chat/AvalonChatRepository.ts";
import { MINUTE_MS } from "../durations.ts";
import { seedMigratedSqliteFile } from "../persistence/migratedSqlite.testkit.ts";
import { readAlive, readMark, writeAlive } from "./mark.ts";
import { takeIn } from "./takeIn.ts";
import { tellEveryone } from "./tell.ts";

const orgId = AvalonOrgId.make("harbour");
const chat = {
  orgId,
  chatId: AvalonChatId.make("front-desk"),
  memberId: AvalonMemberId.make("zoya-in"),
};
// Tuesday 17 November 2026, 3:34 in the morning in Mumbai.
const COPY_AT = Date.parse("2026-11-16T22:04:00Z");
const PUT_BACK_AT = COPY_AT + 9 * 60 * MINUTE_MS;

type Running =
  | SqlClient.SqlClient
  | AvalonChatRepository.AvalonChatRepository
  | ServerConfig.ServerConfig;

/** A company's folder whose server can be stopped, copied, and started on a copy. */
const makeCompany = Effect.fn(function* () {
  const base = yield* Effect.acquireRelease(
    Effect.sync(() =>
      NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "went-back-"))),
    ),
    (made) => Effect.sync(() => NodeFS.rmSync(made, { recursive: true, force: true })),
  );
  const config = ServerConfig.layerTest(base, base).pipe(Layer.provide(NodeServices.layer));
  const { stateDir: dir } = yield* ServerConfig.ServerConfig.pipe(Effect.provide(config));
  NodeFS.mkdirSync(dir, { recursive: true });
  const db = NodePath.join(dir, "statev2.sqlite");
  yield* seedMigratedSqliteFile(db);
  const server = AvalonChatRepository.layer.pipe(
    Layer.provideMerge(NodeSqliteClient.layer({ filename: db })),
    Layer.provideMerge(config),
  );
  /** One life of the server: the database opens, `life` runs, and it closes. */
  const run = <A, E>(life: Effect.Effect<A, E, Running>) => life.pipe(Effect.provide(server));
  yield* run(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const at = "2026-11-16T10:00:00.000Z";
      yield* sql`INSERT INTO avalon_orgs (org_id, name, created_at)
        VALUES (${orgId}, 'Harbour', ${at})`;
      yield* sql`INSERT INTO avalon_people
          (person_id, org_id, handle, display_name, created_at, access, time_zone)
        VALUES ('rhea', ${orgId}, 'rhea', 'Rhea', ${at}, 'owner', 'Asia/Kolkata'),
          ('zoya', ${orgId}, 'zoya', 'Zoya', ${at}, 'member', 'Europe/London')`;
      yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, title, last_seq, change_seq, created_at)
        VALUES (${orgId}, ${chat.chatId}, 'team_group', 'Front desk', 0, 0, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members
          (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at)
        VALUES (${chat.memberId}, ${orgId}, ${chat.chatId}, 'person', 'zoya', 'member', ${at})`;
      yield* sql`INSERT INTO avalon_org_state (org_id, last_alive_at, stop_managed)
        VALUES (${orgId}, ${COPY_AT}, 0)`;
    }),
  );
  return { dir, db, run };
});

const say = Effect.fn(function* (body: string) {
  const sql = yield* SqlClient.SqlClient;
  const [now] = yield* sql<{ seq: number; change: number }>`UPDATE avalon_chats
    SET last_seq = last_seq + 1, change_seq = change_seq + 1 WHERE chat_id = ${chat.chatId}
    RETURNING last_seq AS seq, change_seq AS change`;
  yield* sql`INSERT INTO avalon_messages
      (message_id, org_id, chat_id, seq, change_seq, author_kind, author_person_id, author_member_id,
       author_role, kind, body, mentions_json, status, created_at)
    VALUES (${body}, ${orgId}, ${chat.chatId}, ${now!.seq}, ${now!.change}, 'human', 'zoya',
      ${chat.memberId}, 'member', 'text', ${body}, '[]', 'posted', '2026-11-16T22:00:00.000Z')`;
  // What a phone that has read this far asks the server with next time.
  return { afterSeq: now!.seq, afterChangeSeq: now!.change };
});

const resume = (cursor: { readonly afterSeq: number; readonly afterChangeSeq: number }) =>
  AvalonChatRepository.AvalonChatRepository.pipe(
    Effect.flatMap((repo) => repo.resume({ ...chat, ...cursor })),
  );

const start = takeIn().pipe(Effect.andThen(tellEveryone()));
const told = SqlClient.SqlClient.pipe(
  Effect.flatMap(
    (sql) => sql<{ said: string }>`SELECT person_id || ': ' || line AS said
    FROM avalon_bell WHERE replaced = 0 ORDER BY person_id`,
  ),
  Effect.map((rows) => rows.map(({ said }) => said)),
);

const leaveMark = (dir: string, mark: Record<string, unknown> = {}) =>
  NodeFS.writeFileSync(
    NodePath.join(dir, "avalon-went-back.json"),
    JSON.stringify({
      history: "a1b2c3d4-0000-4000-8000-000000000001",
      road: "restore",
      lost: "after_copy",
      copyAt: COPY_AT,
      putBackAt: PUT_BACK_AT,
      replaced: null,
      ...mark,
    }),
  );

it.effect("a phone that was ahead of the copy drops what is gone, and everyone is told once", () =>
  Effect.gen(function* () {
    const { dir, db, run } = yield* makeCompany();
    yield* run(say("kept"));
    NodeFS.copyFileSync(db, `${db}.copy`);
    yield* run(say("lost one"));
    const ahead = yield* run(say("lost two"));
    NodeFS.renameSync(db, `${db}.newer`);
    NodeFS.copyFileSync(`${db}.copy`, db);
    leaveMark(dir, { replaced: `${db}.newer` });
    yield* TestClock.setTime(PUT_BACK_AT + MINUTE_MS);
    yield* run(
      Effect.gen(function* () {
        yield* start;
        // The same numbers the lost messages had, which used to hide these from that phone.
        yield* say("new one");
        const caughtUp = yield* say("new two");
        const answer = yield* resume(ahead);
        assert.isTrue(answer.reset);
        assert.propertyVal(answer, "cleared", true);
        assert.isAbove(caughtUp.afterChangeSeq, ahead.afterChangeSeq);
        assert.isFalse((yield* resume(caughtUp)).reset);
        const sql = yield* SqlClient.SqlClient;
        // Nothing later says that what was lost was downtime with nothing skipped.
        assert.deepStrictEqual(yield* sql`SELECT last_alive_at AS at FROM avalon_org_state`, [
          { at: PUT_BACK_AT },
        ]);
      }),
    );
    assert.isUndefined(readMark(dir, 0));
    yield* run(start);
    assert.deepStrictEqual(yield* run(told), [
      "rhea: Restored to Tuesday 3:34 am. Anything after that is gone from Avalon Flow.",
      "zoya: Restored to Monday 10:04 pm. Anything after that is gone from Avalon Flow.",
    ]);

    // Going back to the very same copy again: a phone that read on in between is ahead again.
    const between = yield* run(say("new three"));
    NodeFS.copyFileSync(`${db}.copy`, db);
    leaveMark(dir, { history: "a1b2c3d4-0000-4000-8000-000000000002" });
    yield* TestClock.adjust("1 minute");
    yield* run(start);
    assert.isTrue((yield* run(resume(between))).reset);
  }),
);

it.effect("going back says nothing when nothing was written after the copy", () =>
  Effect.gen(function* () {
    const { dir, db, run } = yield* makeCompany();
    const reader = yield* run(say("kept"));
    NodeFS.copyFileSync(db, `${db}.newer`);
    leaveMark(dir, { road: "update", replaced: `${db}.newer` });
    yield* TestClock.setTime(PUT_BACK_AT + MINUTE_MS);
    yield* run(start);
    assert.isFalse((yield* run(resume(reader))).reset);
    assert.deepStrictEqual(yield* run(told), []);

    // A newer database that can't be read can't vouch for that, and doesn't stop the start.
    NodeFS.writeFileSync(`${db}.broken`, "not a database");
    leaveMark(dir, { history: "broken-00000001", replaced: `${db}.broken` });
    yield* run(start);
    assert.lengthOf(yield* run(told), 2);
  }),
);

it.effect("a database swapped by hand is noticed, an ordinary restart is not", () =>
  Effect.gen(function* () {
    const { dir, run } = yield* makeCompany();
    yield* TestClock.setTime(PUT_BACK_AT);
    writeAlive(dir, COPY_AT);
    yield* run(start);
    assert.deepStrictEqual(yield* run(told), []);

    writeAlive(dir, PUT_BACK_AT - MINUTE_MS);
    yield* run(start);
    assert.lengthOf(yield* run(told), 2);
    yield* run(start);
    assert.strictEqual(readAlive(dir), PUT_BACK_AT - MINUTE_MS);
    const times = yield* run(
      SqlClient.SqlClient.pipe(
        Effect.flatMap((sql) => sql`SELECT road, copy_at AS copy FROM avalon_went_back`),
      ),
    );
    assert.deepStrictEqual(times, [{ road: "noticed", copy: COPY_AT }]);
  }),
);
