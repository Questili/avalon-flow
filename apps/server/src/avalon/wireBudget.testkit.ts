// oxlint-disable effecttsgo/global-date -- fixed invented dates.
// Loaded first: the chat and trigger modules import each other.
import "./chat/AvalonChatService.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AvalonChatError,
  AvalonFinanceRpcs,
  AvalonMoneyEvent,
  AvalonOrgId,
  AvalonPersonId,
  AvalonPulseRpcs,
  AvalonPulseEvent,
  AvalonRefreshes,
  AvalonWorkEvent,
  AvalonWorkRpcs,
  AVALON_PULSE_LATER_SENSES,
} from "@t3tools/contracts";
import { scopesNamed } from "./access/AvalonScopes.testkit.ts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import { AvalonIdentity, type PersonIdentity } from "./chat/AvalonIdentity.ts";
import * as RefreshHub from "./chat/AvalonRefreshHub.ts";
import * as AvalonEventQueue from "./lead/AvalonEventQueue.ts";
import { AvalonLevelGate } from "./lead/LevelGate.ts";
import * as AvalonPersistence from "./persistence/AvalonPersistence.ts";
import { makeMigratedSqliteLayer } from "./persistence/migratedSqlite.testkit.ts";
import * as Pulse from "./pulse/people.ts";
import { addJobs, publishJobs } from "./spaceEngine/waits/jobs.testkit.ts";
import * as Docs from "./docs/docs.ts";
import * as AvalonImport from "./work/AvalonImport.ts";
import * as AvalonRecords from "./work/AvalonRecords.ts";
import * as Clients from "./work/ownerClients.ts";
import * as Money from "./work/ownerMoney.ts";
import * as Work from "./work/ownerWork.ts";

// The wire budget's invented company and Avalon's hot reads, shared by wireBudget.test.ts (at
// BASE_SIZE, pinned in avalonWireBudget.json) and scripts/avalon-wire-scaled.ts (at a real size).

export const orgId = AvalonOrgId.make("org");
export const ownerId = AvalonPersonId.make("owner");
export const coOwnerId = AvalonPersonId.make("meera");
export const memberId = AvalonPersonId.make("zoya");
export const NOW = Date.parse("2026-11-12T06:00:00.000Z");
export const created = "2026-01-01T00:00:00.000Z";
/** An answer with no `limit` a client could pass; paged answers are bounded by their page. */
export const UNPAGED_CEILING = 32 * 1024;
const PAGE_CEILING = 64 * 1024;

export interface SeedSize {
  readonly clients: number;
  readonly projects: number;
  readonly tasks: number;
  readonly invoices: number;
  readonly expenses: number;
  readonly docs: number;
}

export const BASE_SIZE: SeedSize = {
  clients: 60,
  projects: 12,
  tasks: 200,
  invoices: 60,
  expenses: 60,
  docs: 100,
};

export const day = (offset: number) =>
  new Date(NOW + offset * 86_400_000).toISOString().slice(0, 10);
const pick = <A>(list: ReadonlyArray<A>, index: number) => list[index % list.length]!;
const THINGS = ["the booking API", "the pricing page", "the release notes", "the clinic dashboard"];

/** The bench seed's shape: clients, projects, tasks and a year of money, however many there are. */
function importLines(size: SeedSize): ReadonlyArray<string> {
  const rows: Array<unknown> = [
    {
      format: "avalon-import",
      version: 1,
      batch: "wire-budget",
      source: "wire budget",
      lists: [
        { list: "invoices", template: "invoices" },
        { list: "expenses", template: "expenses" },
      ],
    },
  ];
  for (let i = 0; i < size.clients; i++)
    rows.push({
      client: { source: `c${i}`, name: `Invented Client ${i + 1}`, createdAt: day(-300) },
    });
  for (let i = 0; i < size.projects; i++)
    rows.push({
      project: {
        source: `p${i}`,
        name: `Project ${i + 1}`,
        client: `c${(i * 5) % size.clients}`,
        createdAt: day(-200),
      },
    });
  for (let i = 0; i < size.tasks; i++)
    rows.push({
      entry: {
        source: `t${i}`,
        list: "work",
        title: `${pick(["Design", "Review", "Ship", "Fix"], i)} ${pick(THINGS, i)} (${i + 1})`,
        project: `p${i % size.projects}`,
        state: i % 3 === 0 ? "done" : i % 5 === 0 ? "waiting" : "open",
        due: day((i % 60) - 20),
        createdAt: day(-90),
        ...(i % 3 === 0 ? { closedAt: day(-2) } : {}),
      },
    });
  // Money spans one year at any size; amounts repeat every 300 entries.
  const dated = (i: number) => -((6 * i) % 365);
  for (let i = 0; i < size.invoices; i++) {
    const paid = i % 4 !== 0;
    const amount = `${20_000 + (i % 300) * 1_000}.00`;
    rows.push({
      entry: {
        source: `i${i}`,
        list: "invoices",
        title: `Invoice ${i + 1}`,
        client: `c${i % size.clients}`,
        project: `p${i % size.projects}`,
        state: paid ? "done" : "waiting",
        date: day(dated(i)),
        due: day(dated(i) + 15),
        amount,
        number: `WB/${i + 1}`,
        createdAt: day(dated(i)),
        ...(paid ? { payments: [{ source: `pay${i}`, amount, paidOn: day(dated(i) + 5) }] } : {}),
      },
    });
  }
  for (let i = 0; i < size.expenses; i++)
    rows.push({
      entry: {
        source: `e${i}`,
        list: "expenses",
        title: `Expense ${i + 1}`,
        category: pick(["software", "travel", "rent"], i),
        state: "done",
        date: day(dated(i)),
        amount: `${500 + (i % 300) * 100}.00`,
        createdAt: day(dated(i)),
      },
    });
  return rows.map((row) => JSON.stringify(row));
}

