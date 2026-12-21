import { describe, expect, it } from "@effect/vitest";
import {
  KinAccessMeResult,
  kinAccessAllows,
  kinRpcAccess,
  type KinHandoverThing,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { kinPlaceReach } from "./kinJoin.ts";
import {
  KIN_SETTINGS_PAGE_TITLES,
  kinDestinations,
  kinDockBack,
  kinDockSelection,
  kinDockShown,
  kinPhoneSettingsRows,
  kinPhoneSettingsSections,
  kinPlaceInPlace,
  kinPrimaryLayout,
  kinSettingsGroups,
  kinSettingsHubOf,
  kinSettingsMenuEntries,
  kinSettingsPageOf,
  kinSettingsSectionOf,
  kinSettingsSections,
} from "./kinNavigation.ts";
import { kinPlacesFromMe } from "./kinPlaces.ts";

const none = { money: false, clients: false, docs: false };
// The company's sections with these switched off, as `kin.access.me` sends them.
const sectionsOff = (...off: ReadonlyArray<string>) => ({
  rev: 3,
  sections: ["clients", "deals", "money", "invoices", "files"].map((id) => ({
    id,
    on: !off.includes(id),
  })),
});
const decodeMe = Schema.decodeSync(KinAccessMeResult);

// The seeded roles: the owner and a co-owner run the company; a lead leads a project, a label
// that opens no place; a member has Clients switched on.
const ROLES = {
  owner: { ownerLevel: true, computer: true, reaches: null },
  coOwner: { ownerLevel: true, computer: false, reaches: null },
  lead: {
    ownerLevel: false,
    computer: false,
    reaches: kinPlaceReach({ places: none }),
  },
  member: {
    ownerLevel: false,
    computer: false,
    reaches: kinPlaceReach({ places: { ...none, clients: true } }),
  },
} as const;

describe("kinDestinations", () => {
  it("gives each role the destinations it can open, in the dock's order", () => {
    const of = (role: keyof typeof ROLES) =>
      kinDestinations({ work: true, refused: none, ...ROLES[role] });
    expect(of("owner")).toEqual(["chats", "tasks", "money", "clients", "files"]);
    expect(of("coOwner")).toEqual(["chats", "tasks", "money", "clients", "files"]);
    expect(of("lead")).toEqual(["chats", "tasks", "files"]);
    expect(of("member")).toEqual(["chats", "tasks", "clients", "files"]);
  });

  it("drops a place the host refused, and everything but Chats without Work", () => {
    expect(
      kinDestinations({ work: true, refused: { ...none, money: true }, ...ROLES.member }),
    ).toEqual(["chats", "tasks", "clients", "files"]);
    expect(kinDestinations({ work: false, refused: none, ...ROLES.owner })).toEqual(["chats"]);
    // A member whose reach isn't known yet gets no place that may turn out refused.
    expect(
      kinDestinations({ work: true, refused: none, ownerLevel: false, reaches: null }),
    ).toEqual(["chats", "tasks", "files"]);
  });
});

describe("kinPlacesFromMe", () => {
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
    expect(kinPlacesFromMe({ me: held, ownerLevel, work: true })).toEqual({
      destinations: tabs,
      answered: held !== null,
    });
  });

  it("leaves an older host's places to their own streams, and drops all but Chats without Work", () => {
    expect(
      kinPlacesFromMe({ me: me("member", {}, undefined), ownerLevel: false, work: true }),
    ).toBe(null);
    const owner = me("owner", {}, { money: false, docs: false });
    expect(kinPlacesFromMe({ me: owner, ownerLevel: true, work: false })?.destinations).toEqual([
      "chats",
    ]);
  });
});

describe("kinPlaceReach", () => {
  const reach = (places: Partial<typeof none>, off: ReadonlyArray<string>) =>
    kinPlaceReach({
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

describe("kinDockShown", () => {
  const owner = ["chats", "tasks", "money", "clients", "files"] as const;
  it.each([
    // live answer, device's last dock, drawn, known
    ["live", owner, null, owner, true],
    ["live replaces an older cache", ["chats", "tasks"], owner, ["chats", "tasks"], true],
    ["cold start offline keeps the cached places", null, owner, owner, false],
    ["nothing known and nothing cached", null, null, ["chats"], false],
  ] as const)("%s", (_, live, cached, tabs, known) => {
    expect(kinDockShown({ live, cached })).toEqual({ tabs, known });
  });
});

describe("kinDockSelection", () => {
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
    expect(kinDockSelection({ held, tabs, known })).toEqual({ shown, leave });
  });
});

describe("kinDockBack", () => {
  it("goes from any other tab to Chats, and leaves the app only from Chats", () => {
    expect(kinDockBack("files")).toBe("chats");
    expect(kinDockBack("tasks")).toBe("chats");
    expect(kinDockBack("chats")).toBeNull();
  });
});

describe("kinPlaceInPlace", () => {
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
    expect(kinPlaceInPlace({ held, tabs, known })).toBe(shows);
  });
});

