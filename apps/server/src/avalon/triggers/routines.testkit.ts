import { AvalonOrgId, AvalonMemoryItemId, MemoryItemHead } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as Memory from "../memory/Memory.ts";
import * as Chat from "../chat/AvalonChatService.ts";
import * as Repository from "../chat/AvalonChatRepository.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import * as Persistence from "../persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as EventQueue from "../lead/AvalonEventQueue.ts";
import * as AvalonRecords from "../work/AvalonRecords.ts";
import * as TriggerStore from "./AvalonTriggerStore.ts";
import * as TriggerInbox from "./AvalonTriggerInbox.ts";
import * as TriggerScheduler from "./AvalonTriggerScheduler.ts";
import * as Routines from "./routines.ts";
import * as OwnerCheck from "./ownerCheck.ts";

export const orgId = AvalonOrgId.make("a");
export const otherOrg = AvalonOrgId.make("b");
const timestamp = "2026-11-07T00:00:00.000Z";
const decodeHead = Schema.decodeUnknownSync(MemoryItemHead);
export const item = (id: string, overrides: Partial<MemoryItemHead> = {}) =>
  decodeHead({
    orgId,
    id: AvalonMemoryItemId.make(id),
    path: `claims/${id}.md`,
    kind: "claim",
    title: id,
    status: "open",
    due: null,
    recorded_at: "2026-09-01",
    valid_from: "2026-09-01",
    invalid_at: null,
    superseded_by: null,
    review_by: "2026-12-01",
    source: "owner-chat",
    said_by: "owner",
    trust: "owner",
    links: ["https://example.com/evidence"],
    ...overrides,
  });
