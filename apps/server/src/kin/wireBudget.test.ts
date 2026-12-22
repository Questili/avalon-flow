import { expect, layer as withLayer } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  KinAccessMeResult,
  KIN_REFRESH_TOPICS,
  KinAgentId,
  KinDocsRpcs,
  KinDesktopNotice,
  KinWorkLookedInput,
  KinChatPinsResult,
  KinChatHistoryResult,
  KinChatId,
  KinMessageId,
  KinChatListEvent,
  KinChatSummary,
  KinChatStreamEvent,
  type KinMyMailbox,
  KinPersonId,
  KIN_PULSE_LATER_SENSES,
  KinPulseEvent,
  KinPulseRpcs,
  type KinPulseScreenRead,
  kinPulseApply,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { scopesNamed } from "./access/KinScopes.testkit.ts";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { SessionStore } from "../auth/SessionStore.ts";
import * as KinPeople from "./people/KinPeople.ts";
import * as KinShell from "./shell/KinShell.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { makeMigratedSqliteLayer } from "./persistence/migratedSqlite.testkit.ts";
import { previewRow } from "./chat/chatRowPreview.ts";
import { compactInboxSnapshot } from "./chat/inboxGroupRows.ts";
import * as ChatHub from "./chat/KinChatHub.ts";
import * as ChatRepository from "./chat/KinChatRepository.ts";
import * as ChatService from "./chat/KinChatService.ts";
import { KinConnections } from "./connections/ConnectionsService.ts";
import * as Groups from "./chat/KinGroups.ts";
import {
  type AgentIdentity,
  KinIdentity,
  KinIdentityConfig,
  type PersonIdentity,
} from "./chat/KinIdentity.ts";
import * as Pins from "./chat/pins.ts";
import { environment } from "./chat/TaskCard.testkit.ts";
import * as KinEventQueue from "./lead/KinEventQueue.ts";
import * as KinPersistence from "./persistence/KinPersistence.ts";
import * as Presence from "./reply/KinPresence.ts";
import * as RefreshHub from "./chat/KinRefreshHub.ts";
import { subscribeRefreshes } from "./chat/refreshes.ts";
import * as KinPulse from "./pulse/KinPulse.ts";
import * as Pulse from "./pulse/people.ts";
import { addJob, addJobs, finishJob, publishJobs } from "./spaceEngine/waits/jobs.testkit.ts";
import budget from "./kinWireBudget.json" with { type: "json" };
import * as Docs from "./docs/docs.ts";
import * as OwnerDocs from "./docs/ownerDocs.ts";
import {
  as,
  coOwnerId,
  created,
  day,
  layer,
  memberId,
  NOW,
  orgId,
  ownerId,
  ownerWriter,
  rowsOf,
  SCHEMAS,
  seed,
  successOf,
  VIEWERS,
  wireBytes,
} from "./wireBudget.testkit.ts";
import { docLook } from "./docs/looks.ts";
import { KIN_OWNER_LEVEL } from "./work/teamView.ts";

// What Kin's hot reads send each kind of person on an invented company, at or under each byte pin
// in kinWireBudget.json, so growth shows as that file's diff. At a real company's size, with a
// time ceiling per read, it runs nightly, and by hand from the repo root:
//   KIN_WIRE_ENTRIES=20000 node apps/server/scripts/kin-wire-scaled.ts

/**
 * A reconnect with nothing changed: each viewer's refresh revisions heard again. A topic that
 * reads differently is one their screens read again; the bytes are what resubscribing costs.
 */
const reconnect = Effect.fn("KinWireBudget.reconnect")(function* () {
  const measured: Record<string, number> = {};
  const heard = (personId: KinPersonId) =>
    Stream.runHead(subscribeRefreshes(as(personId), { orgId })).pipe(Effect.map(Option.getOrThrow));
  for (const [name, personId] of VIEWERS) {
    const before = yield* heard(personId);
    const again = yield* heard(personId);
    measured[`reconnect.${name}.topicsMoved`] =
      KIN_REFRESH_TOPICS.filter((topic) => before[topic] !== again[topic]).length +
      (before.boot === again.boot ? 0 : 1);
    measured[`reconnect.${name}.refreshBytes`] = wireBytes(SCHEMAS.refreshes, again);
  }
  return measured;
});

