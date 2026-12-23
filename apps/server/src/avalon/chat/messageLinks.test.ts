import { assert, describe, it } from "@effect/vitest";
import {
  AvalonChatId,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonMessage,
  STORED_ID,
} from "@t3tools/contracts";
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
import {
  encodeNames,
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
        Effect.map(([one]) => one!.links ?? []),
      );

    const inFinanceChat = yield* withLinks(orgId, { _tag: "person", personId: ownerId }, [
      { ...said, chatId: AvalonChatId.make("finance-chat"), body: "Finance will look at W-1." },
      { ...said, body: "Open the Finance chat." },
    ]);
    assert.deepStrictEqual(
      inFinanceChat.map((one) => one.links?.map((link) => link.text)),
      [["W-1"], ["Finance chat"]],
    );

    const record = (key: string) => ({
      _tag: "record" as const,
      key,
      kind: "record" as const,
      space: key.split(":")[0]!,
    });
    const owner = yield* linksOf(ownerId);
    assert.deepStrictEqual(
      owner.map((link) => [link.text, link.to]),
      [
        ["Finance", { _tag: "chat", chatId: "finance-chat" }],
        [number, record("invoices:1")],
        // The deal named like its client leaves that name to the client.
        ["Orbit Dental", record("clients:1")],
        ["W-1", record("tasks:1")],
        ["Zoya Sheikh", { _tag: "person", personId: mateId }],
        ["tasks:2", record("tasks:2")],
        ["Lumen Grove", record("clients:2")],
        ["clients:2", record("clients:2")],
        ["Settings", { _tag: "settings" }],
        ["Pineglass graphics", record("deals:1")],
        // A task called one plain word, "Logo", is no link; two words match in any case.
        ["logo files", record("tasks:1")],
      ],
    );
    assert.strictEqual(owner.find((link) => link.text === "W-1")?.note, "Logo files · Task");
    // An id or key reads as the record's name to whoever may open it.
    assert.deepStrictEqual(
      owner.filter((link) => link.name !== undefined).map((link) => [link.text, link.name]),
      [
        ["W-1", "Logo files"],
        ["tasks:2", "Set up the booking API"],
        ["clients:2", "Lumen Grove"],
      ],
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
      mate.map((link) => [link.text, link.to]),
      [
        ["W-1", record("tasks:1")],
        ["tasks:2", record("tasks:2")],
        ["logo files", record("tasks:1")],
      ],
    );
    // The private client is not named, numbered or hinted at anywhere in what she is sent.
    const sent = JSON.stringify(mate);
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
    assert.deepStrictEqual(named.names, [{ text: "Logo files", key: "tasks:1" }]);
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
      assert.deepStrictEqual(result.names, named.names);
    }
    const appositive = yield* nameKeys(orgId, "finance-chat", "Moved W-1, Logo files, to Arjun.");
    assert.strictEqual(appositive.body, "Moved Logo files, to Arjun.");
    assert.deepStrictEqual(appositive.names, named.names);
    const different = 'W-1, "Logo files approved"';
    assert.strictEqual((yield* nameKeys(orgId, "finance-chat", different)).body, different);
    const longerUnquoted = yield* nameKeys(
      orgId,
      "finance-chat",
      "Moved W-1, Logo files approved.",
    );
    assert.strictEqual(longerUnquoted.body, "Moved Logo files, Logo files approved.");
    assert.deepStrictEqual(longerUnquoted.names, named.names);
    const longerVersion = yield* nameKeys(
      orgId,
      "finance-chat",
      "Moved W-1, Logo files v2, to Arjun.",
    );
    assert.strictEqual(longerVersion.body, "Moved Logo files, Logo files v2, to Arjun.");
    assert.deepStrictEqual(longerVersion.names, named.names);
    // Where Zoya reads, the private client's id stays an id: its name would tell her more.
    yield* sql`INSERT INTO avalon_chats (chat_id, org_id, kind, direct_key, last_seq, created_at)
      VALUES ('zoya-chat', ${orgId}, 'direct', 'zoya:finance', 0, ${at})`;
    yield* sql`INSERT INTO avalon_chat_members (member_id, org_id, chat_id, principal_kind, person_id,
        agent_id, role, joined_at)
      VALUES ('zoya-in-zoya', ${orgId}, 'zoya-chat', 'person', ${mateId}, NULL, 'member', ${at})`;
    assert.strictEqual(
      (yield* nameKeys(orgId, "zoya-chat", "clients:2 waits on tasks:1.")).body,
      "clients:2 waits on Logo files.",
    );
    yield* sql`INSERT INTO avalon_message_names (org_id, message_id, names_json)
      VALUES (${orgId}, 'm-named', ${encodeNames(named.names)})`;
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