describe("kinSettingsGroups", () => {
  const groups = (role: keyof typeof ROLES, notifications = false) =>
    kinSettingsGroups({ ...ROLES[role], notifications });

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
    // Kin's computer is the owner level's: a teammate never reaches it, even by its address.
    expect(kinSettingsPageOf("host", groups("member"))).toBe("profile");
    // The standing rules are the owner's alone, beside Memory; anyone else's address for them
    // lands on their profile.
    const owner = kinSettingsGroups({
      ...ROLES.owner,
      notifications: false,
      rules: true,
    });
    expect(owner[1]?.pages.slice(4, 6)).toEqual(["company", "rules"]);
    expect(kinSettingsPageOf("rules", owner)).toBe("rules");
    expect(kinSettingsPageOf("rules", groups("coOwner"))).toBe("profile");
    expect(kinSettingsPageOf("rules", groups("member"))).toBe("profile");
    // A teammate with Clients on reads the deal stages, and nothing else of the company's.
    const member = kinSettingsGroups({
      ...ROLES.member,
      notifications: false,
      deals: true,
    });
    expect(member.map((group) => [group.id, group.pages])).toEqual([
      ["you", ["profile", "appearance"]],
      ["company", ["deals", "connections"]],
    ]);
    expect(kinSettingsPageOf("deals", member)).toBe("deals");
    expect(kinSettingsPageOf("deals", groups("member"))).toBe("profile");
  });

  it("lists seven pages at most, each holding the older pages as its tabs", () => {
    const owner = kinSettingsGroups({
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
      for (const page of hub.pages) expect(kinSettingsHubOf(page)).toBe(hub.id);
    // A hub's own address opens its first tab; a teammate's hub of one page is named for it.
    expect(kinSettingsPageOf("workspace", owner)).toBe("company");
    expect(kinSettingsPageOf("activity", owner)).toBe("host");
    const member = kinSettingsGroups({
      ...ROLES.member,
      notifications: false,
      deals: true,
    });
    expect(member[1]?.hubs.map((hub) => hub.title)).toEqual(["Prospects", "Connections"]);
    expect(kinSettingsPageOf("workspace", member)).toBe("deals");
    expect(kinSettingsPageOf("agents", member)).toBe("profile");
    const peopleHolder = kinSettingsGroups({
      ...ROLES.member,
      notifications: false,
      team: true,
    });
    expect(peopleHolder[1]?.pages).toContain("team");
    expect(kinSettingsPageOf("team", peopleHolder)).toBe("team");
    expect(kinSettingsPageOf("team", member)).toBe("profile");
    const delegated = kinSettingsGroups({
      ...ROLES.member,
      notifications: false,
      agents: true,
      rules: true,
    });
    // What agents remember stays with owners: no handover opens Memory.
    expect(delegated[1]?.pages).toEqual(["agents", "check-ins", "rules", "connections"]);
    expect(kinSettingsPageOf("team", delegated)).toBe("profile");
  });

  it("keeps the phone's Settings to the day's rows: Company for the owner level, Connections for everyone", () => {
    // Sections and Deals are the owner level's, for their switches; Connections holds each person's
    // mailbox and mail rules in one place under Workspace, matching web.
    const owner = ["team", "agents", "memory", "company", "mailbox", "host", "stop"];
    expect(kinPhoneSettingsRows(ROLES.owner)).toEqual({
      you: ["profile", "notifications", "appearance"],
      company: owner,
    });
    expect(kinPhoneSettingsRows(ROLES.coOwner).company).toEqual(owner);
    // The standing rules row sits under Workspace, right after Company details.
    expect(kinPhoneSettingsRows({ ...ROLES.owner, rules: true }).company.slice(3, 5)).toEqual([
      "company",
      "rules",
    ]);
    // AI accounts sit under Agents for an owner-level session that may manage sign-ins.
    expect(kinPhoneSettingsRows({ ...ROLES.owner, aiAccounts: true }).company.slice(1, 3)).toEqual([
      "agents",
      "aiAccounts",
    ]);
    expect(kinPhoneSettingsRows({ ...ROLES.member, aiAccounts: true }).company).toEqual([
      "mailbox",
    ]);
    // Clients on or off, a teammate's Workspace holds Connections (their own mailbox + mail rules).
    expect(kinPhoneSettingsRows(ROLES.member).company).toEqual(["mailbox"]);
    expect(kinPhoneSettingsRows(ROLES.lead).company).toEqual(["mailbox"]);
  });

  it("gives a teammate on the phone the Company rows of what an owner handed them", () => {
    // Each flag is the permission atom the phone reads, from the host's own access table.
    const rowsFor = (held: ReadonlyArray<KinHandoverThing>) => {
      const allows = (method: string) =>
        kinAccessAllows(
          "member",
          kinRpcAccess(method)!,
          held.map((thing) => ({ thing })),
        );
      return kinPhoneSettingsRows({
        ownerLevel: false,
        team: allows("kin.people.createInvite"),
        agents: allows("kin.lead.create"),
        rules: allows("kin.memory.saveRules"),
        company: allows("kin.work.companyProfile"),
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
    expect(kinSettingsPageOf("connections", groups("coOwner"))).toBe("connections");
    // A teammate's Connections is theirs too: only their own mailbox is on it.
    expect(kinSettingsPageOf("connections", groups("member"))).toBe("connections");
    expect(kinSettingsPageOf("company", groups("member"))).toBe("profile");
    expect(kinSettingsPageOf("recommendations", groups("owner"))).toBe("profile");
    expect(kinSettingsPageOf("team", groups("lead"))).toBe("profile");
    expect(kinSettingsPageOf("appearance", groups("member"))).toBe("appearance");
    expect(kinSettingsPageOf("approvals", groups("owner"))).toBe("profile");
    expect(kinSettingsPageOf("nonsense", groups("owner"))).toBe("profile");
    expect(kinSettingsPageOf(undefined, groups("owner"))).toBe("profile");
  });
});

describe("kinPrimaryLayout", () => {
  const advertised = [
    { id: "tasks", name: "Tasks" },
    { id: "money", name: "Ledger", customized: true as const },
    { id: "clients", name: "Clients" },
    { id: "prospects", name: "Prospects" },
  ];

  it("returns every available primary Space regardless of customized", () => {
    expect(kinPrimaryLayout(advertised, "tasks")).toEqual({ name: "Tasks", customized: false });
    expect(kinPrimaryLayout(advertised, "money")).toEqual({ name: "Ledger", customized: true });
    expect(kinPrimaryLayout(advertised, "clients")).toEqual({ name: "Clients", customized: false });
    expect(kinPrimaryLayout([{ id: "tasks", name: "My work", mine: true }], "tasks")).toEqual({
      name: "My work",
      customized: true,
    });
  });

  it("falls back to null for non-primary places, old hosts, archived Spaces, and project-only viewers", () => {
    expect(kinPrimaryLayout(advertised, "chats")).toBeNull();
    expect(kinPrimaryLayout(advertised, "files")).toBeNull();
    expect(kinPrimaryLayout([], "tasks")).toBeNull();
    expect(kinPrimaryLayout([{ id: "tasks", name: "Tasks", archived: true }], "tasks")).toBeNull();
    expect(kinPrimaryLayout(advertised, "clients", false)).toBeNull();
    expect(kinPrimaryLayout(advertised, "tasks", false)).toEqual({
      name: "Tasks",
      customized: false,
    });
  });
});

describe("Settings in three groups", () => {
  it("lists an owner's web hubs and phone rows under Account, Team & Agents, Workspace", () => {
    const groups = kinSettingsGroups({
      ownerLevel: true,
      computer: true,
      notifications: true,
      rules: true,
    });
    const web = kinSettingsSections(groups);
    expect(web.computer).toBe(true);
    expect(web.sections.map((one) => [one.id, one.items.map((hub) => hub.id)])).toEqual([
      ["account", ["profile", "notifications"]],
      ["teamAgents", ["team", "agents"]],
      ["workspace", ["workspace", "connections", "activity"]],
    ]);
    const phone = kinPhoneSettingsSections(kinPhoneSettingsRows({ ownerLevel: false }));
    expect(phone.map((one) => [one.id, one.items])).toEqual([
      ["account", ["profile", "notifications", "appearance"]],
      ["workspace", ["mailbox"]],
    ]);
    // Help & guides is always reachable for any signed-in viewer.
    expect(kinSettingsPageOf("guides", groups)).toBe("guides");
    expect(
      kinSettingsPageOf("guides", kinSettingsGroups({ ...ROLES.member, notifications: false })),
    ).toBe("guides");
    // A deep link to an old page still lands, with its group known.
    expect(kinSettingsSectionOf("memory")).toBe("teamAgents");
    expect(kinSettingsSectionOf("rules")).toBe("workspace");
    expect(kinSettingsSectionOf("host")).toBe("workspace");
    expect(KIN_SETTINGS_PAGE_TITLES.sections).toBe("Spaces");
    expect(KIN_SETTINGS_PAGE_TITLES.deals).toBe("Prospects");
    // Owners see Workspace tabs as Company details, Standing rules, Spaces (Prospects lives inside Spaces).
    expect(
      kinSettingsMenuEntries(groups).map((entry) => [entry.section, entry.id, entry.pages]),
    ).toEqual([
      ["account", "profile", ["profile", "notifications", "appearance"]],
      ["teamAgents", "team", ["team", "agents", "check-ins"]],
      ["teamAgents", "rules", ["memory"]],
      ["workspace", "workspace", ["company", "rules", "sections"]],
      ["workspace", "connections", ["connections"]],
      ["workspace", "activity", ["host"]],
    ]);
    // A teammate with only Prospects keeps Prospects directly reachable as a single-page entry.
    const dealsOnly = kinSettingsGroups({
      ...ROLES.member,
      notifications: false,
      deals: true,
    });
    expect(
      kinSettingsMenuEntries(dealsOnly).map((entry) => [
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
