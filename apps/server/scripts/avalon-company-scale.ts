// oxlint-disable effecttsgo/global-console, effecttsgo/any-unknown-in-error-context -- a nightly scale report; each read fails in its own way and a failure is a refusal.
// 25-person company load and wire budget test: seeds one invented company (2 owners, 23 teammates,
// 40 chats including groups, 2,000 messages, 300 tasks, 60 clients, 12 projects, 60 invoices,
// 60 expenses, 100 docs), runs every person's app-open reads, then posts 25 messages at once. Then,
// on a database file as a server has, one long message in a room all 25 have open, with 10,000 tasks.
// Nightly in .github/workflows/avalon.yml; by hand:
//   node apps/server/scripts/avalon-company-scale.ts
import {
  AvalonAgentId,
  AvalonChatHistoryResult,
  AvalonChatListEvent,
  AvalonMessage,
  AvalonPersonId,
  ThreadId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { scopesNamed } from "../src/avalon/access/AvalonScopes.testkit.ts";
import * as ChatHub from "../src/avalon/chat/AvalonChatHub.ts";
import * as ChatRepository from "../src/avalon/chat/AvalonChatRepository.ts";
import * as ChatService from "../src/avalon/chat/AvalonChatService.ts";
import * as Groups from "../src/avalon/chat/AvalonGroups.ts";
import type { AgentIdentity, PersonIdentity } from "../src/avalon/chat/AvalonIdentity.ts";
import { environment } from "../src/avalon/chat/TaskCard.testkit.ts";
import * as AvalonOpen from "../src/avalon/open/people.ts";
import * as AvalonPulse from "../src/avalon/pulse/AvalonPulse.ts";
import * as Pulse from "../src/avalon/pulse/people.ts";
import * as Presence from "../src/avalon/reply/AvalonPresence.ts";
import {
  as,
  coOwnerId,
  created,
  layerStoredIn,
  memberId,
  NOW,
  orgId,
  ownerId,
  SCHEMAS,
  seed,
  type SeedSize,
  wireBytes,
} from "../src/avalon/wireBudget.testkit.ts";
import * as Clients from "../src/avalon/work/ownerClients.ts";
import * as Money from "../src/avalon/work/ownerMoney.ts";
import * as Work from "../src/avalon/work/ownerWork.ts";

const COMPANY_SIZE: SeedSize = {
  clients: 60,
  projects: 12,
  tasks: 300,
  invoices: 60,
  expenses: 60,
  docs: 100,
};

const EXTRA_TEAMMATES: ReadonlyArray<readonly [id: string, name: string]> = [
  ["aarav", "Aarav"],
  ["nadia", "Nadia"],
  ["tomas", "Tomas"],
  ["priya", "Priya"],
  ["kofi", "Kofi"],
  ["elena", "Elena"],
  ["haruto", "Haruto"],
  ["camila", "Camila"],
  ["soren", "Soren"],
  ["farah", "Farah"],
  ["devon", "Devon"],
  ["linnea", "Linnea"],
  ["mateo", "Mateo"],
  ["amina", "Amina"],
  ["bram", "Bram"],
  ["yuki", "Yuki"],
  ["noor", "Noor"],
  ["caleb", "Caleb"],
  ["tessa", "Tessa"],
  ["rohan", "Rohan"],
  ["maren", "Maren"],
  ["idris", "Idris"],
];

const GROUP_TITLES = [
  "Company room",
  "Product",
  "Operations",
  "Finance",
  "Design",
  "Support",
  "Delivery",
  "Sales",
  "Launch",
  "Onboarding",
  "Quality",
  "Mobile",
  "Web",
  "Clients",
  "Weekly sync",
] as const;

const MESSAGES_PER_CHAT = 50;

const CHAT_LINES = [
  "Morning all. The client wants the updated schedule by Thursday; can we confirm the dates today?",
  "Yes. The draft from Tuesday still has the old milestones. I will update it and share the link.",
  "I checked with the vendor: final counts are due Friday, and they hold the quote until then.",
  "Noted. I put Friday on the checklist task and moved the walkthrough to next week.",
  "The landing copy is ready for review. Two lines still need confirmation before we publish.",
  "Confirmed the numbers stay the same for this quarter. I added the summary to the project notes.",
] as const;

// oxlint-disable-next-line effecttsgo/global-date -- fixed invented epoch (NOW).
const END_OF_TODAY = new Date(NOW + 86_400_000).toISOString();

interface Budget {
  readonly maxMs: number;
  readonly maxBytes: number;
}

// Ceilings calibrated with ~3-4x headroom (50 ms minimum floor for fast reads) over measured
// 3-run medians across all 25 people, plus 1.5-2.5x wire-byte headroom under 64 KiB.
const READ_BUDGETS: Readonly<Record<string, Budget>> = {
  lists: { maxMs: 50, maxBytes: 16 * 1024 },
  projects: { maxMs: 50, maxBytes: 16 * 1024 },
  tasks: { maxMs: 50, maxBytes: 64 * 1024 },
  dueToday: { maxMs: 50, maxBytes: 24 * 1024 },
  summary: { maxMs: 50, maxBytes: 16 * 1024 },
  clients: { maxMs: 50, maxBytes: 32 * 1024 },
  chatSnapshot: { maxMs: 50, maxBytes: 32 * 1024 },
  chatHistory: { maxMs: 50, maxBytes: 48 * 1024 },
  needsYou: { maxMs: 75, maxBytes: 16 * 1024 },
};

const BURST_PER_PERSON_BUDGET: Budget = { maxMs: 50, maxBytes: 2 * 1024 };
const BURST_WALL_BUDGET_MS = 300;
const EXPECTED_CLIENTS_REFUSED = 11;

const BUSY_ROOM_TASKS = 10_000;
const BUSY_ROOM_BODY = 5_000;
const BUSY_ROOM_WRITE_BUDGET_MS = 250;

const scaleLayer = (storage: "memory" | "file") =>
  Layer.mergeAll(Groups.layer, ChatService.layer).pipe(
    Layer.provideMerge(Presence.layer),
    Layer.provideMerge(ChatHub.layer),
    Layer.provideMerge(ChatRepository.layer),
    Layer.provideMerge(layerStoredIn(storage)),
    Layer.provideMerge(environment),
  );

type ScaleServices = Layer.Success<ReturnType<typeof scaleLayer>>;

interface PersonEntry {
  readonly personId: AvalonPersonId;
  readonly role: "owner" | "co_owner" | "member";
  readonly identity: PersonIdentity;
  readonly people: ReadonlyArray<PersonIdentity>;
}

interface ScaleRead {
  readonly name: string;
  readonly schema: Schema.Top;
  readonly run: (person: PersonEntry) => Effect.Effect<object, unknown, ScaleServices>;
}

const RUNS_PER_PERSON = 3;

const median = (values: ReadonlyArray<number>) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
};

