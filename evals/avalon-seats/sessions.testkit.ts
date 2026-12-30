import * as NodeServices from "@effect/platform-node/NodeServices";
import { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import {
  companyWork,
  fullSessionRefusal,
  webSearchRefusal,
} from "../../apps/server/src/avalon/lead/AgentSession.ts";
import { ownerOnlyWakeup, wakeupRun } from "../../apps/server/src/avalon/lead/Audience.testkit.ts";
import { TRIAGE_SEAT_INSTRUCTIONS } from "../../apps/server/src/avalon/lead/outsideTriage.ts";
import {
  FAKES,
  type Observed,
  open,
  type ProviderFake,
} from "../../apps/server/src/avalon/lead/turn/conformance.testkit.ts";
import {
  avalonInstructions,
  BILLS_SEAT_INSTRUCTIONS,
  REVIEW_SEAT_INSTRUCTIONS,
} from "../../apps/server/src/avalon/lead/turn/session.ts";
import { claude } from "../../apps/server/src/avalon/lead/turn/providers/claude.ts";
import {
  captureClaudeOptions,
  claudeFake,
} from "../../apps/server/src/avalon/lead/turn/providers/claude.testkit.ts";
import * as DreamIsolation from "../../apps/server/src/avalon/dreaming/DreamIsolation.ts";
import { AvalonSessionContext } from "../../apps/server/src/avalon/lead/turn/sessionContext.ts";
import * as AvalonPersistence from "../../apps/server/src/avalon/persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../../apps/server/src/avalon/persistence/migratedSqlite.testkit.ts";
import * as ServerConfig from "../../apps/server/src/config.ts";
import type { HarnessId, SeatKind } from "./scenario.ts";

/** The thread each seat opens on, and the instructions its model gets. */
export const SEAT_SESSIONS = {
  owner: {
    thread: `${STORED_ID.prefix}tech`,
    instructions: (driver: string) => avalonInstructions("owner", driver).text,
  },
  shared: {
    thread: `${STORED_ID.shared}tech`,
    instructions: (driver: string) => avalonInstructions("confined", driver).text,
  },
  bills: {
    thread: `${STORED_ID.shared}bills:tech`,
    instructions: () => BILLS_SEAT_INSTRUCTIONS,
  },
  triage: {
    thread: `${STORED_ID.shared}triage:tech`,
    instructions: () => TRIAGE_SEAT_INSTRUCTIONS,
  },
  review: {
    thread: `${STORED_ID.shared}review:tech`,
    instructions: () => REVIEW_SEAT_INSTRUCTIONS,
  },
  /** The provider's own instructions: Avalon adds none to a task it handed out. */
  delegated: { thread: "task-from-lead", instructions: () => undefined },
} satisfies Record<
  Exclude<SeatKind, "dream">,
  { readonly thread: string; readonly instructions: (driver: string) => string | undefined }
>;

/** Avalon's own checks of a session, on this database's turns. */
const judgedBy = (sql: SqlClient.SqlClient) => {
  const judged = Effect.provideService(SqlClient.SqlClient, sql);
  return {
    sql,
    policy: (one: ThreadId) => fullSessionRefusal(one).pipe(judged),
    webRead: (one: ThreadId, host: string | undefined) => webSearchRefusal(one, host).pipe(judged),
    work: (one: ThreadId) =>
      companyWork(one).pipe(
        Effect.map(({ work }) => work),
        judged,
      ),
  };
};
/** The Claude session a turn's thread has, new or opened again, over the turn's own database. */
export const claudeOn = (sql: SqlClient.SqlClient, thread: ThreadId) =>
  open(claudeFake, thread, judgedBy(sql));

const orgId = AvalonOrgId.make("org-seats");
const agentId = AvalonAgentId.make("tech");
/** Links a turn was shown are held by its id for the whole process, so no two turns share one. */
let turns = 0;

export const sessionsLayer = Layer.mergeAll(
  ServerConfig.layerTest(process.cwd(), { prefix: "avalon-seat-evals-" }).pipe(
    Layer.provideMerge(NodeServices.layer),
  ),
  AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer())),
  AvalonSessionContext.layer,
);

/** One agent mid-turn in its owner's chat, with a task it delegated, judged by Avalon's own rows. */
export const agentMidTurn = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { thread } = SEAT_SESSIONS.owner;
  const wakeupId = `wake-seats-${++turns}`;
  yield* ownerOnlyWakeup({ orgId, agentId, wakeupId });
  yield* sql`UPDATE avalon_wakeups SET status = 'running', thread_id = ${thread},
    audience = 'owner_only', run_id = 'run-seats' WHERE wakeup_id = ${wakeupId}`;
  yield* wakeupRun({
    threadId: thread,
    runId: "run-seats",
    ordinal: 1,
    wakeupId,
    status: "running",
  });
  yield* sql`INSERT INTO orchestration_v2_projection_subagents (subagent_id, thread_id, run_id,
      parent_node_id, provider, child_thread_id, origin, status, updated_at, payload_json)
    VALUES ('task-seats', ${thread}, 'run-seats', 'node', 'claudeAgent',
      ${SEAT_SESSIONS.delegated.thread}, 'app_owned', 'running', '', '{}')`;
  const seat = <Session extends Observed>(
    fake: ProviderFake<Session>,
    kind: keyof typeof SEAT_SESSIONS,
    browserTools?: boolean,
  ) =>
    open(fake, SEAT_SESSIONS[kind].thread, {
      ...judgedBy(sql),
      ...(browserTools === undefined ? {} : { browserTools }),
      ...(kind === "delegated" ? { cwd: (stateDir: string) => `${stateDir}/scratch` } : {}),
    });
  /** The running turn read words from outside the company. */
  const readOutside = sql`INSERT INTO avalon_wakeup_outside_reads (org_id, wakeup_id, read_at, source)
    VALUES (${orgId}, ${wakeupId}, 0, 'conn_mail')`;
  const readNothing = sql`DELETE FROM avalon_wakeup_outside_reads WHERE org_id = ${orgId}`;
  return { seat, readOutside, readNothing };
});

export const fakeFor = (harness: HarnessId) => FAKES.find(({ driver }) => driver === harness)!;

/** A dream's Claude session as its own isolation leaves it, and a file on each side of its checkout. */
export const openDream = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const checkout = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const elsewhere = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const inside = `${checkout}/notes.md`;
  const outside = `${elsewhere}/notes.md`;
  yield* fs.writeFileString(inside, "x");
  yield* fs.writeFileString(outside, "x");
  const { options } = yield* captureClaudeOptions(
    {
      thread: `${STORED_ID.dream}fixture:extract`,
      cwd: checkout,
      model: claudeFake.models[0]!,
      environment: { PATH: "/usr/bin", HOME: elsewhere },
    },
    true,
    undefined,
    {},
    (base) => DreamIsolation.claudeQueryRunner(claude.install(base)),
  );
  return { inside, outside, options };
});
