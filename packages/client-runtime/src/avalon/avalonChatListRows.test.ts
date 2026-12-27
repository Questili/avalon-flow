import { AvalonChatId, AvalonOrgId, STORED_ID } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_CHATS_UP_AT_LEAST,
  avalonChatDraftLine,
  avalonChatListAgents,
  avalonChatListFold,
  avalonChatListMatches,
  avalonChatListRowLabel,
  avalonChatRowSlot,
  avalonChatListRowMarksUnread,
  avalonChatListRowPinnable,
  avalonChatListRows,
  avalonChatListRowsByRecency,
  avalonChatListSections,
  avalonChatsKeptUp,
  avalonChatsSettleAfterHours,
  avalonRoomLine,
} from "./avalonChatListRows.ts";
import type { AvalonInboxRow, AvalonInboxView } from "./avalonInboxModel.ts";
import type { AvalonDirectory } from "./avalonScreenState.ts";

const directory: AvalonDirectory = {
  known: true,
  agentNames: new Map([
    ["lead", "Tech lead"],
    ["old", "Finance"],
  ]),
  me: new Set(["owner"]),
  retiredAgents: new Set(["old"]),
};

const member = (principal: object, extra: object = {}) => ({
  principal,
  role: "member",
  leftAt: null,
  ...extra,
});

function row(
  chatId: string,
  lastMessage: object | null,
  extra: {
    readonly fold?: AvalonInboxRow["fold"];
    readonly kind?: string;
    readonly agentId?: string;
    readonly teamId?: string;
    readonly unread?: number;
    readonly working?: boolean;
    /** The viewer's own member row: a pin or a mute. */
    readonly mine?: object;
    /** Overrides the default lastMessageAt timestamp. */
    readonly lastMessageAt?: string | null;
    /** Linked task reference for a task-discussion chat. */
    readonly task?: {
      readonly key: string;
      readonly title: string;
      readonly state: "open" | "doing" | "waiting" | "done" | "dropped";
      readonly dueAt: string | null;
      readonly dueAllDay: boolean;
      readonly late: boolean;
      readonly closedAt: string | null;
    };
  } = {},
): AvalonInboxRow {
  return {
    chat: {
      chatId,
      orgId: "org",
      kind: extra.kind ?? "direct",
      title: null,
      teamId: extra.teamId ?? null,
      createdAt: "2026-11-08T09:00:00.000Z",
      lastMessageAt:
        lastMessage === null ? null : (extra.lastMessageAt ?? "2026-11-08T09:30:00.000Z"),
      members: [
        member({ _tag: "person", personId: "owner" }, extra.mine),
        member({ _tag: "agent", agentId: extra.agentId ?? "lead" }),
      ],
      lastMessage:
        lastMessage === null
          ? null
          : {
              messageId: `${chatId}-last`,
              author: { _tag: "agent", agentId: "lead" },
              status: "posted",
              kind: "text",
              widgetId: null,
              ...lastMessage,
            },
      unread: extra.unread ?? 0,
      ...(extra.working === undefined ? {} : { working: extra.working }),
      ...(extra.task === undefined ? {} : { task: extra.task }),
    },
    waitingCount: extra.fold === "needsYou" ? 1 : 0,
    fold: extra.fold ?? "rest",
  } as never;
}

const list = (rows: ReadonlyArray<AvalonInboxRow>, waiting: AvalonInboxView["waiting"] = []) =>
  avalonChatListRows({ rows, waiting } as unknown as AvalonInboxView, directory);