export const ownerWriter = {
  actor: { _tag: "person" as const, personId: ownerId },
  via: "owner" as const,
};

export const seed = Effect.fn("AvalonWireBudget.seed")(function* (size: SeedSize) {
  const sql = yield* SqlClient.SqlClient;
  yield* TestClock.setTime(NOW);
  yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Studio', ${created})`;
  yield* sql`INSERT INTO avalon_trigger_settings (org_id, time_zone, morning_brief, evening_summary,
      dream, full_rebuild_weekday, owner_check_weekday, owner_check, quiet_hours_json)
    VALUES (${orgId}, 'Asia/Kolkata', '08:00', '18:00', '02:00', 0, 1, '09:00', '[]')`;
  for (const [person, access] of [
    [ownerId, "owner"],
    [coOwnerId, "co_owner"],
    [memberId, "member"],
  ] as const)
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
        sees_docs, sees_clients)
      VALUES (${person}, ${orgId}, ${person}, ${person}, ${created}, ${access}, 1, 1)`;
  yield* scopesNamed(orgId);
  // Change numbers are kept for teammates who have signed in.
  yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
    VALUES ('session-zoya', ${orgId}, ${memberId}, 0)`;
  yield* (yield* AvalonImport.AvalonImport).apply(
    orgId,
    ownerId,
    Stream.fromIterable(importLines(size)),
  );
  for (let i = 0; i < size.docs; i++)
    yield* Docs.create(
      orgId,
      ownerWriter,
      {},
      {
        title: `Invented doc ${i + 1}`,
        body: `# Invented doc ${i + 1}\n\nWhat was agreed, in a few invented lines.\n`,
        owner: { _tag: "person", personId: ownerId },
        summary: "Created",
        originKey: `wire-budget:doc:${i}`,
        ...(i % 4 === 0 ? { company: true } : {}),
      },
    );
  // Some open tasks are the member's, as the owner hands them out.
  const open = yield* sql<{ key: string }>`SELECT key FROM avalon_records
    WHERE org_id = ${orgId} AND register_id = 'work' AND state NOT IN ('done', 'dropped')
    ORDER BY key LIMIT 30`;
  for (const { key } of open.filter((_, i) => i % 2 === 0))
    yield* Work.assign(as(ownerId), {
      orgId,
      key,
      to: { _tag: "person", personId: memberId },
    });
  // As many open jobs in a Space, a third of them late: what needs attention.
  yield* publishJobs(orgId, ownerId, { [memberId]: "hand" });
  yield* addJobs(
    orgId,
    ownerId,
    Array.from({ length: size.tasks }, (_, i) => ({
      what: `${pick(["Design", "Review", "Ship", "Fix"], i)} ${pick(THINGS, i)} (${i + 1})`,
      holder: pick([ownerId, memberId, coOwnerId], i),
      due: day((i % 60) - 20),
    })),
  );
});

export const as = (personId: AvalonPersonId): ReadonlyArray<PersonIdentity> => [
  { _tag: "person", orgId, personId },
];

export const successOf = (
  rpcs: ReadonlyArray<{ readonly _tag: string; readonly successSchema: Schema.Top }>,
  tag: string,
) => rpcs.find((rpc) => rpc._tag === tag)!.successSchema;
/** Bytes of the JSON the socket carries: the RPC's success schema, encoded. */
export const wireBytes = (schema: Schema.Top, value: unknown) =>
  Buffer.byteLength(
    JSON.stringify(Schema.encodeUnknownSync(schema as Schema.Codec<unknown>)(value)),
  );

export const SCHEMAS = {
  list: successOf(AvalonWorkRpcs, "avalon.work.list"),
  summary: successOf(AvalonWorkRpcs, "avalon.work.summary"),
  parties: successOf(AvalonWorkRpcs, "avalon.work.parties"),
  projects: successOf(AvalonWorkRpcs, "avalon.work.projects"),
  subscribe: AvalonWorkEvent,
  money: successOf(AvalonFinanceRpcs, "avalon.work.money"),
  lists: successOf(AvalonFinanceRpcs, "avalon.work.lists"),
  pulse: successOf(AvalonPulseRpcs, "avalon.pulse.read"),
  pulseEvent: AvalonPulseEvent,
  moneyEvent: AvalonMoneyEvent,
  refreshes: AvalonRefreshes,
};

