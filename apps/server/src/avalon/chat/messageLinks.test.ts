import { assert, describe, it } from "@effect/vitest";
import {
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonMessage,
} from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { makeMigratedSqliteLayer } from "../persistence/migratedSqlite.testkit.ts";
import * as AvalonPersistence from "../persistence/AvalonPersistence.ts";
import { registerRecordKey } from "../spaceEngine/search/keys.ts";
import { systemWho } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { addClients, addTask, writeAs } from "../spaceEngine/tasks.testkit.ts";
import { asWritten, carryNames, encodeNames, plainRefs, writeRefs } from "./refNames.ts";
import { htmlRefs } from "./htmlRefs.ts";
import {
  avalonFileLinks,
  keysIn,
  linkMatcher,
  nameKeys,
  nameThreads,
  withLinks,
  type LinkName,
} from "./messageLinks.ts";

// Invented company, people and records only.
const orgId = AvalonOrgId.make("org");
const ownerId = AvalonPersonId.make("rhea");
const mateId = AvalonPersonId.make("zoya");
const at = "2026-11-12T00:00:00.000Z";
const layer = AvalonPersistence.layer.pipe(
  Layer.provideMerge(makeMigratedSqliteLayer()),
  Layer.provideMerge(ConfigProvider.layer(ConfigProvider.fromUnknown({ AVALON_ENABLED: true }))),
);

const finance: LinkName = {
  name: "Finance",
  to: { _tag: "chat", chatId: "finance-chat" },
  note: null,
  chat: true,
};
const orbit: LinkName = {
  name: "Orbit Dental",
  to: { _tag: "record", key: "C-1", kind: "client" },
  note: "Orbit Dental",
};
const orbitRetainer: LinkName = {
  name: "Orbit Dental retainer",
  to: { _tag: "record", key: "P-2", kind: "project" },
  note: "Orbit Dental retainer",
};
const invoice = {
  to: { _tag: "record" as const, key: "INV-1", kind: "entry" as const },
  note: "INV-1",
};

const matchLinks = (body: string, ...matcher: Parameters<typeof linkMatcher>) =>
  linkMatcher(...matcher)(body);

describe("linkMatcher", () => {
  it("links exact names and document numbers once each, and nothing in code or links", () => {
    const body = [
      "Talk to Finance about INV-1 and the Orbit Dental retainer.",
      "Orbit Dental paid. finance was slow, INV-1 again, and `INV-1` in code.",
      "[INV-1](https://x.example) and https://x.example/INV-1 stay as written. FINANCE too.",
    ].join("\n");
    const links = matchLinks(
      body,
      [finance, orbit, orbitRetainer],
      new Map([["INV-1", invoice]]),
      false,
    );
    assert.deepStrictEqual(
      links.map((link) => [link.text, link.to]),
      [
        ["Finance", finance.to],
        ["INV-1", invoice.to],
        // The longer name wins where they overlap; the client alone then links later.
        ["Orbit Dental retainer", orbitRetainer.to],
        ["Orbit Dental", orbit.to],
      ],
    );
  });

  it("links an agent named as a chat in any case, and Settings only when asked", () => {
    const body = "Ask the finance chat, then open Settings.";
    assert.deepStrictEqual(
      matchLinks(body, [finance], new Map(), true).map((link) => link.text),
      ["finance chat", "Settings"],
    );
    assert.deepStrictEqual(
      matchLinks(body, [finance], new Map(), false).map((link) => link.text),
      ["finance chat"],
    );
  });

  it("leaves words inside other words and keys it doesn't know alone", () => {
    const body = "Refinanced. COVID-19 and W-12x and XW-1 are not ours.";
    assert.deepStrictEqual(matchLinks(body, [finance], new Map([["W-1", invoice]]), false), []);
    assert.deepStrictEqual(keysIn("W-3, INV-12 and `D-7`"), ["W-3", "INV-12"]);
  });
});

const message = (body: string): AvalonMessage => ({
  orgId,
  chatId: AvalonChatId.make("room"),
  messageId: AvalonMessageId.make(`m-${body.length}`),
  seq: 1,
  author: {
    _tag: "agent",
    agentId: "chief" as never,
    memberId: AvalonMemberId.make("chief-member"),
    ownerPersonId: ownerId,
    threadId: "thread" as never,
  },
  authorRole: "member",
  kind: "text",
  body,
  intent: null,
  mentions: [],
  replyTo: null,
  widgetId: null,
  floorRunId: null,
  status: "posted",
  sentBy: null,
  createdAt: at,
  editedAt: null,
});