/** Needs attention as the home asks for it, and the whole of it, on a Space with work running late. */
const attentionReads = Effect.fn("KinWireBudget.attentionReads")(function* () {
  yield* publishJobs(orgId, ownerId, { [memberId]: "hand" });
  yield* addJobs(
    orgId,
    ownerId,
    Array.from({ length: 60 }, (_, i) => ({
      what: `Invented job ${i + 1}`,
      holder: [ownerId, memberId, coOwnerId][i % 3]!,
      due: day(i - 40),
    })),
  );
  const measured: Record<string, number> = {};
  const attention = { orgId, includeHandled: true, acceptSenses: KIN_PULSE_LATER_SENSES } as const;
  for (const [name, personId] of VIEWERS)
    for (const [read, input] of [
      ["needsYou", { ...attention, limit: 8 }],
      ["attentionAll", attention],
    ] as const) {
      const page = yield* Pulse.read(as(personId), input);
      measured[`${name}.${read}.bytes`] = wireBytes(
        successOf(KinPulseRpcs, "kin.pulse.read"),
        page,
      );
      measured[`${name}.${read}.rows`] = rowsOf(page, "facts");
    }
  return measured;
});

/**
 * One fact in Needs attention moves (a late job is done): what each viewer's home is sent
 * for it over `kin.pulse.subscribe`, and that the page folded from it is a fresh read's.
 */
const attentionMove = Effect.fn("KinWireBudget.attentionMove")(function* () {
  const measured: Record<string, number> = {};
  // A late job the member holds, so every viewer's page moves.
  const job = yield* addJob(orgId, ownerId, {
    what: "Invented: print the signs",
    holder: memberId,
    due: day(-3),
  });
  yield* KinPulse.tick(orgId, NOW);
  const page = {
    orgId,
    includeHandled: true,
    limit: 8,
    acceptSenses: KIN_PULSE_LATER_SENSES,
  } as const;
  const about = (people: ReadonlyArray<PersonIdentity>) =>
    Pulse.read(people, page).pipe(
      Effect.map((read) => ("outline" in read ? (read.outline?.records ?? []) : [])),
    );
  for (const [name, personId] of VIEWERS) expect(yield* about(as(personId)), name).toContain(job);
  const watching = yield* Effect.forEach(VIEWERS, ([name, personId]) =>
    Effect.gen(function* () {
      const events = yield* Queue.unbounded<KinPulseEvent>();
      yield* Pulse.subscribe(as(personId), page).pipe(
        Stream.runForEach((event) => Queue.offer(events, event)),
        Effect.forkScoped,
      );
      const first = yield* Queue.take(events);
      if (first._tag !== "snapshot") return yield* Effect.die(new Error("No first page."));
      return { name, personId, events, held: first.read };
    }),
  );
  yield* finishJob(orgId, ownerId, job);
  yield* KinPulse.tick(orgId, NOW + 60_000);
  yield* TestClock.adjust(RefreshHub.KIN_REFRESH_SETTLE);
  expect(yield* about(as(ownerId))).not.toContain(job);
  for (const { name, personId, events, held } of watching) {
    const change = yield* Queue.take(events);
    if (change._tag !== "changed") return yield* Effect.die(new Error(`${name}: no change`));
    const folded: KinPulseScreenRead = kinPulseApply(held, change);
    const fresh = yield* Pulse.read(as(personId), page);
    expect({ ...folded, asOf: fresh.asOf }, `${name} folds to a fresh read`).toEqual(fresh);
    measured[`attention.${name}.reads`] = 0;
    measured[`attention.${name}.bytes`] = wireBytes(KinPulseEvent, change);
    // A new session that names the page held, nothing having moved since.
    const resumed = yield* Stream.runHead(
      Pulse.subscribe(as(personId), { ...page, held: change.hash }),
    ).pipe(Effect.map(Option.getOrThrow));
    expect(resumed._tag, `${name} resumes`).toBe("current");
    measured[`reconnect.${name}.pulseBytes`] = wireBytes(KinPulseEvent, resumed);
  }
  return measured;
});

/**
 * The chat list at 300 chats whose last message is an agent's 1,500-character page: the
 * snapshot every app open and reconnect sends, and one chat's row after a message. Then the same
 * with a 200,000-character message that is no page, as a list that reads previews gets it.
 */
