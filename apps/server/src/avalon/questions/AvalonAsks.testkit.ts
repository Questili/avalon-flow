import * as Clock from "effect/Clock";
import { recordAudience, turnAudience } from "../lead/Audience.ts";
import { wakeEvent } from "../lead/ChatWake.ts";
import {
  AvalonAgentId,
  AvalonEventId,
  AvalonWakeupId,
  AvalonChatId,
  AvalonMemberId,
  AvalonOrgId,
  AvalonPersonId,
  ThreadId,
  type AvalonPersonAccess,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as Chat from "../chat/layer.ts";
import type { AvalonChatHub } from "../chat/AvalonChatHub.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonBudget } from "../lead/AvalonBudget.ts";
import { AvalonConnections } from "../connections/ConnectionsService.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { environment } from "../chat/TaskCard.testkit.ts";
import { withFixtureClock } from "../fixtureClock.testkit.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import { run } from "../widgets/cardActions.ts";
import { AvalonRecords } from "../work/AvalonRecords.ts";
import { AvalonAsks } from "./AvalonAsks.ts";

export const started = Date.parse("2026-11-27T12:00:00.000Z");
export const layer = Chat.layerWithWork.pipe(
  Layer.provideMerge(AvalonPersistence.layer.pipe(Layer.provideMerge(makeMigratedSqliteLayer()))),
  Layer.provideMerge(environment),
  withFixtureClock(started),
);
export const orgId = AvalonOrgId.make("tidewater");
export const agentId = AvalonAgentId.make("finance");
export const threadId = ThreadId.make("finance-thread");
export const groupId = AvalonChatId.make("team-chat");
export const wakeupId = AvalonWakeupId.make("open-turn");
export const at = DateTime.formatIso(DateTime.makeUnsafe(started));
const person = (name: string) =>
  ({ _tag: "person", orgId, personId: AvalonPersonId.make(name.toLowerCase()) }) as const;
export const rhea = person("Rhea");
export const meera = person("Meera");
export const zoya = person("Zoya");
export const arjun = person("Arjun");

export const seed = Effect.fn("test.seedAsks")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* AvalonChatRepository;
  const chat = yield* AvalonChatService;
  const asks = yield* AvalonAsks;
  const queue = yield* AvalonEventQueue;
  const records = yield* AvalonRecords;
  yield* repo.insertOrg({ orgId, name: "Tidewater Freight", createdAt: at });
  for (const [name, access] of [
    ["Rhea", "owner"],
    ["Meera", "co_owner"],
    ["Zoya", "member"],
    ["Arjun", "member"],
  ] satisfies ReadonlyArray<readonly [string, AvalonPersonAccess]>) {
    yield* repo.insertPerson({
      ...person(name),
      handle: name.toLowerCase(),
      displayName: name,
      githubLogin: null,
      createdAt: at,
    });
    yield* sql`UPDATE avalon_people SET access = ${access}, time_zone = 'Etc/UTC'
      WHERE org_id = ${orgId} AND person_id = ${person(name).personId}`;
  }
  yield* repo.insertAgent({
    orgId,
    agentId,
    ownerPersonId: rhea.personId,
    displayName: "Finance",
    role: "lead",
    createdAt: at,
  });
  yield* repo.registerAgentThread({
    orgId,
    agentId,
    threadId,
    startedAt: at,
    endedAt: null,
  });
  const direct = yield* chat.createDirect(rhea, { orgId, agentId });
  yield* sql`INSERT INTO avalon_leads (org_id, agent_id, name, level_since, thread_id,
    models_json, worker_projects_json, owner_chat_id)
    VALUES (${orgId}, ${agentId}, 'Finance', 0, ${threadId}, '{}', '[]', ${direct.chatId})`;
  yield* repo.createChat({
    orgId,
    chatId: groupId,
    kind: "team_group",
    title: "Team chat",
    teamId: null,
    directKey: null,
    lastMessageAt: null,
    createdAt: at,
    archivedAt: null,
  });
  for (const principal of [rhea, zoya, arjun, meera, { _tag: "agent", agentId } as const]) {
    const id = principal._tag === "person" ? principal.personId : principal.agentId;
    yield* repo.addMember({
      orgId,
      chatId: groupId,
      memberId: AvalonMemberId.make(`group:${id}`),
      principal,
      role: id === "rhea" ? "owner" : "member",
      joinedAt: at,
      leftAt: null,
      mutedUntil: null,
    });
  }
  const services = yield* Effect.context<
    | AvalonBudget
    | AvalonChatRepository
    | AvalonChatHub
    | AvalonChatService
    | AvalonEventQueue
    | AvalonIdentity
    | AvalonRecords
    | SqlClient.SqlClient
  >();
  yield* chat.attachChoiceAnswers((input) =>
    input.plan === undefined
      ? Effect.undefined
      : run(input, input.plan, { records, chat }).pipe(
          Effect.provide(Layer.mock(AvalonConnections)({})),
          Effect.provide(services),
        ),
  );
  yield* records.attachClosing({
    subject: () => Effect.void,
    savedFacts: () => Effect.void,
    mootAsks: ({ key, state }) =>
      chat.mootAsks({ orgId, reason: { kind: "record", key, state } }).pipe(Effect.asVoid),
  });
  const open = Effect.fn("test.openAsk")(function* (
    opts: Partial<Extract<Parameters<typeof asks.open>[0], { source: "agent" }>> = {},
  ) {
    yield* sql`INSERT INTO avalon_wakeups (org_id, agent_id, wakeup_id, model, started_at, status, event_ids)
      VALUES (${orgId}, ${agentId}, ${wakeupId}, 'test', ${started}, 'running', '[]')
      ON CONFLICT (org_id, wakeup_id) DO NOTHING`;
    return yield* asks.open({
      source: "agent",
      wakeupId,
      orgId,
      agentId,
      askerChatId: groupId,
      to: zoya.personId,
      clientId: "request-1",
      question: "Which shipment should we move?",
      options: [{ label: "Juniper" }, { label: "Neither" }],
      about: [],
      ...opts,
    });
  });
  const events = sql<{ key: string; agent: string }>`SELECT dedupe_key AS key, agent_id AS agent
    FROM avalon_events WHERE org_id = ${orgId} AND dedupe_key LIKE 'ask:%'
      AND dedupe_key NOT LIKE '%:receipt' ORDER BY rowid`;
  return { sql, repo, chat, asks, open, events, queue, direct, records };
});