describe("avalonChatListRows", () => {
  it("keeps the inbox order but ends with chats nobody has written in", () => {
    const rows = list([
      row("waiting", null, { fold: "needsYou" }),
      row("empty-new", null),
      row("talked", { body: "Done." }),
      row("empty-old", null),
    ]);
    expect(rows.map((item) => item.chat.chatId)).toEqual([
      "waiting",
      "talked",
      "empty-new",
      "empty-old",
    ]);
    expect(rows[2]).toMatchObject({ fresh: true, preview: "No messages yet" });
  });

  it("hides a chat with someone whose access ended until anything new arrives there", () => {
    const pair = (chatId: string, leftAt: string | null, lastAt: string | null) => {
      const base = row(chatId, lastAt === null ? null : { body: "Invented", createdAt: lastAt }, {
        kind: "team_group",
        teamId: `people:${chatId}`,
      });
      return {
        ...base,
        chat: {
          ...base.chat,
          members: [
            member({ _tag: "person", personId: "owner" }),
            { ...member({ _tag: "person", personId: "zoya" }), leftAt },
          ],
        },
      } as never;
    };
    const removed = "2026-11-08T10:00:00.000Z";
    const rows = list([
      pair("gone-quiet", removed, "2026-11-08T09:30:00.000Z"),
      pair("gone-empty", removed, null),
      pair("written-since", removed, "2026-11-08T11:00:00.000Z"),
      pair("still-here", null, "2026-11-08T09:30:00.000Z"),
    ]);
    expect(rows.map((item) => item.chat.chatId)).toEqual(["written-since", "still-here"]);
  });

  it("puts the company chat first, even before what waits on you", () => {
    const rows = list([
      row("waiting", null, { fold: "needsYou" }),
      row("company", null, { kind: "team_group", teamId: "company" }),
    ]);
    expect(rows.map((item) => [item.chat.chatId, item.company])).toEqual([
      ["company", true],
      ["waiting", false],
    ]);
  });

  it("lists a retired agent's chats last, and a group it is in where it was", () => {
    const rows = list([
      row("retired-talked", { body: "Invoices sent." }, { agentId: "old" }),
      row("retired-empty", null, { agentId: "old" }),
      row("group", { body: "Done." }, { agentId: "old", kind: "team_group" }),
      row("empty", null),
    ]);
    expect(rows.map((item) => [item.chat.chatId, item.retired])).toEqual([
      ["group", false],
      ["empty", false],
      ["retired-talked", true],
      ["retired-empty", true],
    ]);
    // Nobody is there to greet, and its last words stay readable.
    expect(rows.map((item) => item.preview).slice(2)).toEqual(["Invoices sent.", "Retired"]);
    // Heard once either way.
    expect(
      rows.slice(2).map((item) => avalonChatListRowLabel(item, () => "9:30").match(/Retired/g)),
    ).toEqual([["Retired"], ["Retired"]]);
  });

  it.each([
    ["a lead's reply in its own chat", { body: "PR 212 is **ready**." }, null, "PR 212 is ready."],
    [
      "the viewer's own message",
      { author: { _tag: "human", personId: "owner" }, body: "ship it" },
      "You",
      "ship it",
    ],
    [
      "a card tap, stored as JSON",
      {
        author: { _tag: "human", personId: "owner" },
        kind: "widget_action",
        widgetId: "choice:1",
        body: JSON.stringify({
          widgetId: "choice:1",
          actionId: "choose",
          text: 'Chose "Yes" on "Ship?"',
        }),
      },
      "You",
      "Yes",
    ],
    [
      "a card tap without words, as its action",
      {
        author: { _tag: "human", personId: "owner" },
        kind: "widget_action",
        widgetId: "task:1",
        body: JSON.stringify({ widgetId: "task:1", actionId: "open" }),
      },
      "You",
      "Open",
    ],
    [
      "a question card posted without a body",
      { body: "", widgetId: "choice:1" },
      null,
      "Asked you a question",
    ],
    ["a chart posted without a body", { body: "", widgetId: "chart:1" }, null, "Sent a chart"],
    ["a visual posted without a body", { body: "", widgetId: "visual:1" }, null, "Sent a visual"],
    ["an unknown card without a body", { body: "", widgetId: "later:1" }, null, "Sent a card"],
    [
      "a message its agent withdrew",
      {
        body: "",
        status: "deleted",
        withdrawn: { why: "Lumen Grove paid", at: "2026-11-23T08:40:00.000Z" },
      },
      null,
      "Withdrew a message",
    ],
  ])("previews %s", (_name, lastMessage, author, preview) => {
    expect(list([row("chat", lastMessage)])[0]).toMatchObject({ author, preview });
  });

  it("previews the no-agent notice only while it still waits on the viewer", () => {
    const messageId = `${STORED_ID.noLead}org:since:0`;
    const notices = [
      row("notices", {
        messageId,
        author: { _tag: "system" },
        kind: "system",
        body: "No agent is running\n\nNobody is watching for you right now.",
      }),
    ];
    expect(list(notices, [{ messageId }] as never)[0]?.preview).toMatch(/^No agent is running/);
    expect(list(notices)[0]?.preview).toBe("Agents are on.");
  });

  it("never says agents are working over a closed notice while a newer one is open", () => {
    const notice = (chatId: string, messageId: string, orgId = "org") =>
      row(chatId, {
        messageId,
        orgId,
        author: { _tag: "system" },
        kind: "system",
        body: "No agent is running\n\nNobody is watching for you right now.",
      });
    const open = { orgId: "org", messageId: `${STORED_ID.noLead}org:since:2` };
    const rows = list(
      [notice("notices", `${STORED_ID.noLead}org:since:1`), notice("lead", open.messageId)],
      [open] as never,
    );
    expect(rows.map((item) => item.preview)).toEqual([
      expect.stringMatching(/^No agent is running/),
      expect.stringMatching(/^No agent is running/),
    ]);
    const elsewhere = [{ orgId: "other", messageId: `${STORED_ID.noLead}other:since:2` }];
    expect(
      list([notice("notices", `${STORED_ID.noLead}org:since:1`)], elsewhere as never)[0]?.preview,
    ).toBe("Agents are on.");
    // Companies match by their ids, not by reading them out of a notice's id.
    const colon = [{ orgId: "a:b", messageId: `${STORED_ID.noLead}a:b:since:2` }];
    expect(
      list([notice("notices", `${STORED_ID.noLead}a:since:1`, "a")], colon as never)[0]?.preview,
    ).toBe("Agents are on.");
  });

  it("says Paused, and shows no agent working, while every agent is paused", () => {
    const closed = row("notices", {
      messageId: `${STORED_ID.noLead}org:since:1`,
      author: { _tag: "system" },
      kind: "system",
      body: "No agent is running\n\nNobody is watching for you right now.",
    });
    const chief = row("chief", { body: "On it." }, { agentId: "lead", working: true });
    const books = row("books", { body: "Done." }, { agentId: "books", working: true });
    const quiet = row("group", { body: "Soon." }, { kind: "team_group", working: true });
    const group = { ...quiet, chat: { ...quiet.chat, activeWakeups: [] } };
    const paused = (agents: ReadonlyArray<string>, every: boolean) =>
      avalonChatListRows(
        { rows: [closed, chief, books, group], waiting: [] } as unknown as AvalonInboxView,
        directory,
        { agents: new Set(agents), every },
      );
    const all = paused(["lead", "books"], true);
    expect(all.find((item) => item.chat.chatId === "notices")?.preview).toBe("Paused");
    expect(all.filter((item) => item.working)).toEqual([]);
    const some = paused(["lead"], false);
    expect(some.find((item) => item.chat.chatId === "notices")?.preview).toBe("Agents are on.");
    expect(some.filter((item) => item.working).map((item) => item.chat.chatId)).toEqual([
      "books",
      "group",
    ]);
    // The paused agent's own chat says so; a group with it, or another agent's chat, doesn't.
    const pausedIds = some.filter((item) => item.paused).map((item) => item.chat.chatId);
    expect(pausedIds).toContain("chief");
    expect(pausedIds).not.toContain("books");
    expect(pausedIds).not.toContain("group");
    const elsewhere = avalonChatListRows(
      { rows: [closed, chief, books, group], waiting: [] } as unknown as AvalonInboxView,
      directory,
      { orgId: "another-company", agents: new Set(["lead", "books"]), every: true },
    );
    expect(elsewhere.find((item) => item.chat.chatId === "notices")?.preview).toBe(
      "Agents are on.",
    );
    expect(elsewhere.filter((item) => item.working)).toHaveLength(3);
  });

  it("names the author in a group, where more than one lead can write", () => {
    expect(list([row("group", { body: "On it." }, { kind: "team_group" })])[0]).toMatchObject({
      author: "Tech lead",
    });
  });
});