const chatList = () => {
  const section = "- An invented invoice for the venue was paid in full today.\n".repeat(25);
  const page = `## Needs you\n- Approve the venue deposit\n\n## Money\n${section}`.slice(0, 1_500);
  const decode = Schema.decodeUnknownSync(KinChatSummary);
  const chat = (i: number, body = page) =>
    decode({
      orgId,
      chatId: `chat-${i}`,
      kind: "direct",
      title: null,
      teamId: null,
      lastSeq: 400,
      lastMessageAt: created,
      createdAt: created,
      archivedAt: null,
      members: [
        { principal: { _tag: "person", personId: ownerId }, role: "owner" },
        { principal: { _tag: "agent", agentId: `agent-${i % 8}` }, role: "member" },
      ].map((member, m) => ({
        ...member,
        orgId,
        chatId: `chat-${i}`,
        memberId: `member-${i}-${m}`,
        joinedAt: created,
        leftAt: null,
        mutedUntil: null,
      })),
      lastMessage: {
        orgId,
        chatId: `chat-${i}`,
        messageId: `message-${i}`,
        seq: 400,
        author: {
          _tag: "agent",
          agentId: `agent-${i % 8}`,
          memberId: `member-${i}-1`,
          ownerPersonId: ownerId,
          threadId: `thread-${i % 8}`,
        },
        authorRole: "member",
        kind: "text",
        body,
        intent: "answer",
        mentions: [],
        replyTo: null,
        widgetId: null,
        floorRunId: null,
        status: "posted",
        sentBy: null,
        createdAt: created,
        editedAt: null,
      },
      unread: i % 4,
    });
  const chats = Array.from({ length: 300 }, (_, i) => chat(i));
  const measured: Record<string, number> = {};
  for (const [name, row, compact] of [
    ["whole", (summary: KinChatSummary) => summary, false],
    ["preview", (summary: KinChatSummary) => previewRow(summary, () => false), true],
  ] as const) {
    const snapshot = {
      _tag: "snapshot" as const,
      cursor: null,
      chats: chats.map(row),
      waiting: [],
    };
    measured[`chatList.${name}.snapshotBytes`] = wireBytes(
      KinChatListEvent,
      compact ? compactInboxSnapshot(snapshot, () => {}, { extended: true }) : snapshot,
    );
    measured[`chatList.${name}.chatBytes`] = wireBytes(KinChatListEvent, {
      _tag: "chat",
      cursor: null,
      chat: row(chats[0]!),
    });
  }
  const long = `${"An invented note about the venue booking. ".repeat(2_400)}\n\n`.padEnd(
    200_000,
    "x",
  );
  const longChats = Array.from({ length: 300 }, (_, i) => chat(i, long));
  const short = (summary: KinChatSummary) => previewRow(summary, () => false);
  measured["chatList.longBubble.preview.snapshotBytes"] = wireBytes(KinChatListEvent, {
    _tag: "snapshot",
    cursor: null,
    chats: longChats.map(short),
    waiting: [],
  });
  measured["chatList.longBubble.preview.chatBytes"] = wireBytes(KinChatListEvent, {
    _tag: "chat",
    cursor: null,
    chat: short(longChats[0]!),
  });
  return measured;
};

const accessBytes = Effect.fn("KinWireBudget.accessBytes")(function* () {
  const identity = yield* KinIdentity;
  const people = yield* KinPeople.make.pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(SessionStore)({ cookieName: "test", legacyCookieName: undefined }),
        Layer.mock(ChatRepository.KinChatRepository)({}),
        Layer.mock(ChatHub.KinChatHub)({}),
        Layer.succeed(KinIdentity, {
          ...identity,
          resolve: (session) => Effect.succeed(as(KinPersonId.make(session.subject))),
        }),
      ),
    ),
  );
  const shell = yield* KinShell.KinShell;
  const measured: Record<string, number> = {};
  for (const [label, on] of [
    ["accessMe", true],
    ["accessMeDealsOff", false],
    ["accessMeClientsRenamed", true],
  ] as const) {
    if (!on) yield* shell.set(orgId, ownerId, 0, [{ id: "deals", on }]);
    if (label === "accessMeClientsRenamed")
      yield* shell.set(orgId, ownerId, 1, [
        { id: "clients", on: true, name: "Donors", noun: "donor" },
      ]);
    for (const [name, personId] of VIEWERS) {
      const result = yield* people.accessMe(
        {
          sessionId: AuthSessionId.make(personId),
          subject: personId,
          method: "browser-session-cookie",
          scopes: AuthStandardClientScopes,
        },
        { orgId },
      );
      expect(result.shell?.sections.find((section) => section.id === "deals")?.on).toBe(on);
      measured[`${name}.${label}.bytes`] = wireBytes(KinAccessMeResult, result);
      measured[`${name}.${label}.rows`] = rowsOf(result, undefined);
    }
  }
  return measured;
});