const percentile = (values: ReadonlyArray<number>, p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[index]!;
};

const seedCompany = Effect.fn("AvalonCompanyScale.seedCompany")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* ChatRepository.AvalonChatRepository;
  const chats = yield* ChatService.AvalonChatService;
  const groups = yield* Groups.AvalonGroups;

  yield* seed(COMPANY_SIZE);

  // Add 22 teammates beside owner, co-owner (meera) and member (zoya) -> 25 people total.
  const addedTeammates = yield* Effect.forEach(EXTRA_TEAMMATES, ([id, name], index) =>
    Effect.gen(function* () {
      const personId = AvalonPersonId.make(id);
      const seesDocs = index % 4 === 3 ? 0 : 1;
      const seesClients = index % 2 === 0 ? 1 : 0;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access,
          sees_docs, sees_clients)
        VALUES (${personId}, ${orgId}, ${id}, ${name}, ${created}, 'member', ${seesDocs}, ${seesClients})`;
      yield* sql`INSERT INTO avalon_session_bindings (session_id, org_id, person_id, bound_at)
        VALUES (${`session-${id}`}, ${orgId}, ${personId}, 0)`;
      return personId;
    }),
  );
  yield* scopesNamed(orgId);

  const ownerEntry: PersonEntry = {
    personId: ownerId,
    role: "owner",
    identity: as(ownerId)[0]!,
    people: as(ownerId),
  };
  const coOwnerEntry: PersonEntry = {
    personId: coOwnerId,
    role: "co_owner",
    identity: as(coOwnerId)[0]!,
    people: as(coOwnerId),
  };
  const teammates: ReadonlyArray<PersonEntry> = [memberId, ...addedTeammates].map((personId) => ({
    personId,
    role: "member" as const,
    identity: as(personId)[0]!,
    people: as(personId),
  }));
  const allPeople: ReadonlyArray<PersonEntry> = [ownerEntry, coOwnerEntry, ...teammates];

  // Spread open tasks across all 23 teammates so every person holds real work and projects.
  const openTasks = yield* sql<{ key: string }>`SELECT key FROM avalon_records
    WHERE org_id = ${orgId} AND register_id = 'work' AND state NOT IN ('done', 'dropped')
      AND owner_id = ${ownerId}
    ORDER BY key`;
  yield* Effect.forEach(openTasks.slice(0, 184), ({ key }, index) =>
    Work.assign(ownerEntry.people, {
      orgId,
      key,
      to: { _tag: "person", personId: teammates[index % teammates.length]!.personId },
    }),
  );

  // Register one lead agent and seed 25 direct chats + 15 group chats = 40 chats total.
  const agentId = AvalonAgentId.make("chief");
  const threadId = ThreadId.make("chief-thread");
  yield* repo.insertAgent({
    orgId,
    agentId,
    ownerPersonId: ownerId,
    displayName: "Chief of staff",
    role: "lead",
    createdAt: created,
  });
  yield* repo.registerAgentThread({
    orgId,
    agentId,
    threadId,
    startedAt: created,
    endedAt: null,
  });
  const directChats = yield* Effect.forEach(allPeople, (person) =>
    chats.createDirect(person.identity, { orgId, agentId }),
  );
  const ownerDirect = directChats[0]!;
  yield* sql`INSERT INTO avalon_leads (agent_id, org_id, name, level_since, models_json,
      worker_projects_json, owner_chat_id)
    VALUES (${agentId}, ${orgId}, 'Chief of staff', 0, '{}', '[]', ${ownerDirect.chatId})`;

  const groupChats = yield* Effect.forEach(GROUP_TITLES, (title, groupIndex) => {
    const memberIds =
      groupIndex === 0
        ? allPeople.filter((p) => p.personId !== ownerId).map((p) => p.personId)
        : Array.from({ length: 7 }, (_, offset) => {
            const pick = allPeople[1 + ((groupIndex * 3 + offset) % (allPeople.length - 1))]!;
            return pick.personId;
          });
    return groups.create(ownerEntry.people, {
      orgId,
      title,
      agentIds: [agentId],
      personIds: [...new Set(memberIds)],
    });
  });

  const lead: AgentIdentity = {
    _tag: "agent",
    orgId,
    agentId,
    ownerPersonId: ownerId,
    threadId,
    hostPosted: true,
  };

  // Seed 2,000 messages across the 40 chats (50 messages each).
  const chatSpecs: ReadonlyArray<{
    readonly chatId: typeof ownerDirect.chatId;
    readonly speakers: ReadonlyArray<PersonIdentity | AgentIdentity>;
  }> = [
    ...directChats.map((chat, index) => ({
      chatId: chat.chatId,
      speakers: [allPeople[index]!.identity, lead] as const,
    })),
    ...groupChats.map((chat, groupIndex) => {
      const groupPeople =
        groupIndex === 0
          ? allPeople.map((p) => p.identity)
          : [
              ownerEntry.identity,
              ...Array.from(
                { length: 7 },
                (_, offset) =>
                  allPeople[1 + ((groupIndex * 3 + offset) % (allPeople.length - 1))]!.identity,
              ),
            ];
      return {
        chatId: chat.chatId,
        speakers: [...groupPeople, lead],
      };
    }),
  ];

  let totalMessages = 0;
  for (let chatIndex = 0; chatIndex < chatSpecs.length; chatIndex++) {
    const spec = chatSpecs[chatIndex]!;
    for (let msgIndex = 0; msgIndex < MESSAGES_PER_CHAT; msgIndex++) {
      const speaker = spec.speakers[msgIndex % spec.speakers.length]!;
      yield* chats.send(speaker, {
        chatId: spec.chatId,
        clientMessageId: `scale-seed-${chatIndex}-${msgIndex}`,
        body: CHAT_LINES[(chatIndex + msgIndex) % CHAT_LINES.length]!,
        ...(speaker._tag === "agent" ? { intent: "answer" as const } : {}),
      });
      totalMessages += 1;
    }
  }

  yield* AvalonPulse.tick(orgId, NOW);

  return {
    allPeople,
    companyRoomId: groupChats[0]!.chatId,
    totalChats: chatSpecs.length,
    totalMessages,
  };
});

const program = Effect.gen(function* () {
  const totalStart = performance.now();
  const seedStart = performance.now();
  const { allPeople, companyRoomId, totalChats, totalMessages } = yield* seedCompany();
  const seedMs = Math.round(performance.now() - seedStart);
  const chats = yield* ChatService.AvalonChatService;

  const reads: ReadonlyArray<ScaleRead> = [
    {
      name: "lists",
      schema: SCHEMAS.lists,
      run: (person) => Money.lists(person.people, { orgId }),
    },
    {
      name: "projects",
      schema: SCHEMAS.projects,
      run: (person) => Clients.projects(person.people, { orgId }),
    },
    {
      name: "tasks",
      schema: SCHEMAS.list,
      run: (person) => Work.list(person.people, { orgId, open: true, acceptCompactRows: true }),
    },
    {
      name: "dueToday",
      schema: SCHEMAS.list,
      run: (person) =>
        Work.list(person.people, {
          orgId,
          owner: { _tag: "person", personId: person.personId },
          open: true,
          dueBy: END_OF_TODAY,
          limit: 20,
          acceptCompactRows: true,
        }),
    },
    {
      name: "summary",
      schema: SCHEMAS.summary,
      run: (person) => Work.summary(person.people, { orgId }),
    },
    {
      name: "clients",
      schema: SCHEMAS.parties,
      run: (person) => Clients.parties(person.people, { orgId }),
    },
    {
      name: "chatSnapshot",
      schema: AvalonChatListEvent,
      run: (person) =>
        Stream.runHead(
          chats.subscribeChats(
            person.people,
            { acceptPreview: true, acceptWaitsFor: true, acceptCompact: true },
            { resumeFrom: null },
          ),
        ).pipe(Effect.map(Option.getOrThrow)),
    },
    {
      name: "chatHistory",
      schema: AvalonChatHistoryResult,
      run: (person) =>
        chats.history(person.identity, {
          chatId: companyRoomId,
          beforeSeq: MESSAGES_PER_CHAT + 1,
          limit: 50,
        }),
    },
    {
      name: "needsYou",
      schema: SCHEMAS.pulse,
      run: (person) => Pulse.read(person.people, { orgId, includeHandled: true, limit: 8 }),
    },
  ];

  // Warm both owner and teammate SQL/JS paths before timing all 25 people.
  for (const read of reads) {
    yield* Effect.result(read.run(allPeople[0]!));
    yield* Effect.result(read.run(allPeople[2]!));
  }

  const report: Array<string> = [
    `seeded ${allPeople.length} people (2 owners, ${allPeople.length - 2} teammates), ${totalChats} chats, ${totalMessages} messages, ${COMPANY_SIZE.tasks} tasks, ${COMPANY_SIZE.clients} clients in ${seedMs} ms`,
  ];
  const failures: Array<string> = [];

  for (const read of reads) {
    const budget = READ_BUDGETS[read.name]!;
    const allowedTimes: Array<number> = [];
    const allTimes: Array<number> = [];
    let maxBytes = 0;
    let refused = 0;
    let slowest = { person: "", ms: -1 };
    for (const person of allPeople) {
      const samples: Array<number> = [];
      let personRefused = false;
      let personBytes = 0;
      for (let run = 0; run < RUNS_PER_PERSON; run++) {
        const start = performance.now();
        const result = yield* Effect.result(read.run(person));
        samples.push(performance.now() - start);
        if (result._tag === "Failure") {
          personRefused = true;
        } else if (run === 0) {
          personBytes = wireBytes(read.schema, result.success);
        }
      }
      const elapsed = median(samples);
      allTimes.push(elapsed);
      if (elapsed > slowest.ms)
        slowest = { person: `${person.personId}(${person.role})`, ms: elapsed };
      if (personRefused) {
        refused += 1;
      } else {
        allowedTimes.push(elapsed);
        if (personBytes > maxBytes) maxBytes = personBytes;
      }
    }
    const p50 = Math.round(percentile(allowedTimes.length > 0 ? allowedTimes : allTimes, 0.5));
    const maxMs = Math.round(Math.max(...allTimes));
    const expectedRefused =
      read.name === "clients" || read.name === "projects" ? EXPECTED_CLIENTS_REFUSED : 0;
    const problems: Array<string> = [];
    if (refused !== expectedRefused) {
      problems.push(`${refused} refused, expected ${expectedRefused}`);
    }
    if (maxBytes > budget.maxBytes) problems.push(`${maxBytes} B, over ${budget.maxBytes} B`);
    if (maxMs > budget.maxMs) problems.push(`${maxMs} ms, over ${budget.maxMs} ms`);
    const note = refused > 0 ? ` (${allPeople.length - refused} allowed, ${refused} refused)` : "";
    report.push(
      `${problems.length === 0 ? "ok  " : "FAIL"} ${read.name.padEnd(16)} p50 ${`${p50} ms`.padStart(6)}  max ${`${maxMs} ms`.padStart(6)} (<= ${budget.maxMs} ms)  max ${`${maxBytes} B`.padStart(8)} (<= ${budget.maxBytes} B)  slowest=${slowest.person}${note}${problems.length > 0 ? `  ${problems.join("; ")}` : ""}`,
    );
    if (problems.length > 0) failures.push(`${read.name}: ${problems.join("; ")}`);
  }

  // Burst: all 25 people post a message to the shared company room at once.
  const burstWallStart = performance.now();
  const burstResults = yield* Effect.forEach(
    allPeople,
    (person, index) =>
      Effect.gen(function* () {
        const start = performance.now();
        const sent = yield* chats.send(person.identity, {
          chatId: companyRoomId,
          clientMessageId: `scale-burst-${index}`,
          body: `Burst update from ${person.personId}: status confirmed for this week.`,
        });
        const elapsedMs = performance.now() - start;
        return {
          elapsedMs,
          bytes: wireBytes(AvalonMessage, sent),
          seq: sent.seq,
        };
      }),
    { concurrency: "unbounded" },
  );
  const burstWallMs = Math.round(performance.now() - burstWallStart);
  const burstSeqs = new Set(burstResults.map((r) => r.seq));
  if (burstSeqs.size !== allPeople.length) {
    failures.push(`postBurst: expected ${allPeople.length} distinct seqs, got ${burstSeqs.size}`);
  }
  const burstTimes = burstResults.map((r) => r.elapsedMs);
  const burstP50 = Math.round(percentile(burstTimes, 0.5));
  const burstMaxMs = Math.round(Math.max(...burstTimes));
  const burstMaxBytes = Math.max(...burstResults.map((r) => r.bytes));
  const burstProblems: Array<string> = [];
  if (burstMaxBytes > BURST_PER_PERSON_BUDGET.maxBytes) {
    burstProblems.push(`${burstMaxBytes} B, over ${BURST_PER_PERSON_BUDGET.maxBytes} B`);
  }
  if (burstMaxMs > BURST_PER_PERSON_BUDGET.maxMs) {
    burstProblems.push(`${burstMaxMs} ms, over ${BURST_PER_PERSON_BUDGET.maxMs} ms`);
  }
  if (burstWallMs > BURST_WALL_BUDGET_MS) {
    burstProblems.push(`wall ${burstWallMs} ms, over ${BURST_WALL_BUDGET_MS} ms`);
  }
  report.push(
    `${burstProblems.length === 0 ? "ok  " : "FAIL"} ${"postBurst(25)".padEnd(16)} p50 ${`${burstP50} ms`.padStart(6)}  max ${`${burstMaxMs} ms`.padStart(6)} (<= ${BURST_PER_PERSON_BUDGET.maxMs} ms)  max ${`${burstMaxBytes} B`.padStart(8)} (<= ${BURST_PER_PERSON_BUDGET.maxBytes} B)  wall ${burstWallMs} ms (<= ${BURST_WALL_BUDGET_MS} ms)${burstProblems.length > 0 ? `  ${burstProblems.join("; ")}` : ""}`,
  );
  if (burstProblems.length > 0) failures.push(`postBurst: ${burstProblems.join("; ")}`);

  const totalMs = Math.round(performance.now() - totalStart);
  report.push(`total run time: ${totalMs} ms`);

  return { report, failures };
});

/** What an unrelated write waits while everyone's open chat, chat list and Open list hear one message. */
const busyRoom = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const chats = yield* ChatService.AvalonChatService;
  const { allPeople, companyRoomId } = yield* seedCompany();
  yield* sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${BUSY_ROOM_TASKS}),
      people AS (SELECT person_id, row_number() OVER (ORDER BY person_id) - 1 AS at FROM avalon_people)
    INSERT INTO avalon_records (org_id, record_id, register_id, key, title, owner_kind, owner_id,
      sensitive, created_by_kind, origin_key, created_at, updated_at)
    SELECT ${orgId}, 'busy-' || i, 'work', 'W-' || (100000 + i), 'Prepare handover pack ' || i || ' for review',
      'person', (SELECT person_id FROM people WHERE at = i % ${allPeople.length}), 0, 'person',
      'busy-' || i, ${NOW}, ${NOW} FROM n`;

  const links = new Map<AvalonPersonId, number>();
  const heard = yield* Deferred.make<void>();
  yield* Effect.forEach(allPeople, (person) =>
    Effect.gen(function* () {
      const opened = yield* Effect.all([
        Deferred.make<void>(),
        Deferred.make<void>(),
        Deferred.make<void>(),
      ]);
      const chat = chats.subscribe(person.identity, { chatId: companyRoomId }).pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            if (event._tag === "message" && event.message.body.length >= BUSY_ROOM_BODY)
              links.set(person.personId, event.message.links?.length ?? 0);
            yield* Deferred.succeed(opened[0], undefined);
            if (links.size === allPeople.length) yield* Deferred.succeed(heard, undefined);
          }),
        ),
      );
      const list = chats
        .subscribeChats(
          person.people,
          { acceptPreview: true, acceptWaitsFor: true, acceptCompact: true },
          { resumeFrom: null },
        )
        .pipe(Stream.runForEach(() => Deferred.succeed(opened[1], undefined)));
      const open = AvalonOpen.subscribe(person.people, { orgId }).pipe(
        Stream.runForEach(() => Deferred.succeed(opened[2], undefined)),
      );
      yield* Effect.all([chat, list, open], { concurrency: "unbounded" }).pipe(Effect.forkScoped);
      yield* Effect.forEach(opened, Deferred.await);
    }),
  );

  const mentions = [7, 1_208, 4_419, 9_950].map((i) => `Prepare handover pack ${i} for review`);
  const body = `${mentions.join(". ")}. ${CHAT_LINES.join(" ").repeat(20)}`.slice(
    0,
    BUSY_ROOM_BODY,
  );
  const start = performance.now();
  yield* chats.send(allPeople[0]!.identity, {
    chatId: companyRoomId,
    clientMessageId: "scale-busy-room",
    body,
  });
  let waited = 0;
  while (!(yield* Deferred.isDone(heard))) {
    const asked = performance.now();
    yield* sql`UPDATE avalon_orgs SET name = name WHERE org_id = ${orgId}`;
    waited = Math.max(waited, performance.now() - asked);
  }
  const everyoneMs = Math.round(performance.now() - start);
  const waitedMs = Math.round(waited);
  const linkedTo = (role: PersonEntry["role"]) =>
    allPeople
      .filter((person) => person.role === role)
      .reduce((sum, person) => sum + (links.get(person.personId) ?? 0), 0);
  const problems: Array<string> = [];
  if (waitedMs > BUSY_ROOM_WRITE_BUDGET_MS)
    problems.push(`a write waited ${waitedMs} ms, over ${BUSY_ROOM_WRITE_BUDGET_MS} ms`);
  // Each task named is one teammate's: the owner and co-owner may open all, teammates only theirs.
  for (const role of ["owner", "co_owner", "member"] as const)
    if (linkedTo(role) !== mentions.length)
      problems.push(`${role} links ${linkedTo(role)}, expected ${mentions.length}`);
  return {
    report: `${problems.length === 0 ? "ok  " : "FAIL"} ${"busyRoom(25)".padEnd(16)} unrelated write waited ${waitedMs} ms at most (<= ${BUSY_ROOM_WRITE_BUDGET_MS} ms); all 25 had a ${body.length} B message in ${everyoneMs} ms, ${BUSY_ROOM_TASKS} tasks${problems.length > 0 ? `  ${problems.join("; ")}` : ""}`,
    failures: problems.map((problem) => `busyRoom: ${problem}`),
  };
}).pipe(Effect.scoped);

const quiet = Layer.mergeAll(TestClock.layer(), Layer.succeed(References.MinimumLogLevel, "Warn"));
const { report, failures } = await Effect.runPromise(
  program.pipe(Effect.provide(scaleLayer("memory").pipe(Layer.provideMerge(quiet)))),
);
const busy = await Effect.runPromise(
  busyRoom.pipe(Effect.provide(scaleLayer("file").pipe(Layer.provideMerge(quiet)))),
);
report.push(busy.report);
failures.push(...busy.failures);
for (const line of report) console.log(line);
if (failures.length > 0) {
  console.error(`\n${failures.length} 25-person company scale check(s) over budget:`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log("\nEvery 25-person company read and burst keeps to its ceilings.");