describe("avalonChatListAgents", () => {
  const agent = (agentId: string, name: string, intro: string) =>
    ({ orgId: "org", agentId, name, intro, ownerName: "Rhea" }) as never;
  const leads = {
    leads: [],
    messageable: [
      agent("lead", "Tech lead", "Runs engineering."),
      agent("growth", "Growth", "  Finds and follows up new clients. "),
      agent("social", "Social", ""),
    ],
  };

  it("lists an agent the viewer may message but has no chat with, with what it is for", () => {
    const chats = [
      row("lead-chat", { body: "Done." }),
      row("group", null, { agentId: "growth", kind: "team_group" }),
    ].map((held) => held.chat);
    expect(avalonChatListAgents(chats, leads, directory.me)).toEqual([
      { agentId: "growth", name: "Growth", intro: "Finds and follows up new clients." },
      { agentId: "social", name: "Social", intro: null },
    ]);
  });

  it("drops an agent once the viewer has a chat with it, even an empty one", () => {
    const chats = [row("lead", null), row("growth", null, { agentId: "growth" })].map(
      (held) => held.chat,
    );
    expect(avalonChatListAgents(chats, leads, directory.me).map((item) => item.agentId)).toEqual([
      "social",
    ]);
  });

  it("lists nothing before the host has said who may be messaged", () => {
    expect(avalonChatListAgents([], null, directory.me)).toEqual([]);
  });
});

