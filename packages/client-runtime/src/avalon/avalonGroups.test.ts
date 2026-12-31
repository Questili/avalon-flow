import {
  AVALON_PEOPLE_CHAT_TEAM_PREFIX,
  AvalonAgentId,
  AvalonChatError,
  AvalonMemberId,
  AvalonPersonId,
  type AvalonChatMembersResult,
} from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonApplyMention,
  avalonGroupAddWords,
  avalonGroupAutoName,
  avalonGroupChoices,
  avalonGroupChoicesFound,
  avalonGroupClears,
  avalonGroupDeletes,
  avalonGroupManaged,
  avalonGroupProblem,
  avalonGroupMemberViews,
  avalonGroupNameCheck,
  avalonMentionCandidates,
  avalonMentionQuery,
  avalonMentionSharedText,
  avalonMentionTargets,
  avalonSystemLineText,
  type AvalonMentionCandidate,
} from "./avalonGroups.ts";

const lead = (id: string, name: string): AvalonMentionCandidate => ({
  memberId: AvalonMemberId.make(`m-${id}`),
  agentId: AvalonAgentId.make(id),
  name,
});
const growth = lead("growth", "Growth");
const growthLead = lead("growth-lead", "Growth lead");
const tech = lead("tech", "Tech lead");
const leads = [growth, growthLead, tech];

describe("avalon group mentions", () => {
  it("offers the leads the typed @ could name", () => {
    const names = (text: string, cursor = text.length) =>
      avalonMentionQuery(text, cursor, leads)?.matches.map((match) => match.name) ?? null;
    expect(names("@")).toEqual(["Growth", "Growth lead", "Tech lead"]);
    expect(names("ask @te")).toEqual(["Tech lead"]);
    // A later word of a name finds it; a name typed in full has nothing left to offer.
    expect(names("@lead")).toEqual(["Growth lead", "Tech lead"]);
    expect(names("@Growth")).toEqual(["Growth lead"]);
    expect(names("@Growth l")).toEqual(["Growth lead"]);
    expect(names("@Tech lead")).toBeNull();
    // Not a mention: mid-word, past the name, on another line, or before the cursor's @.
    expect(names("mail me@te")).toBeNull();
    expect(names("@Tech lead what now")).toBeNull();
    expect(names("@te\nmore")).toBeNull();
    expect(names("@te and more", 3)).toEqual(["Tech lead"]);
    expect(avalonMentionQuery("@te", 3, [])).toBeNull();
  });

  it("puts the name in place of what was typed", () => {
    expect(avalonApplyMention("ask @te about it", 4, 7, "Tech lead")).toEqual({
      text: "ask @Tech lead about it",
      cursor: 15,
    });
    expect(avalonApplyMention("@", 0, 1, "Growth")).toEqual({ text: "@Growth ", cursor: 8 });
  });

  it("marks a retired agent in a group and stops offering its name", () => {
    const member = (id: string, name: string) => ({
      memberId: AvalonMemberId.make(`m-${id}`),
      principal: { _tag: "agent", agentId: AvalonAgentId.make(id) },
      role: "member",
      leftAt: null,
      displayName: name,
    });
    const group = {
      chat: { leadAgentId: AvalonAgentId.make("tech") },
      members: [member("tech", "Tech lead"), member("growth", "Growth")],
    } as unknown as AvalonChatMembersResult;
    const retired = new Set(["tech"]);
    expect(
      avalonGroupMemberViews(group, null, retired).map((view) => [view.name, view.detail]),
    ).toEqual([
      ["Tech lead", "Retired"],
      ["Growth", null],
    ]);
    expect(avalonMentionCandidates(group.members, retired).map((held) => held.name)).toEqual([
      "Growth",
    ]);
  });

  it("marks whoever holds a task chat's task or is kept in, and nobody on an older host or another chat", () => {
    const member = (principal: object, name: string) => ({
      memberId: AvalonMemberId.make(`m-${name}`),
      principal,
      role: "member",
      leftAt: null,
      displayName: name,
    });
    const members = [
      member({ _tag: "person", personId: "zoya" }, "Zoya"),
      member({ _tag: "person", personId: "arjun" }, "Arjun"),
      member({ _tag: "agent", agentId: "zoya" }, "Ops"),
    ];
    const holds = (task: object | undefined) =>
      avalonGroupMemberViews(
        { chat: { leadAgentId: null, task }, members } as unknown as AvalonChatMembersResult,
        null,
      ).map((view) => [view.name, view.holdsTask]);
    expect(holds({ key: "W-1", holder: { _tag: "person", personId: "zoya" } })).toEqual([
      ["Ops", false],
      ["Zoya", true],
      ["Arjun", false],
    ]);
    expect(holds({ key: "W-1", holder: { _tag: "agent", agentId: "zoya" } })).toEqual([
      ["Ops", true],
      ["Zoya", false],
      ["Arjun", false],
    ]);
    expect(holds({ key: "W-1" }).every(([, held]) => held === false)).toBe(true);
    expect(holds(undefined).every(([, held]) => held === false)).toBe(true);
    const kept = (keptIn: ReadonlyArray<string> | undefined) =>
      avalonGroupMemberViews(
        { chat: { leadAgentId: null }, members, keptIn } as unknown as AvalonChatMembersResult,
        null,
      ).map((view) => [view.name, view.keptIn]);
    expect(kept([members[1]!.memberId])).toEqual([
      ["Ops", false],
      ["Zoya", false],
      ["Arjun", true],
    ]);
    expect(kept(undefined).every(([, keptIn]) => keptIn === false)).toBe(true);
    // Whoever holds the group's `owner` role runs it; a teammate who made it is no company owner.
    const runs = avalonGroupMemberViews(
      {
        chat: { leadAgentId: null },
        members: [{ ...members[1]!, role: "owner" }],
      } as unknown as AvalonChatMembersResult,
      null,
    );
    expect(runs.map((view) => [view.name, view.detail])).toEqual([["Arjun", "Runs this group"]]);
    const visible = avalonGroupMemberViews(
      {
        chat: { leadAgentId: null },
        members: [{ ...members[1]!, role: "owner" }, members[0]],
      } as unknown as AvalonChatMembersResult,
      null,
      undefined,
      undefined,
      [
        {
          personId: AvalonPersonId.make("arjun"),
          displayName: "Arjun",
          handle: "arjun",
          access: "member",
        },
        {
          personId: AvalonPersonId.make("zoya"),
          displayName: "Zoya",
          handle: "zoya",
          access: "co_owner",
        },
      ],
    );
    expect(visible.map((view) => [view.name, view.detail])).toEqual([
      ["Arjun", "Teammate · Runs this group"],
      ["Zoya", "Owner"],
    ]);
  });

  it("holds back a name the host would refuse", () => {
    expect(avalonGroupNameCheck("  Launch  ")).toEqual({ ok: true, title: "Launch" });
    expect(avalonGroupNameCheck("   ").ok).toBe(false);
    expect(avalonGroupNameCheck("x".repeat(61)).ok).toBe(false);
  });
});