const looksBytes = Effect.fn("KinWireBudget.looks")(function* () {
  const people = as(ownerId);
  const doc = yield* Docs.create(
    orgId,
    ownerWriter,
    {},
    {
      title: "Juniper Cold Chain packing list",
      body: "Confirm the packing list.",
      owner: ownerWriter.actor,
      summary: "Created the packing list",
      originKey: "wire-budget:looks",
    },
  );
  const read = OwnerDocs.get(people, { orgId, key: doc.row.key });
  const first = yield* read;
  const payload = { orgId, recordId: first.recordId, upTo: first.updatedAt };
  yield* docLook(orgId, ownerId, first.recordId, NOW, KIN_OWNER_LEVEL);
  for (const notes of ["Check loading", "Update the label", "Verify the route", "Call the depot"]) {
    yield* TestClock.adjust(1);
    yield* Docs.edit(
      orgId,
      { ...ownerWriter, actor: { _tag: "person", personId: coOwnerId } },
      {},
      { key: doc.row.key },
      { operations: [{ op: "append", text: notes }], summary: notes, originKey: `looks:${notes}` },
    );
  }
  const current = yield* read;
  const schema = successOf(KinDocsRpcs, "kin.docs.get");
  expect(current.sinceLooked?.total).toBe(4);
  expect(current.sinceLooked?.versions).toHaveLength(3);
  return {
    "looks.doc.first.bytes": wireBytes(schema, first),
    "looks.doc.return.bytes": wireBytes(schema, current),
    "looks.write.bytes": wireBytes(KinWorkLookedInput, payload),
  };
});

/**
 * Where a measurement leaves its pins: a byte figure over its pin, a count that differs, or a key
 * on one side only. A byte pin is a ceiling; rows, items, reads and topics are exact.
 */
const offPin = (
  measured: Readonly<Record<string, number>>,
  pins: Readonly<Record<string, number>>,
) =>
  [...new Set([...Object.keys(measured), ...Object.keys(pins)])].toSorted().flatMap((key) => {
    const value = measured[key];
    const pin = pins[key];
    const fits =
      value !== undefined &&
      pin !== undefined &&
      (/bytes$/i.test(key) ? value <= pin : value === pin);
    return fits ? [] : [`${key}: measured ${value ?? "none"}, pinned ${pin ?? "none"}`];
  });

/** The pinned keys of one test: chat's are `chat.`, Spaces' are `spaces.` and `engine.`, every other key is the hot reads'. */
const pinned = (chat: boolean) =>
  Object.fromEntries(
    Object.entries(budget).filter(
      ([key]) =>
        !key.startsWith("spaces.") &&
        !key.startsWith("engine.") &&
        (key.startsWith("chat.") || key.startsWith("pins.")) === chat,
    ),
  );

const connections = Layer.mock(KinConnections)({
  mine: (_people, { orgId }) =>
    Effect.succeed({
      orgId,
      mailbox: null,
      mailboxes: [],
      services: [
        { service: "google", label: "Google", ready: false },
        { service: "microsoft", label: "Microsoft", ready: false },
      ],
      signInAddress: "https://ambermill.example/sign-in",
    } satisfies KinMyMailbox),
});