describe("avalonRoomLine", () => {
  it("names the people, you first, then the agents", () => {
    const at = (principal: object, displayName: string, leftAt: string | null = null) =>
      ({ principal, displayName, leftAt }) as never;
    expect(
      avalonRoomLine(
        [
          at({ _tag: "person", personId: "priya" }, "Priya"),
          at({ _tag: "person", personId: "owner" }, "Owner"),
          at({ _tag: "agent", agentId: "lead" }, "Tech lead"),
          at({ _tag: "person", personId: "gone" }, "Gone", "2026-11-08T09:00:00.000Z"),
        ],
        directory.me,
      ),
    ).toBe("You, Priya · Tech lead");
  });
});

describe("avalonChatListFold", () => {
  const NOW = Date.parse("2026-11-08T22:30:00.000Z");
  const ago = (hours: number, shiftMs = 0) =>
    DateTime.formatIso(DateTime.makeUnsafe(NOW - hours * 3_600_000 + shiftMs));
  const said = { body: "Done." };
  const pinned = (at: string) => ({ mine: { pinnedAt: at } });
  const muted = { mutedUntil: "9999-01-01T00:00:00.000Z" };
  const company = row("company", said, { kind: "team_group", teamId: "company" });
  const chief = row("chief", said, { agentId: "chief" });
  const old = (chatId: string) => row(chatId, said, { agentId: chatId });
  const aged = (chatId: string, hours: number, shiftMs = 0) =>
    row(chatId, said, { agentId: chatId, lastMessageAt: ago(hours, shiftMs) });
  const fold = (
    rows: ReadonlyArray<AvalonInboxRow>,
    options: Partial<Parameters<typeof avalonChatListFold>[1]> = {},
  ) => {
    const result = avalonChatListFold(list(rows), {
      mainAgentId: "chief" as never,
      now: NOW,
      ...options,
    });
    return {
      up: result.up.map((item) => item.chat.chatId),
      settled: result.settled.map((item) => item.chat.chatId),
    };
  };
  it("never folds away a chat holding a message that hasn't gone out", () => {
    const rows = [company, chief, old("sales"), old("books")];
    const options = { settleAfterHours: 0, unsent: new Set(["sales"]) } as const;
    expect(fold(rows, options)).toEqual({ up: ["company", "chief", "sales"], settled: ["books"] });
  });
  it("only finds conversations in the current company, even behind a closed fold", () => {
    const other = row("other", said, { agentId: "old" });
    const chats = list([
      row("preview", { body: "Finance" }),
      { ...other, chat: { ...other.chat, orgId: AvalonOrgId.make("elsewhere") } },
      chief,
      company,
      row("retired", said, { agentId: "old" }),
    ]);
    const held = avalonChatListFold(chats, { mainAgentId: null, now: NOW });
    expect(held.settled.map(({ chat }) => chat.chatId)).toContain("retired");
    expect(
      avalonChatListMatches(held, AvalonOrgId.make("org"), " FIN ").map(({ chat }) => chat.chatId),
    ).toEqual(["retired"]);
  });
  it.each([
    {
      name: "the company chat and the main agent's chat stay up; the rest settle",
      rows: [old("sales"), company, chief, old("books")],
      settleAfterHours: 0,
      up: ["company", "chief"],
      settled: ["sales", "books"],
    },
    {
      name: "without a company chat, the main agent's chat alone is up",
      rows: [old("sales"), chief],
      settleAfterHours: 0,
      up: ["chief"],
      settled: ["sales"],
    },
    {
      name: "with no main agent, the company chat alone is up",
      rows: [company, chief, old("sales")],
      mainAgentId: null,
      settleAfterHours: 0,
      up: ["company"],
      settled: ["chief", "sales"],
    },
    {
      name: "pinned chats come next, in the order they were pinned",
      rows: [
        row("later", said, { agentId: "a", ...pinned("2026-11-20T10:00:00.000Z") }),
        old("sales"),
        row("first", said, { agentId: "b", ...pinned("2026-11-19T10:00:00.000Z") }),
        chief,
      ],
      settleAfterHours: 0,
      up: ["chief", "first", "later"],
      settled: ["sales"],
    },
    {
      name: "a pin on the main agent's chat changes nothing",
      rows: [row("chief", said, { agentId: "chief", ...pinned("2026-11-19T10:00:00.000Z") })],
      settleAfterHours: 0,
      up: ["chief"],
      settled: [],
    },
    {
      name: "an unread chat comes up after the pins",
      rows: [chief, old("sales"), row("books", said, { agentId: "books", unread: 2 })],
      settleAfterHours: 0,
      up: ["chief", "books"],
      settled: ["sales"],
    },
    {
      name: "a chat waiting on the viewer comes up",
      rows: [chief, row("books", said, { agentId: "books", fold: "needsYou" }), old("sales")],
      settleAfterHours: 0,
      up: ["chief", "books"],
      settled: ["sales"],
    },
    {
      name: "a chat an agent is working in comes up",
      rows: [chief, old("sales"), row("books", said, { agentId: "books", working: true })],
      settleAfterHours: 0,
      up: ["chief", "books"],
      settled: ["sales"],
    },
    {
      name: "a muted chat with unread words still comes up",
      rows: [chief, row("books", said, { agentId: "books", unread: 1, mine: muted })],
      settleAfterHours: 0,
      up: ["chief", "books"],
      settled: [],
    },
    {
      name: "read again with nothing waiting, it settles",
      rows: [chief, row("books", said, { agentId: "books", mine: muted })],
      settleAfterHours: 0,
      up: ["chief"],
      settled: ["books"],
    },
    {
      name: "read again while the list is on screen, it stays up",
      rows: [chief, old("books"), old("sales")],
      keptUp: new Set(["books"]),
      settleAfterHours: 0,
      up: ["chief", "books"],
      settled: ["sales"],
    },
    {
      name: "with nobody settled, there is no fold",
      rows: [company, chief],
      settleAfterHours: 0,
      up: ["company", "chief"],
      settled: [],
    },
    {
      name: "a new teammate's one chat is up, not alone under the fold",
      rows: [old("welcome")],
      mainAgentId: null,
      settleAfterHours: 0,
      up: ["welcome"],
      settled: [],
    },
    {
      name: `with nothing up, the newest ${AVALON_CHATS_UP_AT_LEAST} come up and the rest settle`,
      rows: [old("a"), old("b"), old("c"), old("d")],
      settleAfterHours: 0,
      up: ["a", "b", "c"],
      settled: ["d"],
    },
    {
      name: "a read chat 1 hour old stays up with the 12-hour default, while 13 hours old settles",
      rows: [chief, aged("recent", 1), aged("older", 13)],
      up: ["chief", "recent"],
      settled: ["older"],
    },
    {
      name: "with Right away (0), even a 1-hour-old read chat settles at once",
      rows: [chief, aged("recent", 1)],
      settleAfterHours: 0,
      up: ["chief"],
      settled: ["recent"],
    },
    {
      name: "with 24 hours chosen, a 13-hour-old read chat stays up and a 25-hour-old one settles",
      rows: [chief, aged("mid", 13), aged("stale", 25)],
      settleAfterHours: 24,
      up: ["chief", "mid"],
      settled: ["stale"],
    },
    {
      name: "with 6 hours chosen, a 5-hour-old read chat stays up and a 7-hour-old one settles",
      rows: [chief, aged("fresh", 5), aged("stale", 7)],
      settleAfterHours: 6,
      up: ["chief", "fresh"],
      settled: ["stale"],
    },
    {
      name: "at the exact boundary a read chat settles, while 1 ms younger stays up",
      rows: [chief, aged("just-in", 12, 1), aged("at-edge", 12)],
      settleAfterHours: 12,
      up: ["chief", "just-in"],
      settled: ["at-edge"],
    },
    {
      name: "pinned, unread, needs-you and working chats stay up at any age",
      rows: [
        chief,
        row("pin", said, {
          agentId: "pin",
          lastMessageAt: ago(240),
          ...pinned("2026-11-01T00:00:00.000Z"),
        }),
        row("unread", said, { agentId: "unread", lastMessageAt: ago(240), unread: 1 }),
        row("needs", said, { agentId: "needs", lastMessageAt: ago(240), fold: "needsYou" }),
        row("work", said, { agentId: "work", lastMessageAt: ago(240), working: true }),
        aged("old-read", 240),
      ],
      settleAfterHours: 12,
      up: ["chief", "pin", "unread", "needs", "work"],
      settled: ["old-read"],
    },
    {
      name: "an empty chat with no messages settles under the 12-hour default",
      rows: [chief, row("empty", null, { agentId: "empty" })],
      up: ["chief"],
      settled: ["empty"],
    },
    {
      name: `with nothing up under the 12-hour default, the newest ${AVALON_CHATS_UP_AT_LEAST} still come up`,
      rows: [aged("a", 20), aged("b", 30), aged("c", 40), aged("d", 50)],
      up: ["a", "b", "c"],
      settled: ["d"],
    },
  ] as const)("$name", ({ rows, up, settled, ...options }) => {
    expect(fold(rows, options as never)).toEqual({ up, settled });
  });

  it("defaults settle-after hours to 12 and keeps any chosen value, including 0", () => {
    expect(avalonChatsSettleAfterHours(null)).toBe(12);
    expect(avalonChatsSettleAfterHours({})).toBe(12);
    expect(avalonChatsSettleAfterHours({ chatsSettleAfterHours: 0 })).toBe(0);
    expect(avalonChatsSettleAfterHours({ chatsSettleAfterHours: 6 })).toBe(6);
    expect(avalonChatsSettleAfterHours({ chatsSettleAfterHours: 24 })).toBe(24);
  });

  it("names the two rows that are always up, so neither offers a pin", () => {
    const result = avalonChatListFold(list([company, chief, old("sales")]), {
      mainAgentId: "chief" as never,
      now: NOW,
    });
    expect([...result.fixed]).toEqual(["company", "chief"]);
  });

  it("only adds to who stays up while the list is on screen", () => {
    const rows = list([chief, old("books")]);
    const kept: ReadonlySet<AvalonChatId> = new Set([AvalonChatId.make("chief")]);
    expect(avalonChatsKeptUp(kept, rows.slice(0, 1))).toBe(kept);
    expect([...avalonChatsKeptUp(kept, rows)]).toEqual(["chief", "books"]);
  });

  it("offers a pin only where the chat's details have the pin switch", () => {
    const group = row("group", said, { kind: "team_group", teamId: "sales" });
    const pair = row("pair", said, { kind: "team_group", teamId: "people:owner:zoya" });
    const pairChat = pair.chat as { members: ReadonlyArray<object> };
    pairChat.members = [
      member({ _tag: "person", personId: "owner" }),
      member({ _tag: "person", personId: "zoya" }),
    ];
    const rows = list([company, chief, group, old("sales-lead"), pair, old("old")]);
    const { fixed } = avalonChatListFold(rows, { mainAgentId: "chief" as never, now: NOW });
    expect(
      rows.map((item) => [item.chat.chatId, avalonChatListRowPinnable(item, fixed, directory.me)]),
    ).toEqual([
      ["company", false],
      ["chief", false],
      ["group", true],
      ["sales-lead", true],
      ["pair", false],
      ["old", false],
    ]);
  });

  it("says a pinned chat is pinned", () => {
    const [pinnedRow] = list([row("sales", said, pinned("2026-11-19T10:00:00.000Z"))]);
    expect(avalonChatListRowLabel(pinnedRow!, () => "9:30")).toMatch(/Pinned\.$/);
  });

  it("says the viewer's draft in place of the last line", () => {
    const [held] = list([row("sales", { body: "Good afternoon" })]);
    const label = avalonChatListRowLabel(held!, () => "9:30", "Draft: Send the proof");
    expect(label).toContain("Draft: Send the proof.");
    expect(label).not.toContain("Good afternoon");
  });

  it("keeps a read open task chat up while recent and settles done ones unless written to after", () => {
    const recentAt = "2026-11-20T11:55:00.000Z";
    const closedAt = "2026-11-20T11:30:00.000Z";
    const beforeCloseAt = "2026-11-20T11:00:00.000Z";
    const taskRef = (state: "open" | "done" | "dropped", closed: string | null = null) => ({
      key: "W-12",
      title: "Fix deploy",
      state,
      dueAt: null,
      dueAllDay: false,
      late: false,
      closedAt: closed,
    });
    const rows = [
      chief,
      row(
        "task-read-recent",
        { body: "Done", createdAt: recentAt },
        {
          kind: "team_group",
          lastMessageAt: recentAt,
          unread: 0,
          task: taskRef("open"),
        },
      ),
      row(
        "task-read-old",
        { body: "Earlier", createdAt: "2026-11-08T08:00:00.000Z" },
        {
          kind: "team_group",
          lastMessageAt: "2026-11-08T08:00:00.000Z",
          unread: 0,
          task: taskRef("open"),
        },
      ),
      row(
        "task-unread-open",
        { body: "Question?", createdAt: recentAt },
        {
          kind: "team_group",
          lastMessageAt: recentAt,
          unread: 1,
          task: taskRef("open"),
        },
      ),
      row(
        "task-read-pinned",
        { body: "Pinned", createdAt: recentAt },
        {
          kind: "team_group",
          lastMessageAt: recentAt,
          unread: 0,
          ...pinned("2026-11-20T10:00:00.000Z"),
          task: taskRef("open"),
        },
      ),
      row(
        "task-done-old-unread",
        { body: "Earlier", createdAt: beforeCloseAt },
        {
          kind: "team_group",
          lastMessageAt: beforeCloseAt,
          unread: 1,
          task: taskRef("done", closedAt),
        },
      ),
      row(
        "task-done-new-unread",
        { body: "Wait one more thing", createdAt: recentAt },
        {
          kind: "team_group",
          lastMessageAt: recentAt,
          unread: 1,
          task: taskRef("done", closedAt),
        },
      ),
      row(
        "task-done-pinned",
        { body: "Keep handy", createdAt: beforeCloseAt },
        {
          kind: "team_group",
          lastMessageAt: beforeCloseAt,
          unread: 0,
          ...pinned("2026-11-20T10:05:00.000Z"),
          task: taskRef("done", closedAt),
        },
      ),
    ];
    expect(fold(rows, { settleAfterHours: 12 })).toEqual({
      up: [
        "chief",
        "task-read-pinned",
        "task-done-pinned",
        "task-read-recent",
        "task-unread-open",
        "task-done-new-unread",
      ],
      settled: ["task-read-old", "task-done-old-unread"],
    });
  });
});