it.effect("links for each reader only what they may open; a hidden client leaves no trace", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Co', ${at})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${ownerId}, ${orgId}, 'rhea', 'Rhea Kapoor', ${at}, 'owner'),
        (${mateId}, ${orgId}, 'zoya', 'Zoya Sheikh', ${at}, 'member')`;
    yield* sql`INSERT INTO avalon_agents (agent_id, org_id, display_name, role, owner_person_id, created_at)
      VALUES ('finance', ${orgId}, 'Finance', 'lead', ${ownerId}, ${at})`;
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES ('finance-chat', ${orgId}, 'direct', 'rhea:finance', 0, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        agent_id, role, joined_at)
      VALUES ('rhea-in-finance', ${orgId}, 'finance-chat', 'person', ${ownerId}, NULL, 'owner', ${at}),
        ('finance-in-finance', ${orgId}, 'finance-chat', 'agent', NULL, 'finance', 'member', ${at})`;
    yield* addClients(orgId, ownerId, ["Orbit Dental", "Lumen Grove"]);
    yield* writeAs(orgId, ownerId, [
      { do: "edit", id: "clients:2", with: { private: "yes" } },
      {
        do: "add",
        kind: "invoices",
        as: "bill",
        with: {
          what: "Window graphics",
          client: "clients:1",
          typed_total: { minor: 50_000, currency: "INR" },
        },
      },
      { do: "move", id: "$bill", by: "issue", with: { issued: "2026-11-12" } },
      { do: "add", kind: "deals", with: { name: "Pineglass graphics", client: "clients:1" } },
      { do: "add", kind: "deals", with: { name: "Orbit Dental", client: "clients:1" } },
    ]);
    for (const title of ["Logo files", "Set up the booking API", "Logo"])
      yield* addTask(orgId, ownerId, { title, ownerId: mateId });
    // What the first task was called before the company moved to Spaces.
    yield* registerRecordKey(orgId, "tasks:1", "W-1");
    const bill = yield* (yield* spaceStore()).record(orgId, systemWho(), "invoices:1");
    const number = String(bill!.cells.number);
    assert.match(number, /^INV\/.*001$/);
    const said = message(
      `Talk to Finance about ${number} for Orbit Dental. W-1 is with Zoya Sheikh, so is tasks:2. Lumen Grove and clients:2 can wait. See Settings. The Logo is on Pineglass graphics. Next is logo files.`,
    );
    const linksOf = (personId: AvalonPersonId) =>
      withLinks(orgId, { _tag: "person", personId }, [said]).pipe(
        Effect.map(([one]) => ({ body: one!.body, links: one!.links ?? [] })),
      );

    const inFinanceChat = yield* withLinks(orgId, { _tag: "person", personId: ownerId }, [
      { ...said, chatId: AvalonChatId.make("finance-chat"), body: "Finance will look at W-1." },
      { ...said, body: "Open the Finance chat." },
    ]);
    assert.deepStrictEqual(
      inFinanceChat.map((one) => one.links?.map((link) => link.text)),
      [["Logo files"], ["Finance chat"]],
    );

    const record = (key: string) => ({
      _tag: "record" as const,
      key,
      kind: "record" as const,
      space: key.split(":")[0]!,
    });
    const owner = yield* linksOf(ownerId);
    assert.deepStrictEqual(
      owner.links.map((link) => [link.text, link.to]),
      [
        ["Finance", { _tag: "chat", chatId: "finance-chat" }],
        [number, record("invoices:1")],
        // The deal named like its client leaves that name to the client.
        ["Orbit Dental", record("clients:1")],
        // An id or key reads as the record's name to whoever may open it.
        ["Logo files", record("tasks:1")],
        ["Zoya Sheikh", { _tag: "person", personId: mateId }],
        ["Set up the booking API", record("tasks:2")],
        ["Lumen Grove", record("clients:2")],
        ["Settings", { _tag: "settings" }],
        ["Pineglass graphics", record("deals:1")],
      ],
    );
    assert.strictEqual(
      owner.body,
      `Talk to Finance about ${number} for Orbit Dental. Logo files is with Zoya Sheikh, so is Set up the booking API. Lumen Grove and Lumen Grove can wait. See Settings. The Logo is on Pineglass graphics. Next is logo files.`,
    );
    assert.strictEqual(
      owner.links.find((link) => link.text === "Logo files")?.note,
      "Logo files · Task",
    );
    // A person's own message keeps the key they typed.
    const [typed] = yield* withLinks(orgId, { _tag: "person", personId: ownerId }, [
      {
        ...message("Check W-1 today."),
        author: { _tag: "human", personId: ownerId, memberId: AvalonMemberId.make("rhea-member") },
      },
    ]);
    assert.deepStrictEqual(
      typed!.links?.map((link) => [link.text, link.name]),
      [["W-1", undefined]],
    );

    // Zoya works in Tasks alone and has no chat with Finance: only tasks link.
    const mate = yield* linksOf(mateId);
    assert.deepStrictEqual(
      mate.links.map((link) => [link.text, link.to]),
      [
        ["Logo files", record("tasks:1")],
        ["Set up the booking API", record("tasks:2")],
      ],
    );
    assert.include(mate.body, "Lumen Grove and a record can wait.");
    // The private client is not named, numbered or hinted at anywhere in what she is sent.
    const sent = JSON.stringify(mate.links);
    for (const hidden of [
      "Lumen Grove",
      "clients:",
      "Orbit Dental",
      "INV",
      "finance-chat",
      "Pineglass",
    ])
      assert.notInclude(sent, hidden);

    // Agents read the words as written.
    const agent = yield* withLinks(orgId, { _tag: "agent", agentId: "finance" as never }, [said]);
    assert.isUndefined(agent[0]!.links);

    // An agent's keys reach people as names: the printed number, else the title, linked still.
    const named = yield* nameKeys(
      orgId,
      "finance-chat",
      `Moved W-1 to Arjun; invoices:1 goes out today. \`W-1\` in code, ${number} as printed.`,
    );
    assert.strictEqual(
      named.body,
      `Moved Logo files to Arjun; ${number} goes out today. \`W-1\` in code, ${number} as printed.`,
    );
    const logo = { text: "Logo files", key: "tasks:1" };
    const kept = (names: typeof named.names) => names.map(({ text, key }) => ({ text, key }));
    assert.deepStrictEqual(kept(named.names), [logo, { text: number, key: "invoices:1" }]);
    assert.strictEqual(
      (yield* nameKeys(orgId, "finance-chat", "Logo files (W-1) moved.")).body,
      "Logo files moved.",
    );
    for (const [input, expected] of [
      ['W-1, "Logo files"', '"Logo files"'],
      ["W-1, “Logo files”", "“Logo files”"],
      ["W-1, Logo files", "Logo files"],
      ["**Logo files** (W-1)", "**Logo files**"],
      ['"Logo files" (W-1)', '"Logo files"'],
      ["“Logo files” (W-1)", "“Logo files”"],
      ["W-1", "Logo files"],
    ] as const) {
      const result = yield* nameKeys(orgId, "finance-chat", `Moved ${input}.`);
      assert.strictEqual(result.body, `Moved ${expected}.`);
      assert.deepStrictEqual(kept(result.names), [logo]);
    }
    const appositive = yield* nameKeys(orgId, "finance-chat", "Moved W-1, Logo files, to Arjun.");
    assert.strictEqual(appositive.body, "Moved Logo files, to Arjun.");
    assert.deepStrictEqual(kept(appositive.names), [logo]);
    const different = 'W-1, "Logo files approved"';
    assert.strictEqual(
      (yield* nameKeys(orgId, "finance-chat", different)).body,
      'Logo files, "Logo files approved"',
    );
    const longerUnquoted = yield* nameKeys(
      orgId,
      "finance-chat",
      "Moved W-1, Logo files approved.",
    );
    assert.strictEqual(longerUnquoted.body, "Moved Logo files, Logo files approved.");
    assert.deepStrictEqual(kept(longerUnquoted.names), [logo]);
    const longerVersion = yield* nameKeys(
      orgId,
      "finance-chat",
      "Moved W-1, Logo files v2, to Arjun.",
    );
    assert.strictEqual(longerVersion.body, "Moved Logo files, Logo files v2, to Arjun.");
    assert.deepStrictEqual(kept(longerVersion.names), [logo]);
    // Where Zoya reads, the private client is only a record: its name or its id would tell her more.
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES ('zoya-chat', ${orgId}, 'direct', 'zoya:finance', 0, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        agent_id, role, joined_at)
      VALUES ('zoya-in-zoya', ${orgId}, 'zoya-chat', 'person', ${mateId}, NULL, 'member', ${at})`;
    assert.strictEqual(
      (yield* nameKeys(orgId, "zoya-chat", "clients:2 waits on tasks:1.")).body,
      "A record waits on Logo files.",
    );
    yield* sql`INSERT INTO avalon_message_names (org_id, message_id, names_json)
      VALUES (${orgId}, 'm-named', ${encodeNames([logo])})`;
    const [read] = yield* withLinks(orgId, { _tag: "person", personId: ownerId }, [
      { ...message(named.body), messageId: AvalonMessageId.make("m-named") },
    ]);
    assert.deepStrictEqual(
      read!.links?.find((link) => link.text === "Logo files")?.to,
      record("tasks:1"),
    );

    // Avalon opens no T3 thread: a helper's link or pasted id reaches people as its card's title, the
    // agent's own thread as its name; code stays as written.
    const helper = "thread:delegated-task:command%3Amcp%3Aa1%3Adelegate-task%3Ab2";
    yield* sql`INSERT INTO avalon_messages (message_id, org_id, chat_id, seq, author_kind, author_agent_id,
        author_owner_person_id, author_thread_id, author_member_id, author_role, kind, body,
        mentions_json, status, created_at)
      VALUES ('m-card', ${orgId}, 'finance-chat', 1, 'agent', 'finance', ${ownerId}, ${`${STORED_ID.prefix}01FIN`},
        'finance-in-finance', 'member', 'text', '', '[]', 'posted', ${at})`;
    yield* sql`INSERT INTO avalon_widgets (widget_id, org_id, chat_id, message_id, widget_class, type,
        revision, state_json, awaiting_json, updated_at)
      VALUES ('w-card', ${orgId}, 'finance-chat', 'm-card', 'native', 'task', 1,
        ${JSON.stringify({ threadId: helper, title: "Check the  login copy" })}, '[]', ${at})`;
    yield* sql`INSERT INTO avalon_agent_threads (thread_id, org_id, agent_id, started_at)
      VALUES (${`${STORED_ID.prefix}01FIN`}, ${orgId}, 'finance', ${at})`;
    const link = `t3-thread://v2/env-1/${helper}`;
    assert.strictEqual(
      yield* nameThreads(
        orgId,
        "finance-chat",
        [
          `Started [the copy check](${link}).`,
          `Also <${link}>, bare ${link}, pasted ${helper}, and [my notes](t3-thread://v2/env-1/${STORED_ID.prefixEncoded}01FIN).`,
          `Hosted: https://app.t3.codes/threads/env-1/${encodeURIComponent(helper)}`,
          `Unknown: [Old work](t3-thread://v2/env-1/thread%3Agone) and <t3-thread://v1/thread%3Agone>.`,
          `In code: \`${helper}\``,
        ].join("\n"),
      ),
      [
        "Started Check the login copy.",
        "Also Check the login copy, bare Check the login copy, pasted Check the login copy, and Finance.",
        "Hosted: Check the login copy",
        "Unknown: Old work and a helper task.",
        `In code: \`${helper}\``,
      ].join("\n"),
    );
    // Another chat doesn't read the card, so its title isn't told there.
    assert.strictEqual(
      yield* nameThreads(orgId, "zoya-chat", `Started [a task](${link}) and ${helper}.`),
      `Started a task and ${helper}.`,
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a done record links until a new one takes its title, and a doc links by its own", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const now = Date.parse(at);
    yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Co', ${at})`;
    yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${ownerId}, ${orgId}, 'rhea', 'Rhea Kapoor', ${at}, 'owner')`;
    yield* addTask(orgId, ownerId, { title: "Send the weekly report" });
    yield* writeAs(orgId, ownerId, [{ do: "move", id: "tasks:1", by: "finish" }]);
    yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, state, owner_kind, owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES (${orgId}, 'd-1', 'D-4', 'Q3 Launch Playbook', 'open', 'person', ${ownerId}, 0, 'person', 'd-1', ${now}, ${now})`;
    const linked = withLinks(orgId, { _tag: "person", personId: ownerId }, [
      message("We did send the weekly report and updated q3 launch playbook."),
    ]).pipe(Effect.map(([one]) => one!.links?.map(({ text, to }) => ({ text, to }))));
    const report = (key: string) => ({
      text: "send the weekly report",
      to: { _tag: "record" as const, key, kind: "record" as const, space: "tasks" },
    });
    const playbook = {
      text: "q3 launch playbook",
      to: { _tag: "record" as const, key: "D-4", kind: "doc" as const },
    };
    assert.deepStrictEqual(yield* linked, [report("tasks:1"), playbook]);
    yield* addTask(orgId, ownerId, { title: "Send the weekly report" });
    assert.deepStrictEqual(yield* linked, [report("tasks:2"), playbook]);
    // Two still going by one title would be a guess.
    yield* addTask(orgId, ownerId, { title: "Send the weekly report" });
    assert.deepStrictEqual(yield* linked, [playbook]);
    yield* sql`INSERT INTO avalon_chats (org_id, chat_id, kind, title, last_seq, created_at)
      VALUES (${orgId}, 'rhea-alone', 'team_group', 'Rhea', 0, 0)`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        role, joined_at)
      VALUES ('rhea-alone', ${orgId}, 'rhea-alone', 'person', ${ownerId}, 'owner', 0)`;
    assert.strictEqual(
      (yield* nameKeys(orgId, "rhea-alone", "I changed D-4.")).body,
      "I changed Q3 Launch Playbook.",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a reader never meets an id or a title they may not open, and can't tell it from none",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const now = Date.parse(at);
      yield* sql`INSERT INTO avalon_orgs VALUES (${orgId}, 'Invented Co', ${at})`;
      yield* sql`INSERT INTO avalon_people (person_id, org_id, handle, display_name, created_at, access)
      VALUES (${ownerId}, ${orgId}, 'rhea', 'Rhea Kapoor', ${at}, 'owner'),
        (${mateId}, ${orgId}, 'zoya', 'Zoya Sheikh', ${at}, 'member')`;
      yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, last_seq, created_at)
      VALUES ('room', ${orgId}, 'team_group', 0, ${at}), ('own', ${orgId}, 'team_group', 0, ${at})`;
      yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        role, joined_at)
      VALUES ('rhea-room', ${orgId}, 'room', 'person', ${ownerId}, 'owner', ${at}),
        ('zoya-room', ${orgId}, 'room', 'person', ${mateId}, 'member', ${at}),
        ('rhea-own', ${orgId}, 'own', 'person', ${ownerId}, 'owner', ${at})`;
      yield* addClients(orgId, ownerId, ["Lumen Grove", "Tidewater Foods"], ["zoya"]);
      yield* writeAs(orgId, ownerId, [{ do: "edit", id: "clients:1", with: { private: "yes" } }]);
      const long = "Set up the booking API for the new Orbit Dental waiting room signs";
      yield* addTask(orgId, ownerId, { title: long, ownerId: mateId });
      yield* registerRecordKey(orgId, "clients:1", "C-1");
      yield* sql`INSERT INTO avalon_docs (org_id, record_id, key, title, state, owner_kind, owner_id, sensitive, created_by_kind, origin_key, created_at, updated_at)
        VALUES (${orgId}, 'rec_0123456789abcdef01234567', 'D-4', 'Salary plan', 'open', 'person', ${ownerId}, 1, 'person', 'd-1', ${now}, ${now})`;
      const file = (id: string, serial: number, name: string, parent: string | null, only: 0 | 1) =>
        sql`INSERT INTO avalon_files (org_id, file_id, serial, kind, parent_id, name, name_key,
          disk_name, disk_key, owners_only, untrusted, created_at, changed_at, changed_by_kind)
        VALUES (${orgId}, ${id}, ${serial}, ${parent === null ? "folder" : "file"}, ${parent},
          ${name}, ${name}, ${name}, ${name}, ${only}, 0, ${now}, ${now}, 'system')`;
      yield* file("F-1000000001", 1, "", null, 0);
      yield* file("F-1000000002", 2, "Signs.pdf", "F-1000000001", 0);
      yield* file("F-1000000003", 3, "Layoffs.pdf", "F-1000000001", 1);

      let count = 0;
      const agentReads = (
        stored: AvalonMessage,
        turnReaders: ReadonlyArray<AvalonPersonId> | undefined,
      ) =>
        withLinks(orgId, { _tag: "agent", agentId: "chief" as never }, [stored], {
          turnReaders,
        }).pipe(Effect.map(([one]) => one!.body));
      /** What an agent posts in the room, stored as `insertMessage` does, and as each reads it. */
      const post = Effect.fnUntraced(function* (body: string, chat = "room") {
        const named = yield* nameKeys(orgId, chat, body);
        const messageId = AvalonMessageId.make(`posted-${++count}`);
        if (named.names.length > 0)
          yield* sql`INSERT INTO avalon_message_names (org_id, message_id, names_json)
          VALUES (${orgId}, ${messageId}, ${encodeNames(named.names)})`;
        const stored = { ...message(named.body), messageId };
        const as = (reader: Parameters<typeof withLinks>[1]) =>
          withLinks(orgId, reader, [stored]).pipe(
            Effect.provideService(avalonFileLinks, true),
            Effect.map(([one]) => one!),
          );
        return {
          message: stored,
          stored: named.body,
          owner: yield* as({ _tag: "person", personId: ownerId }),
          mate: yield* as({ _tag: "person", personId: mateId }),
          // An agent, by whom its turn is for: the two of them, or the owner alone.
          agent: yield* agentReads(stored, [ownerId, mateId]),
          ownAgent: yield* agentReads(stored, [ownerId]),
        };
      });

      // Each hidden thing beside the same words about one that never was.
      for (const [hidden, none, shown] of [
        ["Call clients:1 today.", "Call clients:99 today.", "Call a record today."],
        ["The clients:1 file", "The clients:99 file", "The record file"],
        [
          "C-1 is late. C-1 called.",
          "C-9 is late. C-9 called.",
          "A record is late. A record called.",
        ],
        ["I read D-4.", "I read D-99.", "I read a doc."],
        ["See rec_0123456789abcdef01234567.", "See rec_76543210fedcba9876543210.", "See a record."],
        ["Sent F-1000000003 on.", "Sent F-1999999999 on.", "Sent a file on."],
        ['Call clients:1, "Lumen Grove".', 'Call clients:99, "Lumen Grove".', "Call a record."],
        [
          "Call **Lumen Grove** (clients:1).",
          "Call **Lumen Grove** (clients:99).",
          "Call a record.",
        ],
        ["Call them (clients:1).", "Call them (clients:99).", "Call them."],
      ] as const) {
        const there = yield* post(hidden);
        const absent = yield* post(none);
        for (const one of [there, absent]) {
          assert.strictEqual(one.stored, shown);
          assert.strictEqual(one.mate.body, shown);
          assert.isUndefined(one.mate.links);
        }
        // An agent whose turn she is behind is told no more than she is; the owner's own turn gets
        // the id back where there is such a thing.
        for (const one of [there, absent]) assert.strictEqual(one.agent, shown);
        assert.strictEqual(yield* agentReads(there.message, undefined), shown);
        assert.strictEqual(there.ownAgent, hidden);
      }

      // The same message says more to whoever may know, short, and linked.
      const both = yield* post("Moved tasks:1 for clients:1; F-1000000002 has it, tasks:1 too.");
      const label = "Set up the booking API for the new…";
      assert.strictEqual(
        both.stored,
        `Moved ${label} for a record; Signs.pdf has it, ${label} too.`,
      );
      assert.strictEqual(both.mate.body, both.stored);
      assert.strictEqual(
        both.owner.body,
        `Moved ${label} for Lumen Grove; Signs.pdf has it, ${label} too.`,
      );
      assert.deepStrictEqual(
        both.owner.links?.map(({ text, to, note }) => [text, to._tag, note]),
        [
          [label, "record", `${long} · Task`],
          ["Lumen Grove", "record", "Lumen Grove · Client"],
          ["Signs.pdf", "file", "Signs.pdf"],
        ],
      );
      assert.deepStrictEqual(
        both.mate.links?.map(({ text }) => text),
        [label, "Signs.pdf"],
      );
      assert.strictEqual((yield* post(`${long} (tasks:1) moved.`)).stored, `${label} moved.`);
      // A client that can't open a file link gets the name alone.
      const [older] = yield* withLinks(orgId, { _tag: "person", personId: mateId }, [
        message("See F-1000000002."),
      ]);
      assert.deepStrictEqual([older!.body, older!.links], ["See Signs.pdf.", undefined]);

      // Written where the owner reads alone, then read by someone let in since.
      const own = yield* post("Lumen Grove (clients:1) paid; clients:1 is done.", "own");
      assert.strictEqual(own.stored, "Lumen Grove paid; Lumen Grove is done.");
      assert.strictEqual(own.mate.body, "A record paid; a record is done.");
      assert.strictEqual(own.agent, own.mate.body);

      // The words beside an id she can't be told of go with it, by how they are written alone: the
      // hidden client and one that never was read the same to the letter.
      for (const [written, read] of [
        ["Lumen Grove (ID) paid.", "A record paid."],
        ["Lumen Grove [ID] paid.", "A record paid."],
        ['Call "Lumen Grove" (ID).', "Call a record."],
        ["**Lumen Grove** (ID) paid.", "A record paid."],
        ["`Lumen Grove` (ID) paid.", "A record paid."],
        ["[Lumen Grove](https://x.example) (ID) paid.", "A record paid."],
        [
          "Call Lumen Grove (ID) today. lumen grove owes us.",
          "Call a record today. A record owes us.",
        ],
        ["We met. The new lumen grove signs (ID) are late.", "We met. The record are late."],
        ["Lumen Grove, Inc. of Pune (ID) paid.", "A record paid."],
        [
          "Lumen Grove (client ID, due Friday) paid.",
          "A record (client a record, due Friday) paid.",
        ],
        ["- Lumen Grove (ID)\n- Rent is paid", "- A record\n- Rent is paid"],
        ["Lumen Grove\n(ID)", "A record"],
        ["Paid: ID, Lumen Grove, on Monday.", "Paid: a record, on Monday."],
        ["The Lumen Grove ID deal", "The record deal"],
        ["Lumen Grove: ID", "A record"],
        ["Lumen Grove – ID", "A record"],
        ["- ID: Lumen Grove", "- A record"],
        ["- ID: pay lumen grove, March", "- A record"],
        ["- new lumen grove signs – ID", "- A record"],
        ["- ID Lumen grove signs", "- A record"],
        ["ID (Lumen Grove) paid.", "A record paid."],
        ["(ID) Lumen Grove paid.", "A record paid."],
        ["ID – **Lumen Grove** paid.", "A record paid."],
        ["| Lumen Grove | ID | 500 |", "| A record | a record | 500 |"],
        ["| ID | Lumen Grove |", "| A record | a record |"],
        ["## New lumen grove signs\n\nID", "## A record\n\nA record"],
        ["Lumen Grove\nID\nRent is paid", "A record\nA record\nRent is paid"],
        ["ID\n**lumen grove signs**", "A record\nA record"],
        // An id on a line of its own is that line: the sentences and lines around it are not its title.
        [
          "Do not delete the original file.\nID\nSend a copy instead.",
          "Do not delete the original file.\nA record\nSend a copy instead.",
        ],
        [
          "Do not delete the original file.\n\n(ID)\n\nSend a copy instead.",
          "Do not delete the original file.\n\n(A record)\n\nSend a copy instead.",
        ],
        ["Keep the file\nID\nsend a copy", "Keep the file\nA record\nsend a copy"],
        ["Ask Zoya Sheikh\nID is late", "Ask Zoya Sheikh\nA record is late"],
        ["ID\n(see below)\n## Next steps", "A record\n(see below)\n## Next steps"],
        // Words that say nothing of it stay, and so does everything past its sentence.
        ["Call them (ID).", "Call them."],
        [
          "Rent is paid. Call ID today. Zoya knows.",
          "Rent is paid. Call a record today. Zoya knows.",
        ],
      ] as const) {
        const [there, absent] = [
          written.replace("ID", "clients:1"),
          written.replace("ID", "clients:999"),
        ];
        for (const body of [there, absent]) {
          const one = yield* post(body);
          assert.deepStrictEqual([one.stored, one.mate.body, one.agent], [read, read, read], body);
        }
        assert.strictEqual((yield* post(there)).ownAgent, there);
      }
      for (const [id, none] of [
        ["D-4", "D-99"],
        ["F-1000000003", "F-1999999999"],
      ] as const) {
        const [there, absent] = [
          yield* post(`Read Salary plan (${id}).`),
          yield* post(`Read Salary plan (${none}).`),
        ];
        assert.strictEqual(there.mate.body, absent.mate.body);
        assert.notInclude(there.mate.body, "Salary");
      }

      // Seen by both when it was said, then closed to her: neither she nor a turn of hers reads it.
      const once = yield* post("Tidewater Foods (clients:2) paid; clients:2 is done.");
      assert.strictEqual(once.stored, "Tidewater Foods paid; Tidewater Foods is done.");
      assert.strictEqual(once.agent, "Tidewater Foods (clients:2) paid; clients:2 is done.");
      yield* writeAs(orgId, ownerId, [{ do: "edit", id: "clients:2", with: { private: "yes" } }]);
      const closed = "A record paid; a record is done.";
      assert.strictEqual(yield* agentReads(once.message, [ownerId, mateId]), closed);
      assert.strictEqual(yield* agentReads(once.message, undefined), closed);
      assert.strictEqual(yield* agentReads(once.message, [ownerId]), once.agent);

      // One name for two files: each message opens its own, and one naming both opens neither.
      yield* file("F-1000000004", 4, "Old", "F-1000000001", 0);
      yield* file("F-1000000005", 5, "Report.pdf", "F-1000000001", 0);
      yield* sql`UPDATE avalon_files SET kind = 'folder' WHERE file_id = 'F-1000000004'`;
      yield* file("F-1000000006", 6, "Report.pdf", "F-1000000004", 0);
      const [first, second, two, three] = yield* withLinks(
        orgId,
        { _tag: "person", personId: mateId },
        [
          { ...message("See F-1000000005."), messageId: AvalonMessageId.make("r-1") },
          { ...message("See F-1000000006."), messageId: AvalonMessageId.make("r-2") },
          {
            ...message("F-1000000005, then F-1000000006."),
            messageId: AvalonMessageId.make("r-3"),
          },
          {
            ...message("F-1000000005, F-1000000006 and F-1000000006."),
            messageId: AvalonMessageId.make("r-4"),
          },
        ],
      ).pipe(Effect.provideService(avalonFileLinks, true));
      assert.deepStrictEqual(
        [first, second, two, three].map((one) => [one!.body, one!.links?.map(({ to }) => to)]),
        [
          ["See Report.pdf.", [{ _tag: "file", id: "F-1000000005" }]],
          ["See Report.pdf.", [{ _tag: "file", id: "F-1000000006" }]],
          ["Report.pdf, then Report.pdf.", undefined],
          ["Report.pdf, Report.pdf and Report.pdf.", undefined],
        ],
      );
      // A name kept before Avalon kept its place goes the same way.
      yield* sql`INSERT INTO avalon_message_names (org_id, message_id, names_json)
      VALUES (${orgId}, 'before', ${encodeNames([{ text: "Lumen Grove", key: "clients:1" }])})`;
      const [before] = yield* withLinks(orgId, { _tag: "person", personId: mateId }, [
        { ...message("Lumen Grove paid."), messageId: AvalonMessageId.make("before") },
      ]);
      assert.strictEqual(before!.body, "a record paid.");

      // What isn't surely Avalon's, code, links and a person's own words stay as typed.
      const plain =
        "COVID-19, localhost:3000, `clients:1`, [clients:1](https://x.example/clients:1), rec_id.";
      for (const words of [
        plain,
        "Ford F-150 and an F-16, serial F-123456789.",
        "Vitamin D-3 and vitamins D-4; Form C-1, the C-1 form.",
        "Gate D-5, Block D-12, flat D-3, Row C-1, Class C-1 and Unit D-4",
        "rec_schedule and rec_0123456789abcdef",
        "example.com/F-150, example.com/F-1000000003 and www.example.com/x/clients:1",
        "localhost:3000/clients:1, 10.0.0.1:80/clients:1, /srv/F-1000000003, ./a/D-4.md, docs/D-4",
        "24:7, 10:30, 16:9",
      ])
        assert.strictEqual((yield* post(words)).mate.body, words);
      // Ids listed with a slash are no path.
      assert.strictEqual((yield* post("clients:1/clients:99")).mate.body, "A record/a record");
      const typed = {
        ...message("Ask about clients:1 and F-1000000003."),
        author: {
          _tag: "human" as const,
          personId: ownerId,
          memberId: AvalonMemberId.make("rhea-room"),
        },
      };
      const [seen] = yield* withLinks(orgId, { _tag: "person", personId: mateId }, [typed]);
      assert.deepStrictEqual([seen!.body, seen!.links], [typed.body, undefined]);

      // A page: its words only, never a tag, a script or code.
      const page = (id: string) =>
        `<style>.a{content:"${id}"}</style><p title="${id}">Late: ${id} &amp; tasks:1 <b>Signs</b> (tasks:1)</p><script>go("${id}")</script><code>${id}</code>`;
      for (const id of ["clients:1", "clients:99"])
        assert.strictEqual(
          yield* htmlRefs(orgId, [ownerId, mateId], page(id)),
          page(id)
            .replace(`Late: ${id} &amp; tasks:1`, `Late: a record &amp; ${label}`)
            .replace("</b> (tasks:1)", "</b>"),
        );
      // The words are read through the tags inside a line, and every tag stays.
      for (const [written, read] of [
        ["<p>Lumen <b>Grove</b> (ID) paid.</p>", "<p>A record<b></b> paid.</p>"],
        ["<b>Lumen Grove</b> (ID) paid", "<b>A record</b> paid"],
        [
          '<p>Call <a href="/x"><em>Lumen</em></a> <code>Grove</code>&nbsp;<small>(ID)</small> now</p>',
          '<p>Call <a href="/x"><em>a record</em></a><code></code><small></small> now</p>',
        ],
        [
          "<p>Lumen <!-- x --><i>Gr</i>ove<span> (</span>ID)</p>",
          "<p>A record<!-- x --><i></i><span></span></p>",
        ],
        ["<p>&quot;Lumen Grove&quot; &#40;ID&#41;</p>", "<p>A record</p>"],
        [
          "<p>Rent is paid.</p><p>Call Lumen Grove (ID)</p>",
          "<p>Rent is paid.</p><p>Call a record</p>",
        ],
        ["<tr><td>Lumen Grove</td><td>ID</td></tr>", "<tr><td>A record</td><td>a record</td></tr>"],
        ["<h3>Lumen Grove</h3>\n<span>ID</span>", "<h3>A record</h3>\n<span>A record</span>"],
        [
          "<ul><li>Smith &amp; Co (ID)</li><li>Rent</li></ul>",
          "<ul><li>A record</li><li>Rent</li></ul>",
        ],
      ] as const)
        for (const id of ["clients:1", "clients:999"])
          assert.strictEqual(
            yield* htmlRefs(orgId, [ownerId, mateId], written.replace("ID", id)),
            read,
          );
      for (const id of ["clients:1", "clients:999"])
        for (const [written, read] of [
          [
            "<p>Do not delete the original file.</p>\n<p>ID</p>\n<p>Send a copy instead.</p>",
            "<p>Do not delete the original file.</p>\n<p>A record</p>\n<p>Send a copy instead.</p>",
          ],
          [
            "<div>Keep the file</div><div>ID</div><div>send a copy</div>",
            "<div>Keep the file</div><div>A record</div><div>send a copy</div>",
          ],
          ["<p>Zoya Sheikh</p><p>ID</p>", "<p>Zoya Sheikh</p><p>A record</p>"],
          // What a protected tag holds is its own until it closes itself, whatever it spells.
          ...[
            `<script>const x = "</style>"; const id = "ID";</script>`,
            `<style>/* </script> */ .a{content:"ID"}</style>`,
            `<SCRIPT>const x = "</textarea>"; const id = "ID";</script >`,
            `<textarea></template> ID</textarea>`,
            `<code></kbd> ID</code>`,
            `<pre></code> ID</pre>`,
          ].map(
            (kept) =>
              [`${kept}<p>See ID</p>`, `${kept.replace("ID", id)}<p>See a record</p>`] as const,
          ),
        ] as const)
          assert.strictEqual(
            yield* htmlRefs(orgId, [ownerId, mateId], written.replaceAll("ID", id)),
            read,
          );
      const prose = '<p title="Ford">Ford F-150, Vitamin D-3 &amp; more</p>';
      assert.strictEqual(yield* htmlRefs(orgId, [ownerId, mateId], prose), prose);
      // A card: plain words for the one it asks.
      for (const id of ["clients:1", "clients:99"])
        assert.deepStrictEqual(
          yield* plainRefs(orgId, [mateId], [`Close ${id}?`, "tasks:1", "No"]),
          ["Close a record?", label, "No"],
        );
    }).pipe(Effect.provide(layer)),
);

it("words beside an id nobody may be told of go at any length", () => {
  const nouns = new Map([["clients:1", "record" as const]]);
  const long = `Met. ${"Lumen Grove ".repeat(5_000)}(clients:1) paid.`;
  assert.strictEqual(writeRefs(long, { named: new Map(), nouns }).body, "Met. A record paid.");
});

it("names keep their place in a body that grew, and an agent reads what was written", () => {
  const refs = {
    named: new Map([
      [
        "tasks:1",
        { key: "tasks:1", to: null, name: "Logo files", label: "Logo files", note: null },
      ],
    ]),
    nouns: new Map([["tasks:2", "record" as const]]),
  };
  const raw = "Did tasks:1 and tasks:2.\n\n## Notes\nThen **Logo files** (tasks:1), tasks:2 last.";
  const now = writeRefs(raw, refs);
  assert.strictEqual(
    now.body,
    "Did Logo files and a record.\n\n## Notes\nThen **Logo files**, a record last.",
  );
  assert.strictEqual(asWritten(now.body, now.names), raw);
  const grown = now.body.replace("## Notes", "- One line of a record\n\n## Notes");
  assert.strictEqual(
    asWritten(grown, carryNames(now.body, grown, now.names)),
    raw.replace("## Notes", "- One line of a record\n\n## Notes"),
  );
  // Words taken back or changed since are left alone.
  assert.strictEqual(asWritten("", now.names), "");
});