withLayer(Layer.merge(layer, connections))("Kin wire budget", (it) => {
  it.effect("what a reconnect, a chat list, a doc and a notice send fits kinWireBudget.json", () =>
    Effect.gen(function* () {
      yield* seed();
      const measured: Record<string, number> = {};
      Object.assign(measured, yield* attentionReads());
      Object.assign(measured, yield* attentionMove());
      Object.assign(measured, yield* reconnect());
      Object.assign(measured, chatList());
      Object.assign(measured, yield* accessBytes().pipe(Effect.provide(KinShell.layer)));
      Object.assign(measured, yield* looksBytes());
      measured["notification.sixComments.bytes"] = wireBytes(
        KinDesktopNotice,
        KinDesktopNotice.make({
          title: "Tasks",
          body: "A teammate commented on 6 tasks",
          ring: true,
          data: {
            kin: 1,
            orgId,
            subject: { _tag: "tasks" },
            deepLink: `/kin/env_example/${orgId}/work`,
            landing: {
              _tag: "set",
              title: "A teammate commented on 6 tasks",
              records: Array.from({ length: 6 }, (_, index) => ({
                recordKind: "task",
                key: `W-${index + 1}`,
                commentIds: [`comment-${String(index).padStart(36, "0")}`],
              })),
            },
          },
        }),
      );

      measured["notification.takeover.bytes"] = wireBytes(
        KinDesktopNotice,
        KinDesktopNotice.make({
          title: "Tasks",
          body: "A teammate took over W-9 Notes",
          ring: true,
          data: {
            kin: 1,
            orgId,
            subject: { _tag: "tasks" },
            deepLink: `/kin/env_example/${orgId}/work`,
            landing: {
              _tag: "notice",
              chatId: KinChatId.make("chat_example"),
              messageId: KinMessageId.make(`kin-task-move-${"0".repeat(32)}`),
            },
          },
        }),
      );

      const chatId = KinChatId.make("chat_example");
      measured["notification.chatAnchor.bytes"] = wireBytes(
        KinDesktopNotice,
        KinDesktopNotice.make({
          title: "A teammate",
          body: "The sample is ready",
          ring: true,
          data: {
            kin: 1,
            orgId,
            chatId,
            deepLink: `/kin/env_example/${orgId}/chats/${chatId}`,
            landing: { _tag: "chat", chatId, messageId: KinMessageId.make("message_example") },
          },
        }),
      );
      measured["notification.comment.bytes"] = wireBytes(
        KinDesktopNotice,
        KinDesktopNotice.make({
          title: "Tasks",
          body: "A teammate updated W-1 Sample task",
          ring: true,
          data: {
            kin: 1,
            orgId,
            subject: { _tag: "record", kind: "task", key: "W-1" },
            deepLink: `/kin/env_example/${orgId}/work/W-1`,
            landing: {
              _tag: "record",
              recordKind: "task",
              key: "W-1",
              fallback: {
                chatId,
                messageId: KinMessageId.make(`kin-task-move-${"0".repeat(32)}`),
              },
            },
          },
        }),
      );

      measured["notification.device.bytes"] = wireBytes(
        KinDesktopNotice,
        KinDesktopNotice.make({
          title: "New device linked",
          body: "A device was linked to your account.",
          ring: true,
          data: {
            kin: 1,
            orgId,
            deepLink: `/kin/env_example/${orgId}/people/${memberId}/devices`,
            landing: {
              _tag: "device",
              personId: memberId,
              deviceId: AuthSessionId.make("session_example"),
            },
          },
        }),
      );

      expect(
        offPin(measured, pinned(false)),
        "A byte figure over its pin in kinWireBudget.json: raise the pin to the measured value and say why in the PR. A count or key that differs: set it to the measured value.",
      ).toEqual([]);
    }),
  );
});

// Chat on its own layer, without the records and pulse the reads above need.
const chatLayer = Layer.mergeAll(
  Groups.layer,
  ChatService.layer,
  KinEventQueue.layer,
  Pins.layer,
).pipe(
  Layer.provideMerge(
    KinIdentity.layer.pipe(
      Layer.provide(
        Layer.succeed(KinIdentityConfig, {
          orgName: "Ambermill",
          ownerHandle: "rhea",
          ownerDisplayName: "Rhea",
        }),
      ),
    ),
  ),
  Layer.provideMerge(Presence.layer),
  Layer.provideMerge(ChatHub.layer),
  Layer.provideMerge(ChatRepository.layer),
  Layer.provideMerge(Layer.provideMerge(KinPersistence.layer, makeMigratedSqliteLayer())),
  Layer.provideMerge(environment),
);

const LINES = [
  "Morning all. The venue wants the final floor plan by Thursday; can we close it today?",
  "Yes. The plan from Tuesday still has the old stage. I'll draft the change and send it over.",
  "I spoke to the caterer: numbers are due Friday, and they hold the menu until then.",
  "Noted. I've put Friday on the guest list task and moved the menu tasting to next week.",
  "The pricing page copy is ready for a look. Two lines still need a number from Finance.",
  "Finance says the early bird price stays at the same amount. I've added it to the draft.",
];