describe("avalonChatListRowMarksUnread", () => {
  it("offers Mark unread on a read chat with something in it, not an unread or empty one", () => {
    const row = (unread: number, fresh: boolean) =>
      ({ view: { unread }, fresh }) as unknown as Parameters<
        typeof avalonChatListRowMarksUnread
      >[0];
    expect(avalonChatListRowMarksUnread(row(0, false))).toBe(true);
    expect(avalonChatListRowMarksUnread(row(3, false))).toBe(false);
    expect(avalonChatListRowMarksUnread(row(0, true))).toBe(false);
  });
});

describe("avalonChatDraftLine", () => {
  it.each([
    {
      name: "the first written line",
      text: "\n  Send the proof Friday \nThen logos",
      files: [],
      line: "Send the proof Friday",
    },
    { name: "a photo with no words", text: "  ", files: ["image"], line: "Photo" },
    { name: "a file with no words", text: "", files: ["file"], line: "File" },
    { name: "several photos", text: "", files: ["image", "image"], line: "2 photos" },
    { name: "mixed files", text: "", files: ["image", "file"], line: "2 attachments" },
    { name: "nothing after a send or deletion", text: " \n ", files: [], line: null },
  ])("shows $name", ({ text, files, line }) => {
    expect(avalonChatDraftLine({ text, attachments: files.map((type) => ({ type })) })).toBe(line);
  });
});