describe("avalonMentionTargets", () => {
  const person = (id: string, name: string, leftAt: string | null = null) => ({
    memberId: AvalonMemberId.make(`m-${id}`),
    principal: { _tag: "person", personId: AvalonPersonId.make(id) },
    role: "member",
    leftAt,
    displayName: name,
  });
  const agent = (id: string, name: string) => ({
    memberId: AvalonMemberId.make(`m-${id}`),
    principal: { _tag: "agent", agentId: AvalonAgentId.make(id) },
    role: "member",
    leftAt: null,
    displayName: name,
  });
  const members = [
    person("me", "Meera"),
    person("sam1", "Sam"),
    person("sam2", "Sam"),
    person("gone", "Gone", "2026-12-01T00:00:00.000Z"),
    agent("finance", "Finance"),
  ] as unknown as AvalonChatMembersResult["members"];
  const handles = new Map([
    ["sam1", "samlee"],
    ["sam2", "sampatel"],
  ]);

  it("offers people and agents in the group, never the viewer or someone who left", () => {
    const targets = avalonMentionTargets(members, { viewerPersonId: "me", handles });
    expect(targets.map((target) => [target.name, target.insert, target.names])).toEqual([
      ["Sam", "Sam", 2],
      ["Sam", "samlee", 1],
      ["Sam", "sampatel", 1],
      ["Finance", "Finance", 1],
    ]);
  });

  it("says a shared name names all of them, and finds each by handle", () => {
    const targets = avalonMentionTargets(members, { viewerPersonId: "me", handles });
    expect(avalonMentionSharedText(2)).toBe("Names both");
    expect(avalonMentionSharedText(3)).toBe("Names all 3");
    const typed = (text: string) =>
      avalonMentionQuery(text, text.length, targets)?.matches.map((match) => match.insert) ?? null;
    expect(typed("@sa")).toEqual(["Sam", "samlee", "sampatel"]);
    expect(typed("@samp")).toEqual(["sampatel"]);
    expect(typed("@sampatel")).toBeNull();
  });

  it("puts a shared name first in a long list, and finds a unique person by handle", () => {
    const crowd = [
      ...Array.from({ length: 28 }, (_, index) => person(`p${index}`, `Person ${index}`)),
      person("sam1", "Sam"),
      person("sam2", "Sam"),
    ] as unknown as AvalonChatMembersResult["members"];
    const crowdHandles = new Map([...handles, ["p3", "pthree"]]);
    const targets = avalonMentionTargets(crowd, { viewerPersonId: null, handles: crowdHandles });
    expect(targets).toHaveLength(31);
    expect(targets[0]).toMatchObject({ name: "Sam", names: 2 });
    const typed = (text: string) =>
      avalonMentionQuery(text, text.length, targets)?.matches.map((match) => match.insert) ?? null;
    expect(typed("@pthr")).toEqual(["Person 3"]);
    expect(typed("@pthree")).toBeNull();
  });

  it("offers a shared name only once when handles aren't known", () => {
    const targets = avalonMentionTargets(members, { viewerPersonId: "me" });
    expect(targets.map((target) => target.insert)).toEqual(["Sam", "Finance"]);
  });
});