/**
 * The team room as each kind of person reads it: the chat list's first item, one page of
 * history, and what their open chat is sent for a task card and for one reaction.
 */
const chatBudget = Effect.fn("KinWireBudget.chat")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* ChatRepository.KinChatRepository;
  const chats = yield* ChatService.KinChatService;
  const groups = yield* Groups.KinGroups;
  const identity = yield* KinIdentity;
  const { owner } = identity;
  const { orgId: chatOrg } = owner;
  yield* TestClock.setTime(NOW);
  const at = "2026-11-01T00:00:00.000Z";
  const agentId = KinAgentId.make("chief");
  const threadId = ThreadId.make("chief-thread");
  yield* repo.insertAgent({
    orgId: chatOrg,
    agentId,
    ownerPersonId: owner.personId,
    displayName: "Chief of staff",
    role: "lead",
    createdAt: at,
  });
  yield* identity.registerAgentThread({ orgId: chatOrg, agentId, threadId });
  const direct = yield* chats.createDirect(owner, { orgId: chatOrg, agentId });
  yield* sql`INSERT INTO kin_leads (agent_id, org_id, name, level_since, models_json,
      worker_projects_json, owner_chat_id)
    VALUES (${agentId}, ${chatOrg}, 'Chief of staff', 0, '{}', '[]', ${direct.chatId})`;
  const teammate = Effect.fn("KinWireBudget.teammate")(function* (
    id: string,
    name: string,
    access: "co_owner" | "member",
  ) {
    const personId = KinPersonId.make(id);
    yield* repo.insertPerson({
      orgId: chatOrg,
      personId,
      handle: id,
      displayName: name,
      githubLogin: null,
      access,
      createdAt: at,
    });
    yield* sql`UPDATE kin_people SET access = ${access} WHERE person_id = ${personId}`;
    return { _tag: "person" as const, orgId: chatOrg, personId };
  });
  const meera = yield* teammate("meera", "Meera", "co_owner");
  const zoya = yield* teammate("zoya", "Zoya", "member");
  const room = yield* groups.create([owner], {
    orgId: chatOrg,
    title: "Ambermill launch",
    agentIds: [agentId],
    personIds: [meera.personId, zoya.personId],
  });
  const lead: AgentIdentity = {
    _tag: "agent",
    orgId: chatOrg,
    agentId,
    ownerPersonId: owner.personId,
    threadId,
    hostPosted: true,
  };
  const speakers = [owner, lead, meera, lead, zoya, lead] as const;
  let last = 0;
  for (let i = 0; i < 30; i++) {
    const who = speakers[i % speakers.length]!;
    const sent = yield* chats.send(who, {
      chatId: room.chatId,
      clientMessageId: `wire-budget-chat-${i}`,
      body: LINES[i % LINES.length]!,
      ...(who._tag === "agent" ? { intent: "answer" as const } : {}),
    });
    last = sent.seq;
  }
  const viewers = [
    ["owner", owner],
    ["coOwner", meera],
    ["member", zoya],
  ] as const;
  const pins = yield* Pins.KinChatPins;
  yield* sql`INSERT INTO kin_registers (org_id, register_id, name, key_prefix, built_in, created_at)
    VALUES (${chatOrg}, 'work', 'Work', 'W', 1, 0),
           (${chatOrg}, 'projects', 'Projects', 'P', 1, 0),
           (${chatOrg}, 'goals', 'Goals', 'G', 1, 0)`;
  yield* sql`INSERT INTO kin_records (org_id, record_id, register_id, key, title, owner_kind,
      owner_id, origin_key, created_by_kind, created_at, updated_at, fields_json, due_at, due_all_day,
      team_shared, steps_json)
    VALUES (${chatOrg}, 'kin-record-cold-room', 'work', 'W-142', 'Check the cold room',
      'person', ${owner.personId}, 'pin-cold-room', 'person', ${NOW}, ${NOW}, '{}', ${NOW}, 1, 1,
      '[{"title":"Review the floor plan","done":true},{"title":"Book the cold room","done":false}]'),
    (${chatOrg}, 'kin-record-freight', 'projects', 'P-3', 'Tidewater Freight',
      'person', ${owner.personId}, 'pin-freight', 'person', ${NOW}, ${NOW},
      ${JSON.stringify({ members: [`person:${zoya.personId}`] })}, ${NOW}, 0, 0, NULL),
    (${chatOrg}, 'kin-record-hiring', 'goals', 'G-1', 'Juniper Cold Chain hires',
      'person', ${owner.personId}, 'pin-hiring', 'person', ${NOW}, ${NOW},
      '{"measure":"manual","target":"100","current":"62","unit":"hires"}', NULL, 0, 0, NULL)`;
  yield* scopesNamed(chatOrg);
  const pinInput = { orgId: chatOrg, chatId: room.chatId };
  for (const key of ["W-142", "P-3", "G-1"]) yield* pins.pin([owner], { ...pinInput, key });
  const measured: Record<string, number> = {};
  const watching = yield* Effect.forEach(viewers, ([name, viewer]) =>
    Effect.gen(function* () {
      const pinRead = yield* pins.list([viewer], pinInput);
      measured[`pins.${name}.read.bytes`] = wireBytes(KinChatPinsResult, pinRead);
      const inbox = yield* Stream.runHead(chats.subscribeChats([viewer], {})).pipe(
        Effect.map(Option.getOrThrow),
      );
      measured[`chat.${name}.inbox.bytes`] = wireBytes(KinChatListEvent, inbox);
      const page = yield* chats.history(viewer, {
        chatId: room.chatId,
        beforeSeq: last + 1,
        limit: 50,
      });
      measured[`chat.${name}.history.bytes`] = wireBytes(KinChatHistoryResult, page);
      measured[`chat.${name}.history.rows`] = page.messages.length;
      const events = yield* Queue.unbounded<KinChatStreamEvent>();
      yield* chats.subscribe(viewer, { chatId: room.chatId }).pipe(
        Stream.runForEach((event) => Queue.offer(events, event)),
        Effect.forkScoped,
      );
      const first = yield* Queue.take(events);
      if (first._tag !== "backlog") return yield* Effect.die(new Error(`${name}: no backlog`));
      measured[`chat.${name}.backlog.bytes`] = wireBytes(KinChatStreamEvent, first);
      return { name, events };
    }),
  );
  /** Each viewer's stream up to and including the event `done` names. */
  const heard = Effect.fn("KinWireBudget.heard")(function* (
    change: string,
    done: (event: KinChatStreamEvent) => boolean,
  ) {
    for (const { name, events } of watching) {
      const items: Array<KinChatStreamEvent> = [];
      while (items.length === 0 || !done(items.at(-1)!)) items.push(yield* Queue.take(events));
      measured[`chat.${name}.${change}.items`] = items.length;
      measured[`chat.${name}.${change}.bytes`] = items.reduce(
        (sum, item) => sum + wireBytes(KinChatStreamEvent, item),
        0,
      );
    }
  });
  const card = yield* chats
    .createTaskCard({
      audience: "chat",
      orgId: chatOrg,
      chatId: room.chatId,
      authorAgentId: agentId,
      threadId: ThreadId.make("chief-task"),
      title: "Invented: redraw the floor plan with the new stage",
      model: "invented-model",
    })
    .pipe(
      Effect.provide(
        Layer.mock(OrchestratorV2)({ getThreadShell: (id) => Effect.succeed(liveThreadShell(id)) }),
      ),
    );
  yield* heard("messageWithCard", (event) =>
    event._tag === "widget" ? event.widget.widgetId === card.widgetId : false,
  );
  yield* chats.react(owner, { messageId: card.messageId, emoji: "👍", on: true });
  yield* heard("reaction", (event) => event._tag === "reaction");
  return measured;
});

withLayer(chatLayer)("Kin chat wire budget", (it) => {
  it.effect(
    "the team room's list, history, pins, backlog, card and reaction fit kinWireBudget.json",
    () =>
      Effect.gen(function* () {
        const measured = yield* Effect.scoped(chatBudget());
        expect(
          offPin(measured, pinned(true)),
          "A chat byte figure over its pin in kinWireBudget.json: raise the pin to the measured value and say why in the PR. A count or key that differs: set it to the measured value.",
        ).toEqual([]);
      }),
  );
});