describe("avalonChatListRowsByRecency", () => {
  it("keeps fixed and pinned chats first, then orders the rest strictly by latest activity", () => {
    const makeRow = (id: string, at: string, pinnedAt: string | null = null, needsYou = false) =>
      ({
        chat: { chatId: AvalonChatId.make(id), createdAt: at, lastMessageAt: at },
        pinnedAt,
        retired: false,
        needsYou,
      }) as unknown as Parameters<typeof avalonChatListRowsByRecency>[0][number];
    const fixed = new Set([AvalonChatId.make("chief")]);
    const rows = [
      makeRow("chief", "2026-11-20T08:00:00.000Z"),
      makeRow("pinned", "2026-11-20T07:00:00.000Z", "2026-11-20T07:05:00.000Z"),
      makeRow("older-waiting", "2026-11-20T09:00:00.000Z", null, true),
      makeRow("newest-plain", "2026-11-20T11:00:00.000Z", null, false),
      makeRow("middle-plain", "2026-11-20T10:00:00.000Z", null, false),
    ];
    expect(avalonChatListRowsByRecency(rows, fixed).map((one) => one.chat.chatId)).toEqual([
      "chief",
      "pinned",
      "newest-plain",
      "middle-plain",
      "older-waiting",
    ]);
  });
});