export const askTurn = Effect.fn("test.askTurn")(function* (
  id: string,
  chatId: AvalonChatId,
  who?: typeof rhea,
) {
  const chat = yield* AvalonChatService;
  const queue = yield* AvalonEventQueue;
  const now = yield* Clock.currentTimeMillis;
  const wakeupId = AvalonWakeupId.make(id);
  if (who === undefined) {
    yield* queue.enqueue({
      _tag: "routine",
      routine: "morning_brief",
      orgId,
      agentId,
      dedupeKey: null,
      eventId: AvalonEventId.make(id),
      receivedAt: DateTime.makeUnsafe(now),
      provenance: { _tag: "system" },
    });
  } else {
    const message = yield* chat.send(who, { chatId, body: id, clientMessageId: id });
    yield* queue.enqueue(wakeEvent(message, agentId, undefined));
  }
  const [ready] = yield* queue.readyLeads(orgId);
  yield* TestClock.setTime(ready!.readyAt);
  const claimed = yield* Effect.scoped(queue.claim({ orgId, agentId, wakeupId, model: "test" }));
  if (claimed.length === 0) return yield* Effect.die("No test turn");
  const lead = {
    _tag: "agent" as const,
    orgId,
    agentId,
    threadId,
    ownerPersonId: rhea.personId,
    wakeupId,
    startedAt: now,
  };
  yield* recordAudience(lead, yield* turnAudience(lead));
  return lead;
});
