import { describe, expect, it } from "@effect/vitest";
import { avalonAccessAllows, avalonRpcAccess, type AvalonHandoverThing } from "@t3tools/contracts";

import { avalonPlaceReach } from "./avalonJoin.ts";
import {
  avalonDockBack,
  avalonDockSelection,
  avalonPhoneSettingsRows,
  avalonSettingsGroups,
  avalonSettingsPageOf,
} from "./avalonNavigation.ts";

const none = { money: false, clients: false, docs: false };
// The company's sections with these switched off, as `avalon.access.me` sends them.
const sectionsOff = (...off: ReadonlyArray<string>) => ({
  rev: 3,
  sections: ["clients", "deals", "money", "invoices", "files"].map((id) => ({
    id,
    on: !off.includes(id),
  })),
});

// The seeded roles: the owner and a co-owner run the company; a lead leads a project, a label
// that opens no place; a member has Clients switched on.
const ROLES = {
  owner: { ownerLevel: true, computer: true, reaches: null },
  coOwner: { ownerLevel: true, computer: false, reaches: null },
  lead: {
    ownerLevel: false,
    computer: false,
    reaches: avalonPlaceReach({ places: none }),
  },
  member: {
    ownerLevel: false,
    computer: false,
    reaches: avalonPlaceReach({ places: { ...none, clients: true } }),
  },
} as const;

describe("avalonPlaceReach", () => {
  const reach = (places: Partial<typeof none>, off: ReadonlyArray<string>) =>
    avalonPlaceReach({
      places: { ...none, ...places },
      ...(off.length === 0 ? {} : { shell: sectionsOff(...off) }),
    });
  it.each([
    ["Zoya, Clients only, all on", { clients: true }, [], { money: false, clients: true }],
    ["Zoya, Clients off", { clients: true }, ["clients"], { money: false, clients: false }],
    [
      "Arjun, Money and Clients, Money off",
      { money: true, clients: true },
      ["money"],
      { money: false, clients: true },
    ],
    // Invoices and Deals hold no place of their own; Files can't be off.
    [
      "Zoya, Invoices and Deals off",
      { clients: true },
      ["invoices", "deals"],
      { money: false, clients: true },
    ],
  ] as const)("%s", (_, places, off, reaches) => {
    expect(reach(places, off)).toEqual(reaches);
  });
});

describe("avalonDockSelection", () => {
  const member = ["chats", "tasks"] as const;
  const withClients = ["chats", "tasks", "clients"] as const;
  it.each([
    // held, dock, known, shown, leave
    ["in a place the host took away: leave for Chats", "clients", member, true, "chats", true],
    ["in a place while it isn't known yet: stay", "clients", member, false, "chats", false],
    ["in a place still there: stay", "clients", withClients, true, "clients", false],
    ["elsewhere when a place is switched on: stay", "chats", withClients, true, "chats", false],
    ["elsewhere while unknown: stay", "tasks", member, false, "tasks", false],
    ["just opened: the first on the bar", null, ["tasks", "chats"], true, "tasks", false],
  ] as const)("%s", (_, held, tabs, known, shown, leave) => {
    expect(avalonDockSelection({ held, tabs, known })).toEqual({ shown, leave });
  });
});

describe("avalonDockBack", () => {
  it("goes from any other tab to the first, and leaves the app only from there", () => {
    expect(avalonDockBack("chats", ["tasks", "chats"])).toBe("tasks");
    expect(avalonDockBack("tasks", ["tasks", "chats"])).toBeNull();
  });
});