describe("avalonChatListSections", () => {
  it("separates Main desk, Active breakouts, Team & chats, and Settled without reclassifying human chats or company chat", () => {
    const now = Date.parse("2026-11-20T12:00:00.000Z");
    const recent = "2026-11-20T11:00:00.000Z";
    const old = "2026-11-18T08:00:00.000Z";
    const chief = row("chief", { body: "Morning." }, { agentId: "chief", lastMessageAt: old });
    const company = row(
      "company",
      { body: "Welcome." },
      { kind: "team_group", teamId: "company", lastMessageAt: old },
    );
    const taskBreakout = row(
      "task-1",
      { body: "Working on it." },
      {
        kind: "team_group",
        lastMessageAt: recent,
        task: {
          key: "W-1",
          title: "Ship invoice flow",
          state: "doing",
          dueAt: null,
          dueAllDay: false,
          late: false,
          closedAt: null,
        },
      },
    );
    const invoiceBreakout = row(
      "inv-1",
      { body: "Sent invoice." },
      { kind: "team_group", teamId: "invoice:rec-42", lastMessageAt: recent },
    );
    const recordBreakoutBase = row(
      "rec-1",
      { body: "Checked deal." },
      { kind: "team_group", lastMessageAt: recent },
    );
    const recordBreakout = {
      ...recordBreakoutBase,
      chat: {
        ...recordBreakoutBase.chat,
        recordRef: { recordId: "r-1", key: "D-4", title: "Acme renewal", kind: "entry" },
      },
    } as never;
    const humanDmBase = row(
      "dm-priya",
      { body: "Hey!" },
      { kind: "team_group", teamId: "people:dm-priya", lastMessageAt: recent },
    );
    const humanDm = {
      ...humanDmBase,
      chat: {
        ...humanDmBase.chat,
        members: [
          member({ _tag: "person", personId: "owner" }),
          member({ _tag: "person", personId: "priya" }),
        ],
      },
    } as never;
    const plainGroup = row(
      "group-ops",
      { body: "All set." },
      { kind: "team_group", lastMessageAt: recent },
    );
    const settledOld = row("old-agent", { body: "Done." }, { agentId: "lead", lastMessageAt: old });

    const listed = list([
      chief,
      company,
      taskBreakout,
      invoiceBreakout,
      recordBreakout,
      humanDm,
      plainGroup,
      settledOld,
    ]);
    const folded = avalonChatListFold(listed, {
      mainAgentId: "chief" as never,
      now,
      settleAfterHours: 12,
    });
    const sections = avalonChatListSections(folded, "chief" as never);

    expect(sections.mainDesk.map((one) => one.chat.chatId)).toEqual(["chief"]);
    expect(sections.activeBreakouts.map((one) => one.chat.chatId).toSorted()).toEqual([
      "inv-1",
      "rec-1",
      "task-1",
    ]);
    expect(sections.teamChats.map((one) => one.chat.chatId)).toEqual([
      "company",
      "dm-priya",
      "group-ops",
    ]);
    expect(sections.settled.map((one) => one.chat.chatId)).toEqual(["old-agent"]);
  });

  it("never puts a retired main agent's chat on the main desk", () => {
    const folded = avalonChatListFold(
      list([row("retired-chief", { body: "Bye." }, { agentId: "old" })]),
      { mainAgentId: "old" as never, now: Date.parse("2026-01-01T00:00:00.000Z") },
    );
    expect(folded.fixed.size).toBe(0);
    expect(avalonChatListSections(folded, "old" as never).mainDesk).toEqual([]);
  });
});

describe("avalonChatRowSlot", () => {
  const row = {
    retired: false,
    paused: false,
    working: true,
    needsYou: false,
    author: "Maya",
    preview: "Can you sign this off?",
    fresh: false,
  };

  it("says one thing, the most pressing first", () => {
    const failed = { failed: true, text: "Not sent" };
    const here = {
      undelivered: failed,
      draft: "Half a thought",
      stalledReason: "Quiet for 2 days",
    };
    expect(avalonChatRowSlot(row, here)).toEqual({ kind: "undelivered", ...failed });
    expect(avalonChatRowSlot(row, { ...here, undelivered: null }).kind).toBe("draft");
    expect(avalonChatRowSlot(row, { stalledReason: here.stalledReason }).kind).toBe("stalled");
    expect(avalonChatRowSlot(row, {}).kind).toBe("working");
  });

  it("keeps the asking words beside the Needs you pill, never a second status", () => {
    expect(
      avalonChatRowSlot({ ...row, needsYou: true }, { stalledReason: "Quiet for 2 days" }),
    ).toEqual({ kind: "preview", text: "Maya: Can you sign this off?" });
  });
});