describe("avalonGroupManaged", () => {
  const person = (id: string, role: "owner" | "member", leftAt: string | null = null) => ({
    memberId: AvalonMemberId.make(`m-${id}`),
    principal: { _tag: "person" as const, personId: AvalonPersonId.make(id) },
    role,
    leftAt,
  });
  const group = (
    chat: { readonly kind: string; readonly teamId: string | null },
    canManage: boolean | undefined,
  ) =>
    ({
      chat,
      canManage,
      members: [person("ana", "owner"), person("cole", "member"), person("tess", "member")],
    }) as unknown as AvalonChatMembersResult;
  const company = group({ kind: "team_group", teamId: null }, true);
  const managed = (of: AvalonChatMembersResult, personId: string, ownerLevel: boolean): boolean =>
    avalonGroupManaged(of, { personId, ownerLevel });

  it("offers the owner and a co-owner in the group what the host allows them", () => {
    expect(managed(company, "ana", true)).toBe(true);
    expect(managed(company, "cole", true)).toBe(true);
  });

  it("offers a teammate who runs a group what the host allows them", () => {
    expect(managed(company, "tess", false)).toBe(true);
  });

  it("offers Clear only where the host says, and on an older host to whoever runs it", () => {
    const taken = { ...company, canClear: false } as AvalonChatMembersResult;
    expect(managed(taken, "tess", false)).toBe(true);
    expect(avalonGroupClears(taken, { personId: "tess", ownerLevel: false })).toBe(false);
    expect(avalonGroupClears(company, { personId: "ana", ownerLevel: true })).toBe(true);
    const refused = group({ kind: "team_group", teamId: null }, false);
    expect(avalonGroupClears(refused, { personId: "tess", ownerLevel: false })).toBe(false);
  });

  it("offers Delete only where the host says, and on an older host to whoever runs it", () => {
    const held = { ...company, canDelete: false } as AvalonChatMembersResult;
    expect(avalonGroupDeletes(held, { personId: "tess", ownerLevel: false })).toBe(false);
    expect(avalonGroupDeletes(company, { personId: "tess", ownerLevel: false })).toBe(true);
  });

  it("offers nothing to a co-owner outside the group, or anyone the host refuses", () => {
    expect(managed(company, "nell", true)).toBe(false);
    expect(managed(group({ kind: "team_group", teamId: null }, false), "tess", false)).toBe(false);
    expect(managed(group({ kind: "team_group", teamId: null }, false), "cole", true)).toBe(false);
    const left = {
      ...company,
      members: [person("ana", "owner"), person("cole", "member", "2026-12-01T00:00:00.000Z")],
    } as unknown as AvalonChatMembersResult;
    expect(managed(left, "cole", true)).toBe(false);
    expect(avalonGroupManaged(company, { personId: null, ownerLevel: true })).toBe(false);
  });

  it("never offers changes in a direct or two-person chat", () => {
    expect(managed(group({ kind: "direct", teamId: null }, true), "ana", true)).toBe(false);
    const pair = group({ kind: "team_group", teamId: `${AVALON_PEOPLE_CHAT_TEAM_PREFIX}x` }, true);
    expect(managed(pair, "ana", true)).toBe(false);
  });

  it("falls back to the group's maker on a host that doesn't say", () => {
    const older = group({ kind: "team_group", teamId: null }, undefined);
    expect(managed(older, "ana", true)).toBe(true);
    expect(managed(older, "cole", true)).toBe(false);
    // An older host let only an owner-level maker change a group.
    expect(managed(older, "ana", false)).toBe(false);
  });

  it("says a refusal in the host's words", () => {
    const refused = new AvalonChatError({
      reason: "not_allowed",
      message: "Only an owner can change this group.",
    });
    expect(avalonGroupProblem(refused, "rename this group")).toBe(
      "Only an owner can change this group.",
    );
  });
});