describe("avalonSettingsGroups", () => {
  const groups = (role: keyof typeof ROLES, notifications = false) =>
    avalonSettingsGroups({ ...ROLES[role], notifications });

  it("gives everyone You, the owner level Company, and This computer only where it opens", () => {
    expect(groups("owner").map((group) => group.id)).toEqual(["you", "company", "computer"]);
    expect(groups("coOwner").map((group) => group.id)).toEqual(["you", "company"]);
    expect(groups("lead").map((group) => group.id)).toEqual(["you", "company"]);
    expect(groups("member").map((group) => group.id)).toEqual(["you", "company"]);
    // A teammate's Company holds Connections, with only their own mailbox there.
    expect(groups("member")[1]?.pages).toEqual(["connections"]);
    expect(groups("member")[0]?.pages).toEqual(["profile", "appearance"]);
    expect(groups("member", true)[0]?.pages).toEqual(["profile", "appearance", "notifications"]);
    expect(groups("coOwner")[1]?.pages).toEqual([
      "team",
      "agents",
      "memory",
      "company",
      "connections",
      "host",
    ]);
    // Avalon's computer is the owner level's: a teammate never reaches it, even by its address.
    expect(avalonSettingsPageOf("host", groups("member"))).toBe("profile");
    // The standing rules are the owner's alone, beside Memory; anyone else's address for them
    // lands on their profile.
    const owner = avalonSettingsGroups({
      ...ROLES.owner,
      notifications: false,
      rules: true,
    });
    expect(owner[1]?.pages.slice(3, 5)).toEqual(["company", "rules"]);
    expect(avalonSettingsPageOf("rules", owner)).toBe("rules");
    expect(avalonSettingsPageOf("rules", groups("coOwner"))).toBe("profile");
    expect(avalonSettingsPageOf("rules", groups("member"))).toBe("profile");
    // Pages from before Spaces open the profile, for the owner too.
    for (const gone of ["deals", "sections"])
      expect(avalonSettingsPageOf(gone, owner)).toBe("profile");
  });

  it("keeps the phone's Settings to the day's rows: Company for the owner level, Connections for everyone", () => {
    // Sections and Deals are the owner level's, for their switches; Connections holds each person's
    // mailbox and mail rules in one place under Workspace, matching web.
    const owner = ["team", "agents", "memory", "company", "mailbox", "host", "stop"];
    expect(avalonPhoneSettingsRows(ROLES.owner)).toEqual({
      you: ["profile", "notifications", "appearance"],
      company: owner,
    });
    expect(avalonPhoneSettingsRows(ROLES.coOwner).company).toEqual(owner);
    // The standing rules row sits under Workspace, right after Company details.
    expect(avalonPhoneSettingsRows({ ...ROLES.owner, rules: true }).company.slice(3, 5)).toEqual([
      "company",
      "rules",
    ]);
    // AI accounts sit under Agents for an owner-level session that may manage sign-ins.
    expect(
      avalonPhoneSettingsRows({ ...ROLES.owner, aiAccounts: true }).company.slice(1, 3),
    ).toEqual(["agents", "aiAccounts"]);
    expect(avalonPhoneSettingsRows({ ...ROLES.member, aiAccounts: true }).company).toEqual([
      "mailbox",
    ]);
    // Clients on or off, a teammate's Workspace holds Connections (their own mailbox + mail rules).
    expect(avalonPhoneSettingsRows(ROLES.member).company).toEqual(["mailbox"]);
    expect(avalonPhoneSettingsRows(ROLES.lead).company).toEqual(["mailbox"]);
  });

  it("gives a teammate on the phone the Company rows of what an owner handed them", () => {
    // Each flag is the permission atom the phone reads, from the host's own access table.
    const rowsFor = (held: ReadonlyArray<AvalonHandoverThing>) => {
      const allows = (method: string) =>
        avalonAccessAllows(
          "member",
          avalonRpcAccess(method)!,
          held.map((thing) => ({ thing })),
        );
      return avalonPhoneSettingsRows({
        ownerLevel: false,
        team: allows("avalon.people.createInvite"),
        agents: allows("avalon.lead.create"),
        rules: allows("avalon.memory.saveRules"),
        company: allows("avalon.work.companyProfile"),
        aiAccounts: true,
      }).company;
    };
    expect(rowsFor([])).toEqual(["mailbox"]);
    expect(rowsFor(["books", "files"])).toEqual(["mailbox"]);
    expect(rowsFor(["people"])).toEqual(["team", "mailbox"]);
    expect(rowsFor(["agents"])).toEqual(["agents", "rules", "mailbox"]);
    expect(rowsFor(["company"])).toEqual(["company", "mailbox", "host", "stop"]);
    // Company connections are set up on the computer: the phone keeps the unified Connections row.
    expect(rowsFor(["connections"])).toEqual(["mailbox"]);
    expect(rowsFor(["people", "agents", "company", "connections"])).toEqual([
      "team",
      "agents",
      "company",
      "rules",
      "mailbox",
      "host",
      "stop",
    ]);
  });

  it("opens a Company address only for the owner level; anything else lands on the profile", () => {
    expect(avalonSettingsPageOf("connections", groups("coOwner"))).toBe("connections");
    // A teammate's Connections is theirs too: only their own mailbox is on it.
    expect(avalonSettingsPageOf("connections", groups("member"))).toBe("connections");
    expect(avalonSettingsPageOf("company", groups("member"))).toBe("profile");
    expect(avalonSettingsPageOf("recommendations", groups("owner"))).toBe("profile");
    expect(avalonSettingsPageOf("team", groups("lead"))).toBe("profile");
    expect(avalonSettingsPageOf("appearance", groups("member"))).toBe("appearance");
    expect(avalonSettingsPageOf("approvals", groups("owner"))).toBe("profile");
    expect(avalonSettingsPageOf("nonsense", groups("owner"))).toBe("profile");
    expect(avalonSettingsPageOf(undefined, groups("owner"))).toBe("profile");
  });
});
