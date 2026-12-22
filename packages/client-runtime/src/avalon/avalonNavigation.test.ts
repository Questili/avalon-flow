import { describe, expect, it } from "@effect/vitest";
import {
  AvalonAccessMeResult,
  avalonAccessAllows,
  avalonRpcAccess,
  type AvalonHandoverThing,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { avalonPlaceReach } from "./avalonJoin.ts";
import {
  AVALON_SETTINGS_PAGE_TITLES,
  avalonDestinations,
  avalonDockBack,
  avalonDockSelection,
  avalonDockShown,
  avalonPhoneSettingsRows,
  avalonPhoneSettingsSections,
  avalonPlaceInPlace,
  avalonPrimaryLayout,
  avalonSettingsGroups,
  avalonSettingsHubOf,
  avalonSettingsMenuEntries,
  avalonSettingsPageOf,
  avalonSettingsSectionOf,
  avalonSettingsSections,
} from "./avalonNavigation.ts";
import { avalonPlacesFromMe } from "./avalonPlaces.ts";

const none = { money: false, clients: false, docs: false };
// The company's sections with these switched off, as `avalon.access.me` sends them.
const sectionsOff = (...off: ReadonlyArray<string>) => ({
  rev: 3,
  sections: ["clients", "deals", "money", "invoices", "files"].map((id) => ({
    id,
    on: !off.includes(id),
  })),
});
const decodeMe = Schema.decodeSync(AvalonAccessMeResult);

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

describe("avalonDestinations", () => {
  it("gives each role the destinations it can open, in the dock's order", () => {
    const of = (role: keyof typeof ROLES) =>
      avalonDestinations({ work: true, refused: none, ...ROLES[role] });
    expect(of("owner")).toEqual(["chats", "tasks", "money", "clients", "files"]);
    expect(of("coOwner")).toEqual(["chats", "tasks", "money", "clients", "files"]);
    expect(of("lead")).toEqual(["chats", "tasks", "files"]);
    expect(of("member")).toEqual(["chats", "tasks", "clients", "files"]);
  });

  it("drops a place the host refused, and everything but Chats without Work", () => {
    expect(
      avalonDestinations({ work: true, refused: { ...none, money: true }, ...ROLES.member }),
    ).toEqual(["chats", "tasks", "clients", "files"]);
    expect(avalonDestinations({ work: false, refused: none, ...ROLES.owner })).toEqual(["chats"]);
    // A member whose reach isn't known yet gets no place that may turn out refused.
    expect(
      avalonDestinations({ work: true, refused: none, ownerLevel: false, reaches: null }),
    ).toEqual(["chats", "tasks", "files"]);
  });
});

describe("avalonPlacesFromMe", () => {
  const me = (
    access: "owner" | "co_owner" | "member",
    places: Partial<typeof none>,
    refused: { readonly money: boolean; readonly docs: boolean } | undefined,
    leads: ReadonlyArray<string> = [],
    off: ReadonlyArray<string> = [],
  ) =>
    decodeMe({
      personId: "rhea",
      access,
      places: { ...none, ...places },
      leads: leads.map((key) => ({ recordId: key, key, title: "Invented project" })),
      ...(refused === undefined ? {} : { refused }),
      ...(off.length === 0 ? {} : { shell: sectionsOff(...off) }),
    });
  const all = ["chats", "tasks", "money", "clients", "files"];
  // Each role's tabs as the nav and the dock drew them from Work's and Money's streams.
  it.each([
    // role, me, owner level, tabs
    ["owner", me("owner", {}, { money: false, docs: false }), true, all],
    ["co-owner", me("co_owner", {}, { money: false, docs: false }), true, all],
    // An older host still names the projects they lead: it opens nothing here.
    [
      "lead",
      me("member", {}, { money: false, docs: false }, ["P-1"]),
      false,
      ["chats", "tasks", "files"],
    ],
    [
      "member with Clients",
      me("member", { clients: true }, { money: true, docs: true }),
      false,
      ["chats", "tasks", "clients", "files"],
    ],
    [
      "member with Money",
      me("member", { clients: true, money: true }, { money: false, docs: true }),
      false,
      ["chats", "tasks", "money", "clients", "files"],
    ],
    // A section the company turned off leaves everyone's places; Files, Tasks and Chats stay.
    [
      "owner, Clients off",
      me("owner", {}, { money: false, docs: false }, [], ["clients"]),
      true,
      ["chats", "tasks", "money", "files"],
    ],
    [
      "owner, Money off",
      me("owner", {}, { money: false, docs: false }, [], ["money", "invoices"]),
      true,
      ["chats", "tasks", "clients", "files"],
    ],
    // Invoices and quotes, and Deals, live inside places: no place leaves with them.
    [
      "owner, Invoices off",
      me("owner", {}, { money: false, docs: false }, [], ["invoices"]),
      true,
      all,
    ],
    ["owner, Deals off", me("owner", {}, { money: false, docs: false }, [], ["deals"]), true, all],
    [
      "co-owner, Clients and Money off",
      me("co_owner", {}, { money: false, docs: false }, [], ["clients", "money", "invoices"]),
      true,
      ["chats", "tasks", "files"],
    ],
    [
      "lead, Clients off",
      me("member", {}, { money: false, docs: false }, ["P-1"], ["clients"]),
      false,
      ["chats", "tasks", "files"],
    ],
    [
      "member with Clients only, Clients off",
      me("member", { clients: true }, { money: true, docs: true }, [], ["clients"]),
      false,
      ["chats", "tasks", "files"],
    ],
    [
      "member with Clients only, Money off",
      me("member", { clients: true }, { money: true, docs: true }, [], ["money"]),
      false,
      ["chats", "tasks", "clients", "files"],
    ],
    [
      "member with Money, Money off",
      me("member", { clients: true, money: true }, { money: false, docs: true }, [], ["money"]),
      false,
      ["chats", "tasks", "clients", "files"],
    ],
    ["the owner's own session before the host answers", null, true, all],
    ["a member before the host answers", null, false, ["chats", "tasks", "files"]],
  ] as const)("%s", (_, held, ownerLevel, tabs) => {
    expect(avalonPlacesFromMe({ me: held, ownerLevel, work: true })).toEqual({
      destinations: tabs,
      answered: held !== null,
    });
  });

  it("leaves an older host's places to their own streams, and drops all but Chats without Work", () => {
    expect(
      avalonPlacesFromMe({ me: me("member", {}, undefined), ownerLevel: false, work: true }),
    ).toBe(null);
    const owner = me("owner", {}, { money: false, docs: false });
    expect(avalonPlacesFromMe({ me: owner, ownerLevel: true, work: false })?.destinations).toEqual([
      "chats",
    ]);
  });
});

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

describe("avalonDockShown", () => {
  const owner = ["chats", "tasks", "money", "clients", "files"] as const;
  it.each([
    // live answer, device's last dock, drawn, known
    ["live", owner, null, owner, true],
    ["live replaces an older cache", ["chats", "tasks"], owner, ["chats", "tasks"], true],
    ["cold start offline keeps the cached places", null, owner, owner, false],
    ["nothing known and nothing cached", null, null, ["chats"], false],
  ] as const)("%s", (_, live, cached, tabs, known) => {
    expect(avalonDockShown({ live, cached })).toEqual({ tabs, known });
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
  ] as const)("%s", (_, held, tabs, known, shown, leave) => {
    expect(avalonDockSelection({ held, tabs, known })).toEqual({ shown, leave });
  });
});

describe("avalonDockBack", () => {
  it("goes from any other tab to Chats, and leaves the app only from Chats", () => {
    expect(avalonDockBack("files")).toBe("chats");
    expect(avalonDockBack("tasks")).toBe("chats");
    expect(avalonDockBack("chats")).toBeNull();
  });
});

describe("avalonPlaceInPlace", () => {
  const member = ["chats", "tasks"] as const;
  const withClients = ["chats", "tasks", "clients"] as const;
  // The web never navigates for the host: the open place follows it on its own address.
  it.each([
    // held, places, known, shows
    ["in place and refused: stay and say so", "clients", member, true, "refused"],
    ["refused, then granted: the same address shows it", "clients", withClients, true, "shown"],
    ["while it isn't known yet: stay, loading", "clients", member, false, "pending"],
    ["a place still there", "clients", withClients, false, "shown"],
  ] as const)("%s", (_, held, tabs, known, shows) => {
    expect(avalonPlaceInPlace({ held, tabs, known })).toBe(shows);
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
      "check-ins",
      "memory",
      "company",
      "sections",
      "deals",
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
    expect(owner[1]?.pages.slice(4, 6)).toEqual(["company", "rules"]);
    expect(avalonSettingsPageOf("rules", owner)).toBe("rules");
    expect(avalonSettingsPageOf("rules", groups("coOwner"))).toBe("profile");
    expect(avalonSettingsPageOf("rules", groups("member"))).toBe("profile");
    // A teammate with Clients on reads the deal stages, and nothing else of the company's.
    const member = avalonSettingsGroups({
      ...ROLES.member,
      notifications: false,
      deals: true,
    });
    expect(member.map((group) => [group.id, group.pages])).toEqual([
      ["you", ["profile", "appearance"]],
      ["company", ["deals", "connections"]],
    ]);
    expect(avalonSettingsPageOf("deals", member)).toBe("deals");
    expect(avalonSettingsPageOf("deals", groups("member"))).toBe("profile");
  });

  it("lists seven pages at most, each holding the older pages as its tabs", () => {
    const owner = avalonSettingsGroups({
      ...ROLES.owner,
      notifications: true,
      rules: true,
    });
    const hubs = owner.flatMap((group) => group.hubs);
    expect(hubs.map((hub) => [hub.id, hub.title, hub.pages])).toEqual([
      ["profile", "Profile", ["profile", "appearance"]],
      ["notifications", "Notifications", ["notifications"]],
      ["team", "Team", ["team"]],
      ["agents", "Agents & automation", ["agents", "check-ins", "memory"]],
      ["workspace", "Workspace", ["company", "rules", "sections", "deals"]],
      ["connections", "Connections", ["connections"]],
      ["activity", "Avalon Flow's computer", ["host"]],
    ]);
    // Every page any role reaches sits in exactly one hub, so its old address still opens.
    expect(owner.flatMap((group) => group.pages).toSorted()).toEqual(
      hubs.flatMap((hub) => hub.pages).toSorted(),
    );
    for (const hub of hubs)
      for (const page of hub.pages) expect(avalonSettingsHubOf(page)).toBe(hub.id);
    // A hub's own address opens its first tab; a teammate's hub of one page is named for it.
    expect(avalonSettingsPageOf("workspace", owner)).toBe("company");
    expect(avalonSettingsPageOf("activity", owner)).toBe("host");
    const member = avalonSettingsGroups({
      ...ROLES.member,
      notifications: false,
      deals: true,
    });
    expect(member[1]?.hubs.map((hub) => hub.title)).toEqual(["Prospects", "Connections"]);
    expect(avalonSettingsPageOf("workspace", member)).toBe("deals");
    expect(avalonSettingsPageOf("agents", member)).toBe("profile");
    const peopleHolder = avalonSettingsGroups({
      ...ROLES.member,
      notifications: false,
      team: true,
    });
    expect(peopleHolder[1]?.pages).toContain("team");
    expect(avalonSettingsPageOf("team", peopleHolder)).toBe("team");
    expect(avalonSettingsPageOf("team", member)).toBe("profile");
    const delegated = avalonSettingsGroups({
      ...ROLES.member,
      notifications: false,
      agents: true,
      rules: true,
    });
    // What agents remember stays with owners: no handover opens Memory.
    expect(delegated[1]?.pages).toEqual(["agents", "check-ins", "rules", "connections"]);
    expect(avalonSettingsPageOf("team", delegated)).toBe("profile");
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

describe("avalonPrimaryLayout", () => {
  const advertised = [
    { id: "tasks", name: "Tasks" },
    { id: "money", name: "Ledger", customized: true as const },
    { id: "clients", name: "Clients" },
    { id: "prospects", name: "Prospects" },
  ];

  it("returns every available primary Space regardless of customized", () => {
    expect(avalonPrimaryLayout(advertised, "tasks")).toEqual({ name: "Tasks", customized: false });
    expect(avalonPrimaryLayout(advertised, "money")).toEqual({ name: "Ledger", customized: true });
    expect(avalonPrimaryLayout(advertised, "clients")).toEqual({
      name: "Clients",
      customized: false,
    });
    expect(avalonPrimaryLayout([{ id: "tasks", name: "My work", mine: true }], "tasks")).toEqual({
      name: "My work",
      customized: true,
    });
  });

  it("falls back to null for non-primary places, old hosts, archived Spaces, and project-only viewers", () => {
    expect(avalonPrimaryLayout(advertised, "chats")).toBeNull();
    expect(avalonPrimaryLayout(advertised, "files")).toBeNull();
    expect(avalonPrimaryLayout([], "tasks")).toBeNull();
    expect(
      avalonPrimaryLayout([{ id: "tasks", name: "Tasks", archived: true }], "tasks"),
    ).toBeNull();
    expect(avalonPrimaryLayout(advertised, "clients", false)).toBeNull();
    expect(avalonPrimaryLayout(advertised, "tasks", false)).toEqual({
      name: "Tasks",
      customized: false,
    });
  });
});

describe("Settings in three groups", () => {
  it("lists an owner's web hubs and phone rows under Account, Team & Agents, Workspace", () => {
    const groups = avalonSettingsGroups({
      ownerLevel: true,
      computer: true,
      notifications: true,
      rules: true,
    });
    const web = avalonSettingsSections(groups);
    expect(web.computer).toBe(true);
    expect(web.sections.map((one) => [one.id, one.items.map((hub) => hub.id)])).toEqual([
      ["account", ["profile", "notifications"]],
      ["teamAgents", ["team", "agents"]],
      ["workspace", ["workspace", "connections", "activity"]],
    ]);
    const phone = avalonPhoneSettingsSections(avalonPhoneSettingsRows({ ownerLevel: false }));
    expect(phone.map((one) => [one.id, one.items])).toEqual([
      ["account", ["profile", "notifications", "appearance"]],
      ["workspace", ["mailbox"]],
    ]);
    // Help & guides is always reachable for any signed-in viewer.
    expect(avalonSettingsPageOf("guides", groups)).toBe("guides");
    expect(
      avalonSettingsPageOf(
        "guides",
        avalonSettingsGroups({ ...ROLES.member, notifications: false }),
      ),
    ).toBe("guides");
    // A deep link to an old page still lands, with its group known.
    expect(avalonSettingsSectionOf("memory")).toBe("teamAgents");
    expect(avalonSettingsSectionOf("rules")).toBe("workspace");
    expect(avalonSettingsSectionOf("host")).toBe("workspace");
    expect(AVALON_SETTINGS_PAGE_TITLES.sections).toBe("Spaces");
    expect(AVALON_SETTINGS_PAGE_TITLES.deals).toBe("Prospects");
    // Owners see Workspace tabs as Company details, Standing rules, Spaces (Prospects lives inside Spaces).
    expect(
      avalonSettingsMenuEntries(groups).map((entry) => [entry.section, entry.id, entry.pages]),
    ).toEqual([
      ["account", "profile", ["profile", "notifications", "appearance"]],
      ["teamAgents", "team", ["team", "agents", "check-ins"]],
      ["teamAgents", "rules", ["memory"]],
      ["workspace", "workspace", ["company", "rules", "sections"]],
      ["workspace", "connections", ["connections"]],
      ["workspace", "activity", ["host"]],
    ]);
    // A teammate with only Prospects keeps Prospects directly reachable as a single-page entry.
    const dealsOnly = avalonSettingsGroups({
      ...ROLES.member,
      notifications: false,
      deals: true,
    });
    expect(
      avalonSettingsMenuEntries(dealsOnly).map((entry) => [
        entry.id,
        entry.title,
        entry.singleOther,
        entry.pages,
      ]),
    ).toEqual([
      ["profile", "Profile", false, ["profile", "appearance"]],
      ["workspace", "Prospects", true, ["deals"]],
      ["connections", "Connections", false, ["connections"]],
    ]);
  });
});
