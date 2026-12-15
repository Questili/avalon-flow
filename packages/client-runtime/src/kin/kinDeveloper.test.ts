import {
  EnvironmentId,
  KinAgentId,
  KinChatId,
  KinMemberId,
  KinMessageId,
  KinOrgId,
  KinPersonId,
  KinWakeupId,
  ThreadId,
  type KinBlock,
  type KinPresence,
  type KinWhyEntry,
  type KinWhyHealthEntry,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_DEVELOPER_SECTION_COPY,
  KIN_DEVELOPER_SECTIONS,
  kinBlockRowView,
  kinDeveloperAtoms,
  kinDeveloperChatHints,
  kinDeveloperFeedView,
  kinDeveloperHint,
  kinDeveloperSection,
  kinDeveloperUnanswered,
  kinWhyHealthRowView,
  kinWhyRowView,
  kinWhySectionRows,
  kinWhyWords,
} from "./kinDeveloper.ts";

const agent = {
  _tag: "agent" as const,
  agentId: KinAgentId.make("growth"),
  memberId: KinMemberId.make("m-growth"),
  ownerPersonId: KinPersonId.make("owner"),
  threadId: ThreadId.make("thread"),
};
const person = {
  _tag: "human" as const,
  personId: KinPersonId.make("owner"),
  memberId: KinMemberId.make("m-owner"),
};
const idle = { working: false, connected: true };
const said = (id: string, author: typeof agent | typeof person) => ({
  messageId: KinMessageId.make(id),
  author,
});

describe("the developer panel's words", () => {
  it("names every section and reads back only a known one", () => {
    for (const section of KIN_DEVELOPER_SECTIONS) {
      expect(KIN_DEVELOPER_SECTION_COPY[section].label.length).toBeGreaterThan(0);
      expect(kinDeveloperSection(section)).toBe(section);
    }
    expect(kinDeveloperSection("who_can")).toBeNull();
    expect(kinDeveloperSection(null)).toBeNull();
  });

  it("explains a why code from the catalog, and shows an unknown one as itself", () => {
    expect(kinWhyWords("no_device")).toEqual({
      title: "No registered device",
      explanation: "There was no registered phone to send this push to.",
    });
    expect(kinWhyWords("later_code")).toEqual({ title: "later_code", explanation: null });
    expect(kinWhyWords("constructor")).toEqual({ title: "constructor", explanation: null });
  });

  it("splits the turns read into turns and messages that started none", () => {
    const row = (kind: KinWhyEntry["kind"], code: KinWhyEntry["code"]) =>
      ({ kind, code }) as KinWhyEntry;
    const rows = [
      row("turn", "no_reply"),
      row("message", "no_turn"),
      row("event", "queued"),
      row("turn", "reach_restricted"),
      row("turn", "person_turn_limit"),
    ];
    const codes = (section: "turns" | "messages") =>
      kinWhySectionRows(section, rows).map((one) => one.code);
    expect(codes("turns")).toEqual(["no_reply", "queued"]);
    expect(codes("messages")).toEqual(["no_turn", "reach_restricted", "person_turn_limit"]);
  });

  it("finds people's messages no agent answered before the next one", () => {
    expect([
      ...kinDeveloperUnanswered(
        [
          said("m-1", person),
          said("m-2", agent),
          said("m-3", person),
          said("m-4", person),
          said("m-5", agent),
          said("m-6", person),
        ],
        idle,
      ),
    ]).toEqual(["m-3", "m-6"]);
    expect(kinDeveloperUnanswered([said("m-1", agent)], idle).size).toBe(0);
  });

  it("leaves out the messages since the last reply while an agent is working on them", () => {
    const feed = [
      said("m-1", person),
      said("m-2", person),
      said("m-3", agent),
      said("m-4", person),
      said("m-5", person),
    ];
    expect([...kinDeveloperUnanswered(feed, { working: true, connected: true })]).toEqual(["m-1"]);
    expect([...kinDeveloperUnanswered(feed, idle)]).toEqual(["m-1", "m-4", "m-5"]);
  });

  it("marks no message while disconnected, when there is no working signal to trust", () => {
    const feed = [
      said("m-1", person),
      said("m-2", person),
      said("m-3", agent),
      said("m-4", person),
    ];
    expect(kinDeveloperUnanswered(feed, { working: false, connected: false }).size).toBe(0);
  });
});