export type Services = Layer.Success<typeof layer>;
type Run = (
  people: ReadonlyArray<PersonIdentity>,
  me: AvalonPersonId,
) => Effect.Effect<object, unknown, Services>;

interface Read {
  readonly name: string;
  /** A client can pass a `limit`; unpaged answers are held under `UNPAGED_CEILING`. */
  readonly paged: boolean;
  /** A list the person asked to see all of: the one kind of read `byteCeiling` lets grow. */
  readonly grows?: true;
  readonly schema: Schema.Top;
  /** The answer's field that holds its rows; none for a summary. */
  readonly rows?: string;
  readonly run: Run;
}

const endOfToday = new Date(NOW + 86_400_000).toISOString();

const attention = {
  orgId,
  includeHandled: true,
  acceptSenses: AVALON_PULSE_LATER_SENSES,
} as const;

/** Each hot read as today's web and phone ask it; `Legacy` ones as an older phone app still does. */
export const READS: ReadonlyArray<Read> = [
  {
    name: "taskPage",
    paged: true,
    schema: SCHEMAS.list,
    rows: "rows",
    run: (people) => Work.list(people, { orgId, open: true, acceptCompactRows: true }),
  },
  {
    name: "taskPageLegacy",
    paged: true,
    schema: SCHEMAS.list,
    rows: "records",
    run: (people) => Work.list(people, { orgId, open: true }),
  },
  {
    name: "dueToday",
    paged: true,
    schema: SCHEMAS.list,
    rows: "rows",
    run: (people, me) =>
      Work.list(people, {
        orgId,
        owner: { _tag: "person", personId: me },
        open: true,
        dueBy: endOfToday,
        limit: 20,
        acceptCompactRows: true,
      }),
  },
  {
    name: "summary",
    paged: false,
    schema: SCHEMAS.summary,
    run: (people) => Work.summary(people, { orgId }),
  },
  {
    name: "money",
    paged: false,
    schema: SCHEMAS.money,
    run: (people) => Money.money(people, { orgId, upcomingRows: false }),
  },
  {
    name: "moneyLegacy",
    paged: true,
    schema: SCHEMAS.money,
    rows: "upcoming",
    run: (people) => Money.money(people, { orgId }),
  },
  {
    name: "lists",
    paged: false,
    schema: SCHEMAS.lists,
    rows: "lists",
    run: (people) => Money.lists(people, { orgId }),
  },
  {
    name: "needsYou",
    paged: true,
    schema: SCHEMAS.pulse,
    rows: "facts",
    run: (people) => Pulse.read(people, { ...attention, limit: 8 }),
  },
  {
    name: "attentionAll",
    paged: true,
    grows: true,
    schema: SCHEMAS.pulse,
    rows: "facts",
    run: (people) => Pulse.read(people, attention),
  },
  {
    name: "attentionMoney",
    paged: true,
    grows: true,
    schema: SCHEMAS.pulse,
    rows: "facts",
    run: (people) => Pulse.read(people, { ...attention, scope: { family: "money" } }),
  },
  {
    name: "clients",
    paged: true,
    schema: SCHEMAS.parties,
    rows: "parties",
    run: (people) => Clients.parties(people, { orgId }),
  },
  {
    name: "projects",
    paged: true,
    schema: SCHEMAS.projects,
    rows: "projects",
    run: (people) => Clients.projects(people, { orgId }),
  },
];

/**
 * What a read may send at any company size. Only a list the person asked to see all of grows with
 * the company; every other read is a screen's first payload or one page, and must not.
 */
export const byteCeiling = (read: Read) =>
  read.grows === true ? undefined : read.paged ? PAGE_CEILING : UNPAGED_CEILING;

export const rowsOf = (value: object, field: string | undefined) => {
  if (field === undefined) return 1;
  const held: unknown = (value as Record<string, unknown>)[field];
  return Array.isArray(held) ? held.length : 0;
};

export const VIEWERS = [
  ["owner", ownerId],
  ["coOwner", coOwnerId],
  ["member", memberId],
] as const;

const identity = Layer.mock(AvalonIdentity)({
  owner: { _tag: "person" as const, orgId, personId: ownerId },
  isAgentThread: () => false,
  isLeadThread: () => false,
});
const gate = Layer.mock(AvalonLevelGate)({
  ask: () => Effect.fail(new AvalonChatError({ reason: "unavailable", message: "No chat here." })),
});
export const layerStoredIn = (storage: "memory" | "file") =>
  AvalonImport.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(AvalonRecords.layer, identity, gate)),
    Layer.provideMerge(RefreshHub.layer),
    Layer.provideMerge(AvalonEventQueue.layer),
    Layer.provideMerge(AvalonPersistence.layer),
    Layer.provideMerge(makeMigratedSqliteLayer({ storage })),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-wire-budget-" })),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
  );
export const layer = layerStoredIn("memory");