describe("avalonSystemLineText", () => {
  it("says who now manages the group in the reader's words, and any other line as stored", () => {
    const said: Array<string> = [];
    const resolve = (message: string) => {
      said.push(message);
      return "Priya gère maintenant ce groupe.";
    };
    expect(
      avalonSystemLineText(
        { message: { groupManager: { name: "Priya" } }, text: "Priya now manages this group." },
        resolve as never,
      ),
    ).toBe("Priya gère maintenant ce groupe.");
    expect(said).toHaveLength(1);
    expect(avalonSystemLineText({ message: { groupManager: { name: "Priya" } }, text: "x" })).toBe(
      "Priya now manages this group.",
    );
    expect(avalonSystemLineText({ message: {}, text: "Sam left the group." })).toBe(
      "Sam left the group.",
    );
  });

  it("says what a teammate's agent asked the owners for, from the stored kind, not the text", () => {
    const line = (what: "payment" | "email" | "calendar" | "delete" | "access" | "action") =>
      avalonSystemLineText({
        message: {
          askRef: {
            widgetId: "w",
            ownerLevel: true,
            asked: { agent: "Finance", what },
          },
        } as never,
        text: "Finance asked the owners to approve an email.",
      });
    expect(line("payment")).toBe("Finance asked the owners to confirm a payment.");
    expect(line("email")).toBe("Finance asked the owners to approve an email.");
    expect(line("calendar")).toBe("Finance asked the owners to confirm a calendar change.");
    expect(line("delete")).toBe("Finance asked the owners to confirm a delete.");
    expect(line("access")).toBe("Finance asked the owners to confirm an access change.");
    expect(line("action")).toBe("Finance asked the owners to confirm an action.");
  });
});

