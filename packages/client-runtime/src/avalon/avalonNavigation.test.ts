import { describe, expect, it } from "@effect/vitest";
import { avalonAccessAllows, avalonRpcAccess, type AvalonHandoverThing } from "@t3tools/contracts";

import { avalonPlaceReach } from "./avalonJoin.ts";
import {
  AVALON_SETTINGS_SECTIONS,
  AVALON_SETTINGS_SECTION_TITLES,
  avalonDockBack,
  avalonDockSelection,
  avalonPhoneSettingsRows,
  avalonPhoneSettingsSections,
  avalonSettingsAddressed,
  avalonSettingsGroups,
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
  owner: { ownerLevel: true, reaches: null },
  coOwner: { ownerLevel: true, reaches: null },
  lead: {
    ownerLevel: false,
    reaches: avalonPlaceReach({ places: none }),
  },
  member: {
    ownerLevel: false,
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
  const menu = (input: Parameters<typeof avalonSettingsGroups>[0]) =>
    Object.fromEntries(avalonSettingsGroups(input).map((group) => [group.id, group.pages]));

  it("lists every page as its own entry, and for a teammate what is theirs or handed to them", () => {
    const you = ["profile", "devices", "notifications", "appearance"];
    expect(menu({ ...ROLES.owner, rules: true })).toEqual({
      you,
      company: ["company", "team", "connections"],
      agents: ["agents", "rules", "memory"],
      system: ["host", "guides"],
    });
    expect(menu(ROLES.member)).toEqual({
      you,
      company: ["connections"],
      system: ["guides"],
    });
    // Only a session that holds the app on this computer lists the computer's own pages.
    expect(menu({ ...ROLES.member, computer: true }).computer).toEqual([
      "providers",
      "access",
      "maintenance",
      "about",
      "usage",
    ]);
    expect(menu({ ...ROLES.member, agents: true, rules: true })).toEqual({
      you,
      company: ["connections"],
      agents: ["agents", "rules"],
      system: ["guides"],
    });
    expect(menu({ ...ROLES.member, company: true, team: true })).toEqual({
      you,
      company: ["company", "team", "connections"],
      system: ["host", "guides"],
    });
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

  it("keeps the legacy three-section phone helper consistent for callers and catalogs", () => {
    expect(AVALON_SETTINGS_SECTIONS).toEqual(["account", "teamAgents", "workspace"]);
    expect(Object.keys(AVALON_SETTINGS_SECTION_TITLES)).toEqual(AVALON_SETTINGS_SECTIONS);
    const sections = avalonPhoneSettingsSections(avalonPhoneSettingsRows(ROLES.owner));
    expect(sections.map((section) => section.id)).toEqual(AVALON_SETTINGS_SECTIONS);
  });

  it.each([
    // address, whose, the page it names, whether they may open it
    ["connections", ROLES.member, "connections", true],
    ["guides", ROLES.member, "guides", true],
    ["devices", ROLES.member, "devices", true],
    ["team", ROLES.coOwner, "team", true],
    ["team", ROLES.member, "team", false],
    ["host", ROLES.member, "host", false],
    ["memory", ROLES.member, "memory", false],
    // The standing rules, never Memory, whose menu entry once went by this name.
    ["rules", { ...ROLES.owner, rules: true }, "rules", true],
    ["rules", ROLES.member, "rules", false],
    // Addresses from when a page was a tab of a hub, and the app's own older ones.
    ["workspace", ROLES.owner, "company", true],
    ["workspace", { ...ROLES.member, rules: true }, "rules", true],
    ["workspace", ROLES.member, "company", false],
    ["activity", ROLES.owner, "host", true],
    ["check-ins", ROLES.member, "notifications", true],
    ["avalon-connections", ROLES.member, "connections", true],
    ["approvals", ROLES.owner, "profile", true],
    // Pages that are gone, and none at all.
    ["deals", ROLES.owner, "profile", true],
    ["constructor", ROLES.owner, "profile", true],
    [undefined, ROLES.owner, "profile", true],
  ] as const)(
    "the address %s names a page and says who may open it (%#)",
    (raw, role, page, held) => {
      expect(avalonSettingsAddressed(raw, avalonSettingsGroups(role))).toEqual({ page, held });
    },
  );
});