describe("a chat's developer hints", () => {
  const wakeup = KinWakeupId.make("w-1");
  const reply = { ...said("m-2", agent), sourceWakeupId: wakeup };
  const feed = [said("m-1", person), reply, said("m-3", person)];
  const working = {
    agentId: KinAgentId.make("growth"),
    wakeupId: wakeup,
    state: "working",
  } as unknown as KinPresence;

  it("opens a finished reply's turn and an unanswered message", () => {
    const hints = kinDeveloperChatHints(feed, { presence: [], connected: true });
    expect(kinDeveloperHint(reply, hints)).toEqual({ wakeupId: wakeup, messageId: "m-2" });
    expect(kinDeveloperHint(feed[2]!, hints)).toEqual({ wakeupId: null, messageId: "m-3" });
    expect(kinDeveloperHint(feed[0]!, hints)).toBeNull();
  });

  it("offers neither on a turn still working, and no Why no reply while disconnected", () => {
    const busy = kinDeveloperChatHints(feed, { presence: [working], connected: true });
    expect(kinDeveloperHint(reply, busy)).toBeNull();
    expect(kinDeveloperHint(feed[2]!, busy)).toBeNull();
    const offline = kinDeveloperChatHints(feed, { presence: [], connected: false });
    expect(kinDeveloperHint(feed[2]!, offline)).toBeNull();
    expect(kinDeveloperHint(reply, offline)).toEqual({ wakeupId: wakeup, messageId: "m-2" });
  });
});

describe("the developer panel's reads", () => {
  const target = {
    environmentId: EnvironmentId.make("env-1"),
    orgId: KinOrgId.make("org-1"),
    connected: true,
    chatId: null,
  };
  const calls: Array<readonly [string, unknown]> = [];
  const family = (name: string) => (request: { readonly input: unknown }) => {
    calls.push([name, request.input]);
    return Atom.make(name);
  };
  const client = {
    whyChat: family("whyChat"),
    blocksRecent: family("blocksRecent"),
    blocksTop: family("blocksTop"),
    whyTurns: family("whyTurns"),
    whyPush: family("whyPush"),
    whyTriggers: family("whyTriggers"),
    whyHeld: family("whyHeld"),
    whyHealth: family("whyHealth"),
  } as unknown as Parameters<typeof kinDeveloperAtoms>[0];
  const read = (open: Parameters<typeof kinDeveloperAtoms>[2]) => {
    calls.length = 0;
    kinDeveloperAtoms(client, target, open, 3);
    return [...calls];
  };

  it("reads No turn narrowed on the server, and Turns whole", () => {
    expect(read({ section: "messages", focus: null })).toEqual([
      ["whyTurns", { orgId: "org-1", noTurn: true }],
    ]);
    expect(read({ section: "turns", focus: null })).toEqual([["whyTurns", { orgId: "org-1" }]]);
    expect(read({ section: "blocks", focus: null })).toEqual([
      ["blocksTop", { orgId: "org-1", days: 3 }],
    ]);
  });

  it("reads one reply's blocks wherever its turn went, and nothing with no chat named", () => {
    expect(read({ section: "chat", focus: null })).toEqual([]);
    const focus = {
      environmentId: target.environmentId,
      chatId: KinChatId.make("chat-1"),
      wakeupId: KinWakeupId.make("w-1"),
      messageId: null,
    };
    expect(read({ section: "chat", focus })).toEqual([
      ["whyChat", { orgId: "org-1", chatId: "chat-1", wakeupId: "w-1" }],
      ["blocksRecent", { orgId: "org-1", days: 7, wakeupId: "w-1" }],
    ]);
    // A focus on another server is not this one's to read.
    expect(
      read({ section: "chat", focus: { ...focus, environmentId: EnvironmentId.make("env-2") } }),
    ).toEqual([]);
  });
});