describe("the group form's one list", () => {
  const person = (id: string, displayName: string, handle = id) => ({
    personId: AvalonPersonId.make(id),
    displayName,
    handle,
  });
  const agent = (id: string, name: string, domain: string) => ({
    agentId: AvalonAgentId.make(id),
    name,
    domain,
  });
  const directory = {
    people: [
      person("rhea", "Rhea Kapoor"),
      person("zoya", "Zoya Sheikh"),
      person("dev", "Dev Malhotra", "dev-m"),
      person("dev2", "Dev Malhotra", "dev-two"),
      person("anu", "Anu Bose"),
      person("gone", "Gone Person"),
      person("kept", "Kept Apart"),
    ],
    joined: ["rhea", "zoya", "dev", "dev2", "kept"].map((id) => AvalonPersonId.make(id)),
    apart: [AvalonPersonId.make("kept")],
  };
  const list = (group: unknown = null) =>
    avalonGroupChoices({
      leads: {
        leads: [
          agent("fin", "Finance", "finance"),
          agent("maya", "Maya", "growth"),
          { ...agent("old", "Old agent", "ops"), retired: { at: "2026-01-01" } },
        ],
        messageable: [],
      } as never,
      people: directory as never,
      invited: [AvalonPersonId.make("anu")],
      me: new Set(["rhea"]),
      group: group as never,
    });
  const rows = (group?: unknown) => list(group).map((one) => [one.name, one.line, one.waiting]);

  it("lists teammates and agents together, tells namesakes apart, and keeps who hasn't joined last", () => {
    expect(rows()).toEqual([
      ["Dev Malhotra", "@dev-m", false],
      ["Dev Malhotra", "@dev-two", false],
      ["Finance", "Agent", false],
      ["Maya", "Agent", false],
      ["Zoya Sheikh", null, false],
      ["Anu Bose", "Invited, hasn't joined yet", true],
    ]);
  });

  it("leaves out who is in the group, and offers an invoice's chat only its readers", () => {
    const members = [
      { leftAt: null, principal: { _tag: "agent", agentId: "fin" } },
      { leftAt: "2026-01-01", principal: { _tag: "person", personId: "zoya" } },
      { leftAt: null, principal: { _tag: "person", personId: "dev" } },
    ];
    expect(rows({ members }).map(([name]) => name)).toEqual([
      "Dev Malhotra",
      "Maya",
      "Zoya Sheikh",
      "Anu Bose",
    ]);
    expect(rows({ members, invoiceReaders: ["zoya", "dev"] }).map(([name]) => name)).toEqual([
      "Zoya Sheikh",
    ]);
  });

  it("finds by name, handle, an agent's area, and the word agent", () => {
    const found = (query: string) => avalonGroupChoicesFound(list(), query).map((one) => one.name);
    expect(found("  ")).toHaveLength(6);
    expect(found("sheikh zo")).toEqual(["Zoya Sheikh"]);
    expect(found("dev-two")).toEqual(["Dev Malhotra"]);
    expect(found("growth")).toEqual(["Maya"]);
    expect(found("AGENT")).toEqual(["Finance", "Maya"]);
    expect(found("nobody")).toEqual([]);
  });

  it("names a group after who is in it, within the host's limit", () => {
    const pick = (...names: Array<string>) =>
      names.map((name) => list().find((one) => one.name === name)!);
    expect(avalonGroupAutoName([], "Rhea Kapoor")).toBe("");
    expect(avalonGroupAutoName(pick("Zoya Sheikh", "Finance"), "Rhea Kapoor")).toBe(
      "Zoya, Finance, Rhea",
    );
    // A first name two share says nobody; a title isn't a first name.
    expect(avalonGroupAutoName(pick("Dev Malhotra"), "Dev Rao")).toBe("Dev Malhotra, Dev Rao");
    expect(avalonGroupAutoName(pick("Finance"), "Dr. Rao")).toBe("Finance, Dr. Rao");
    const many = Array.from({ length: 30 }, (_, at) => ({
      ...pick("Zoya Sheikh")[0]!,
      name: `Member${at} Lastname`,
    }));
    const long = avalonGroupAutoName(many, "Rhea Kapoor");
    expect(long).toBe("Member0, Member1, Member2, Member3, Member4, Member5 +25");
    const one = avalonGroupAutoName([{ ...many[0]!, name: "x".repeat(80) }], "Rhea");
    expect(avalonGroupNameCheck(one)).toEqual({ ok: true, title: `${"x".repeat(50)}… +1` });
  });

  it("says one consequence of adding: the task's where there is one", () => {
    const words = (group: unknown) => avalonGroupAddWords(group as never);
    expect(words({ chat: {} })).toMatchObject({
      title: "Add to group",
      line: "They see only messages sent after they join.",
    });
    // On, the switch changes the words only where the host has earlier messages to show.
    expect(avalonGroupAddWords({ chat: {} } as never, undefined, true).line).toBe(
      "They see only messages sent after they join.",
    );
    expect(
      avalonGroupAddWords({ chat: {}, canShowEarlier: true } as never, undefined, true).line,
    ).toMatch(/^They also see earlier messages/);
    expect(words({ chat: { task: { title: "Order form" } } }).line).toBe(
      "Anyone you add is put on Order form too.",
    );
    expect(words({ chat: {}, invoiceReaders: [] })).toMatchObject({
      title: "Invite invoice readers",
      empty: "No other invoice readers to invite.",
    });
  });
});