export function fixture<E = never>(
  items: ReadonlyArray<MemoryItemHead> = [],
  options: {
    query?: (sql: SqlClient.SqlClient) => Memory.Memory["Service"]["query"];
    register?: Scheduler.Scheduler["Service"]["register"];
    sqlite?: Layer.Layer<SqlClient.SqlClient, Layer.Error<ReturnType<typeof Sqlite.layerFromPath>>>;
    /** Replaces the mock, e.g. with the real layer over a fake repository. */
    memory?: Layer.Layer<Memory.Memory, E, SqlClient.SqlClient | Repository.AvalonChatRepository>;
  } = {},
) {
  const rawDatabase = Persistence.layer.pipe(
    Layer.provideMerge(options.sqlite ?? makeMigratedSqliteLayer()),
  );
  // Start at 2026-01-01 when the caller has not positioned TestClock yet so retention does not replay from 1970.
  const database = Layer.unwrap(
    Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) =>
        now === 0 ? TestClock.setTime(Date.parse("2026-01-01T00:00:00.000Z")) : Effect.void,
      ),
      Effect.as(rawDatabase),
    ),
  );
  const repositories = Layer.mergeAll(
    Repository.layer,
    TriggerStore.layer,
    TriggerInbox.layer,
    EventQueue.layer,
  ).pipe(
    Layer.provideMerge(database),
    Layer.provide(Layer.mock(ThreadManagement.ThreadManagementService)({})),
  );
  const dependencies = Layer.mergeAll(
    options.memory ??
      Layer.unwrap(
        Effect.map(SqlClient.SqlClient, (sql) => {
          // Memory takes its org lock, which load holds while it waits for the SQLite writer.
          const outsideTransaction = <A, E>(name: string, effect: Effect.Effect<A, E>) =>
            Effect.serviceOption(sql.transactionService).pipe(
              Effect.flatMap((open) =>
                Option.isSome(open)
                  ? Effect.die(`Memory.${name} ran inside a SQLite transaction`)
                  : effect,
              ),
            );
          const query =
            options.query?.(sql) ??
            ((orgId: AvalonOrgId) =>
              Effect.succeed(
                items
                  .filter((item) => item.orgId === orgId)
                  .map((item) => ({ ...item, duplicate: false })),
              ));
          return Layer.mock(Memory.Memory)({
            query: (orgId, input) => outsideTransaction("query", query(orgId, input)),
            prepareWakeup: (orgId, _wakeupId, view) =>
              Effect.succeed({
                head: "head",
                indexAsOf: DateTime.makeUnsafe(0),
                read: `/memory/${orgId}/memory-read-${view?.lead ?? "shared"}`,
              }),
            readItemQuietly: (orgId, id) => {
              const head = items.find((item) => item.orgId === orgId && item.id === id);
              return outsideTransaction(
                "readItemQuietly",
                head === undefined
                  ? Effect.fail(new Memory.MemoryNotFound({ orgId, id }))
                  : Effect.succeed({ head, body: "Body\n" }),
              );
            },
            items: (orgId) =>
              outsideTransaction(
                "items",
                Effect.succeed(
                  items
                    .filter((item) => item.orgId === orgId)
                    .map((head) => ({ head, body: "Body\n" })),
                ),
              ),
          });
        }),
      ),
    Chat.layer.pipe(Layer.provideMerge(Hub.layer)),
    TriggerScheduler.layer,
  ).pipe(
    Layer.provideMerge(repositories),
    Layer.provide(
      Layer.succeed(Scheduler.Scheduler, { register: options.register ?? (() => Effect.void) }),
    ),
  );
  const owner = Layer.mergeAll(OwnerCheck.layer, AvalonRecords.layer).pipe(
    Layer.provideMerge(dependencies),
  );
  return Routines.layer.pipe(
    Layer.provideMerge(owner),
    Layer.provideMerge(
      Layer.succeed(Scheduler.Scheduler, { register: options.register ?? (() => Effect.void) }),
    ),
  );
}
export const seed = Effect.fn("test.routinesSeed")(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const org of [orgId, otherOrg]) {
    const agent = `lead-${org}`;
    yield* sql`INSERT INTO avalon_orgs VALUES (${org}, 'Avalon', ${timestamp})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at) VALUES (${`owner-${org}`}, ${org}, 'owner', 'Owner', ${timestamp})`;
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at) VALUES (${agent}, ${org}, 'Lead', 'lead', ${`owner-${org}`}, ${timestamp})`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at) VALUES (${`chat-${org}`}, ${org}, 'direct', ${`direct-${org}`}, 0, ${timestamp})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at) VALUES (${`owner-member-${org}`}, ${org}, ${`chat-${org}`}, 'person', ${`owner-${org}`}, 'owner', ${timestamp})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at) VALUES (${`lead-member-${org}`}, ${org}, ${`chat-${org}`}, 'agent', ${agent}, 'member', ${timestamp})`;
    yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id) VALUES (${agent}, ${org}, 'Lead', 0, '{}', '[]', ${`chat-${org}`})`;
    // Routines are off for a new company now; these tests drive them, so they are turned on.
    for (const routine of ["morning_brief", "evening_summary", "owner_check"])
      yield* sql`INSERT INTO avalon_routine_preferences (org_id, routine, enabled) VALUES (${org}, ${routine}, 1)`;
  }
});

/** Another live lead in `org`, with its own direct chat to the org's owner. */
export const addLead = Effect.fn("test.routinesAddLead")(function* (
  org: string,
  agent: string,
  domain: string,
  createdAt: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = `chat-${agent}`;
  yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at) VALUES (${agent}, ${org}, ${agent}, 'lead', ${`owner-${org}`}, ${createdAt})`;
  yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at) VALUES (${chat}, ${org}, 'direct', ${`owner-${org}:${agent}`}, 0, ${createdAt})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id, role, joined_at) VALUES (${`owner-${chat}`}, ${org}, ${chat}, 'person', ${`owner-${org}`}, 'owner', ${createdAt})`;
  yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, agent_id, role, joined_at) VALUES (${`agent-${chat}`}, ${org}, ${chat}, 'agent', ${agent}, 'member', ${createdAt})`;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json, worker_projects_json, owner_chat_id, domain) VALUES (${agent}, ${org}, ${agent}, 0, '{}', '[]', ${chat}, ${domain})`;
});