describe("a developer feed's honest lines", () => {
  const view = (
    read: ReadonlyArray<number>,
    hasNext: boolean,
    select?: (rows: ReadonlyArray<number>) => ReadonlyArray<number>,
  ) =>
    kinDeveloperFeedView({
      read,
      hasNext,
      empty: "Nothing.",
      ...(select === undefined ? {} : { select }),
    });
  const none = () => [];

  it("says none in the newest N and offers more when a capped read held none of this section", () => {
    const busy = Array.from({ length: 200 }, (_, index) => index);
    expect(view(busy, true, none)).toEqual({
      rows: [],
      quiet: "None in the newest 200 records read so far. Show more to look further back.",
      capped: false,
      showMore: true,
    });
    expect(view([], false).quiet).toBe("Nothing.");
  });

  it("stops at the cap it draws, with no Show more", () => {
    const many = Array.from({ length: 250 }, (_, index) => index);
    const capped = view(many, true);
    expect([capped.rows.length, capped.capped, capped.showMore]).toEqual([200, true, false]);
    expect(view([1, 2], true)).toMatchObject({ quiet: null, capped: false, showMore: true });
  });
});

describe("a developer row in words", () => {
  const at = DateTime.makeUnsafe("2026-12-01T09:00:00.000Z");
  it("says what a notification did and what is held with no set time", () => {
    const entry = {
      kind: "push",
      id: "p-1",
      code: "no_device",
      subject: null,
      platform: "ios",
      pushOutcome: "failed",
      httpStatus: 410,
      at,
      until: null,
      chatId: null,
      messageId: null,
      eventId: null,
      wakeupId: null,
      agentId: null,
      agentName: null,
      targetAgentId: null,
      targetAgentName: null,
      personId: null,
      personName: "Ana",
      attempts: 3,
      startedAt: null,
      endedAt: null,
    } as unknown as KinWhyEntry;
    const view = kinWhyRowView(entry, false);
    expect(view.push).toBe("Send refused · iOS · Gateway answered 410");
    expect(view.badge).toBeNull();
    expect(view.facts.map((fact) => fact.key)).toEqual(["at", "person", "attempts"]);
    expect(kinWhyRowView({ ...entry, kind: "held_post" }, true).until).toEqual({
      text: "No set time",
      muted: true,
    });
  });

  it("marks a full allowance and names a block's release", () => {
    const health = kinWhyHealthRowView({
      kind: "agent_units",
      id: "units",
      code: "allowance",
      used: 20,
      limit: 20,
      resetsAt: null,
      at: null,
      personId: null,
      personName: null,
      providerId: null,
    } as unknown as KinWhyHealthEntry);
    expect([health.figure, health.full, health.said]).toEqual(["20 of 20", true, null]);
    const mailHealth = kinWhyHealthRowView({
      kind: "mail_sender_checks",
      id: "outlook-1",
      code: "mail_sender_checks_unreadable",
      used: 10,
      limit: null,
      total: 10,
      mailbox: "accounts@ambermill.example (Outlook)",
      resetsAt: null,
      at: null,
      personId: null,
      personName: null,
      providerId: null,
    } as unknown as KinWhyHealthEntry);
    expect([mailHealth.figure, mailHealth.full, mailHealth.facts]).toEqual([
      "10 of 10 mails",
      false,
      [{ key: "mailbox", text: "accounts@ambermill.example (Outlook)" }],
    ]);
    const block = kinBlockRowView({
      seq: 1,
      at,
      rule: "hold.turn_hours",
      attempted: "turn",
      place: "owner",
      agent: null,
      person: null,
      wakeupId: KinWakeupId.make("w-9"),
    } as unknown as KinBlock);
    expect([block.line, block.release, block.turn]).toEqual([
      "a turn in the owner's own chat",
      { text: "No set time", muted: true },
      "Turn w-9",
    ]);
  });
});
