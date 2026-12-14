import { describe, expect, it } from "vite-plus/test";
import {
  KIN_SPACE_SYMBOL,
  kinActiveReplaceTarget,
  kinAllSpacesAccessState,
  kinAllSpacesModel,
  kinBarChoiceSymbol,
  kinBarChoiceTitle,
  kinBarSpaceNeedsYou,
  kinBarSpaceTitle,
  kinDockBadges,
  kinDockIcons,
  kinDockNativeDraws,
  kinDockShownBadges,
  kinDockSymbol,
} from "./kinBar";

import {
  kinBarLayout,
  kinBarOrder,
  kinBarPersonalMutation,
} from "@t3tools/client-runtime/kin/kinBar";
import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import { mFallback } from "gt-react-native";
import {
  KIN_PROSPECTS_NAME,
  kinDockNativeTab,
  kinDockNativeTitles,
} from "./components/kinDockTitles";
import { KIN_SPACE_ICONS, type EnvironmentId } from "@t3tools/contracts";

import {
  kinBarDuringDraft,
  kinHomeEnded,
  kinHomeTabBody,
  kinMountedTabs,
  kinNewlyEnded,
  kinTabThemes,
} from "./kinHomeTabs";

describe("kinMountedTabs", () => {
  it("a visited tab stays mounted when another is opened", () => {
    const offered = ["chats", "tasks", "money"];
    const first = kinMountedTabs([], "chats", offered);
    const second = kinMountedTabs(first, "tasks", offered);
    expect(second).toEqual(["chats", "tasks"]);
    expect(kinMountedTabs(second, "chats", offered)).toBe(second);
  });

  it("a tab no longer offered is dropped", () => {
    expect(kinMountedTabs(["chats", "money", "tasks"], "tasks", ["chats", "tasks"])).toEqual([
      "chats",
      "tasks",
    ]);
  });

  it("an unvisited tab is not mounted", () => {
    expect(kinMountedTabs(["chats"], "files", ["chats", "tasks", "money", "files"])).toEqual([
      "chats",
      "files",
    ]);
  });
});

describe("kinHomeTabBody", () => {
  it.each([
    "chats",
    "tasks",
    "money",
    "clients",
    "files",
    "list:leads",
    "deals",
    "space:prospects",
  ])("%s says access ended and draws no company data once the host ends it", (tab) => {
    expect(kinHomeTabBody({ tab, accessEnded: true, work: true })).toEqual({ _tag: "accessEnded" });
  });

  it("opens primary Spaces when advertised, and falls back to places otherwise", () => {
    const open = (tab: string, space = false) =>
      kinHomeTabBody({ tab, space, accessEnded: false, work: true });
    expect(open("tasks", true)).toEqual({ _tag: "space", space: "tasks" });
    expect(open("money", true)).toEqual({ _tag: "space", space: "money" });
    expect(open("clients", true)).toEqual({ _tag: "space", space: "clients" });
    expect(open("tasks", false)).toEqual({ _tag: "place", place: "tasks", searchDeals: false });
    expect(open("clients", false)).toEqual({ _tag: "place", place: "clients", searchDeals: false });
    expect(open("files", true)).toEqual({ _tag: "place", place: "files", searchDeals: false });
    expect(open("deals")).toEqual({ _tag: "place", place: "clients", searchDeals: true });
    expect(open("list:leads")).toEqual({ _tag: "list", list: "leads" });
    expect(open("space:client-onboarding")).toEqual({ _tag: "space", space: "client-onboarding" });
    expect(open("chats")).toEqual({ _tag: "chats" });
  });

  it("never routes malformed or native-only IDs into Work, or opens it without a target", () => {
    for (const tab of ["space:", "space:bad_id", "list:space:deals", "list:builtin:deals"]) {
      expect(kinHomeTabBody({ tab, accessEnded: false, work: true })).toEqual({ _tag: "chats" });
    }
    for (const tab of ["deals", "space:prospects"]) {
      expect(kinHomeTabBody({ tab, accessEnded: false, work: false })).toEqual({ _tag: "chats" });
    }
  });
});

describe("kinNewlyEnded", () => {
  it("names only the access that ended since the last look, so each company is dropped once", () => {
    expect(kinNewlyEnded([], ["env-a"])).toEqual(["env-a"]);
    expect(kinNewlyEnded(["env-a"], ["env-a", "env-b"])).toEqual(["env-b"]);
    expect(kinNewlyEnded(["env-a", "env-b"], ["env-b"])).toEqual([]);
  });
});

describe("kinHomeEnded", () => {
  const a = "env-a" as EnvironmentId;
  const b = "env-b" as EnvironmentId;
  const on = (environmentId: EnvironmentId, connected: boolean): KinHost => ({
    _tag: "host",
    environmentId,
    connected,
    probe: { _tag: "pending" },
  });

  it("ends Home only for the company on screen, so another paired company stays usable", () => {
    expect(kinHomeEnded(on(b, true), [a], [a])).toBeNull();
    expect(kinHomeEnded(on(a, false), [a], [a])).toBe("teammate");
  });

  it("treats an owner's signed-out phone like a teammate's ended access", () => {
    expect(kinHomeEnded(on(a, false), [a], [])).toBe("owner");
  });

  it("never ends Home for a session the host did not reject", () => {
    expect(kinHomeEnded(on(a, false), [], [])).toBeNull();
    expect(kinHomeEnded(on(a, true), [], [])).toBeNull();
  });
});

describe("kinTabThemes", () => {
  it("draws a tab afresh when it comes back after the theme changed while it was hidden", () => {
    const filesShown = kinTabThemes(null, "files", "light");
    const chatsShown = kinTabThemes(filesShown, "chats", "light");
    const switched = kinTabThemes(chatsShown, "chats", "dark");
    expect(switched.fresh).toEqual({});
    const back = kinTabThemes(switched, "files", "dark");
    expect(back.fresh).toEqual({ files: 1 });
    expect(kinTabThemes(kinTabThemes(back, "chats", "dark"), "files", "dark").fresh).toEqual({
      files: 1,
    });
  });

  it("keeps the showing tab and tabs hidden through no switch as they are", () => {
    const first = kinTabThemes(null, "chats", "light");
    const switched = kinTabThemes(first, "chats", "dark");
    expect(switched.fresh).toEqual({});
    expect(kinTabThemes(switched, "chats", "dark")).toBe(switched);
    expect(kinTabThemes(kinTabThemes(switched, "tasks", "dark"), "chats", "dark").fresh).toEqual(
      {},
    );
  });
});

describe("the phone's bottom bar", () => {
  const layout = {
    destinations: ["chats", "tasks", "money", "clients", "files"],
    shell: {
      rev: 1,
      sections: [
        { id: "clients", name: "Patients", on: true },
        { id: "docs", on: true, dock: false },
        { id: "list:visits", on: true, dock: true },
      ],
    },
    spaces: [
      { id: "prospects", name: "New patients" },
      { id: "my-day", name: "Today" },
    ],
    lists: [{ list: "visits", name: "Visits" }],
    seesClients: true,
    bar: {
      team: { rev: 2, tabs: ["space:prospects", "list:visits", "deals"] },
      personal: { rev: 0, tabs: null },
    },
  } as const;
  it("uses the same company, custom and translated titles off the dock", () => {
    const { choices } = kinBarLayout(layout);
    const labels = { clients: "Clients", tasks: "Tâches", money: "Money" };
    expect(kinBarSpaceTitle(choices, "clients", labels)).toBe("Patients");
    expect(kinBarSpaceTitle(choices, "tasks", labels)).toBe("Tâches");
    expect(kinBarSpaceTitle(choices, "prospects", labels)).toBe("New patients");
    expect(kinBarSpaceTitle(choices, "my-day", labels)).toBe("Today");
    expect(kinBarSpaceTitle(choices, "unknown", labels)).toBeUndefined();
    const custom = kinBarLayout({
      ...layout,
      spaces: [{ id: "clients", name: "Care team", customized: true }],
    });
    expect(kinBarSpaceTitle(custom.choices, "clients", labels)).toBe("Care team");
  });
  it("keeps anchors, collapses legacy deals into Prospects when available, and distinguishes empty from reset", () => {
    const inherited = kinBarLayout(layout);
    expect(inherited.tabs).toEqual(["chats", "space:prospects", "list:visits", "files"]);
    expect(inherited.choices).toContainEqual({ id: "space:my-day", title: "Today", team: false });
    expect(inherited.choices).toContainEqual({ id: "clients", title: "Patients", team: true });
    expect(inherited.choices.some((choice) => choice.id === "deals")).toBe(false);
    const own = (tabs: readonly string[]) =>
      kinBarLayout({ ...layout, bar: { ...layout.bar, personal: { rev: 3, tabs } } });
    expect(own([]).tabs).toEqual(["chats", "files"]);
    expect(own(["deals", "tasks"]).tabs).toEqual(["chats", "space:prospects", "tasks", "files"]);
    expect(own(["deals", "space:prospects", "tasks"]).tabs).toEqual([
      "chats",
      "space:prospects",
      "tasks",
      "files",
    ]);
    expect(own(["space:my-day", "tasks"]).tabs).toEqual([
      "chats",
      "space:my-day",
      "tasks",
      "files",
    ]);
    expect(kinBarLayout({ ...layout, bar: undefined }).tabs).toEqual([
      "chats",
      "tasks",
      "money",
      "clients",
      "files",
    ]);
    // Without a Prospects space (old host or no prospects/deals yet), legacy deals stays available.
    const noProspects = kinBarLayout({
      ...layout,
      spaces: [{ id: "my-day", name: "Today" }],
      bar: { ...layout.bar, personal: { rev: 3, tabs: ["deals", "list:visits"] } },
    });
    expect(noProspects.tabs).toEqual(["chats", "deals", "list:visits", "files"]);
    expect(noProspects.choices).toContainEqual({ id: "deals", team: true });
  });
  it("names Deals as the Prospects it opens, in All spaces, on the bar and on the pushed page", () => {
    const labels = { ...kinDockNativeTitles(undefined), prospects: mFallback(KIN_PROSPECTS_NAME) };
    const titled = (input: Parameters<typeof kinBarLayout>[0]) => {
      const { choices } = kinBarLayout(input);
      const deals = choices.find((choice) => choice.id === "deals")!;
      return {
        listed: kinBarChoiceTitle(deals, labels, kinDockNativeTab("deals")),
        pushed: kinBarSpaceTitle(choices, "prospects", labels),
        opens: kinHomeTabBody({
          tab: "deals",
          work: true,
          accessEnded: false,
          space: deals.layout !== undefined,
        }),
      };
    };
    // No prospects yet, on a host with Spaces: Deals opens the starter Prospects.
    expect(titled({ ...layout, spaces: [{ id: "tasks", name: "Tasks" }] })).toEqual({
      listed: "Prospects",
      pushed: "Prospects",
      opens: { _tag: "space", space: "prospects" },
    });
    // A host without Spaces still opens Deals in Clients, under its own name.
    expect(titled({ ...layout, spaces: [] })).toEqual({
      listed: "Deals",
      pushed: undefined,
      opens: { _tag: "place", place: "clients", searchDeals: true },
    });
  });
  it("opens available primary Spaces regardless of customized and merges saved Space pins", () => {
    const input = {
      ...layout,
      spaces: [
        { id: "tasks", name: "Tasks" },
        { id: "money", name: "Ledger", customized: true },
        { id: "clients", name: "Clients" },
      ],
      bar: { ...layout.bar, personal: { rev: 1, tabs: ["space:money", "money", "space:tasks"] } },
    } as const;
    const shown = kinBarLayout(input);
    const body = (tab: string) =>
      kinHomeTabBody({
        tab,
        work: true,
        accessEnded: false,
        space: shown.choices.find((item) => item.id === tab)?.layout !== undefined,
      });
    expect(body("tasks")).toEqual({ _tag: "space", space: "tasks" });
    expect(body("money")).toEqual({ _tag: "space", space: "money" });
    expect(body("clients")).toEqual({ _tag: "space", space: "clients" });
    expect(shown.tabs).toEqual(["chats", "money", "tasks", "files"]);
    expect(shown.choices.map((item) => item.id)).toEqual([
      "tasks",
      "money",
      "clients",
      "deals",
      "list:visits",
    ]);
    expect(shown.choices.find((item) => item.id === "money")?.title).toBe("Ledger");
    expect(shown.choices.find((item) => item.id === "clients")?.title).toBe("Patients");
    expect(kinBarLayout({ ...input, destinations: ["chats", "tasks", "files"] }).tabs).toEqual([
      "chats",
      "tasks",
      "files",
    ]);
    // Old host (no Spaces advertised): primary places fall back to their full home.
    const oldHost = kinBarLayout({ ...input, spaces: [] });
    expect(
      kinHomeTabBody({
        tab: "tasks",
        work: true,
        accessEnded: false,
        space: oldHost.choices.find((item) => item.id === "tasks")?.layout !== undefined,
      }),
    ).toEqual({ _tag: "place", place: "tasks", searchDeals: false });
  });
  it("skips unavailable team and personal pins in All spaces and the editor until access returns", () => {
    for (const scope of ["team", "personal"]) {
      const bar = { ...layout.bar, [scope]: { rev: 2, tabs: ["money", "tasks", "clients"] } };
      const spaces = [{ id: "tasks", name: "Tasks" }];
      const shown = kinBarLayout({ ...layout, spaces, bar, seesClients: false, lists: [] });
      expect(shown.tabs).toEqual(["chats", "tasks", "files"]);
      expect(shown.choices.map(({ id }) => id)).toEqual(["tasks"]);
      expect(
        kinAllSpacesModel({
          choices: shown.choices.map((one) => ({ ...one, title: one.id })),
          spaces,
          tabs: shown.tabs,
        }).full,
      ).toBe(false);
      const granted = kinBarLayout({
        ...layout,
        spaces: [...spaces, { id: "money", name: "Money" }],
        bar,
        seesClients: false,
      });
      expect(granted.tabs).toEqual(["chats", "money", "tasks", "files"]);
    }
  });

  it("keeps a listed Projects Space when the company has no Clients destination", () => {
    const bar = kinBarLayout({
      ...layout,
      spaces: [{ id: "projects", name: "Delivery" }],
      destinations: ["chats", "tasks", "files"],
      seesClients: false,
    });
    expect(bar.choices.map((choice) => choice.id)).toContain("space:projects");
  });
  it("a project lead keeps project-only Clients fallback and does not inherit CRM spaces or private lists", () => {
    const lead = kinBarLayout({
      ...layout,
      spaces: [
        { id: "tasks", name: "Tasks" },
        { id: "clients", name: "Clients" },
        { id: "prospects", name: "New patients" },
        { id: "my-day", name: "Today" },
      ],
      seesClients: false,
      lists: [],
      destinations: ["chats", "tasks", "clients", "files"],
    });
    expect(lead.tabs).toEqual(["chats", "files"]);
    expect(lead.choices.map((choice) => choice.id)).toEqual(["tasks", "clients", "space:my-day"]);
    expect(lead.choices.find((choice) => choice.id === "tasks")?.layout).toBe("starter");
    expect(lead.choices.find((choice) => choice.id === "clients")?.layout).toBeUndefined();
    const leadWithProjects = kinBarLayout({
      ...layout,
      spaces: [
        { id: "tasks", name: "Tasks" },
        { id: "projects", name: "Projects" },
        { id: "clients", name: "Clients" },
        { id: "prospects", name: "New patients" },
        { id: "my-day", name: "Today" },
      ],
      seesClients: false,
      lists: [],
      destinations: ["chats", "tasks", "clients", "files"],
      bar: {
        team: { rev: 2, tabs: ["tasks", "clients", "space:projects"] },
        personal: { rev: 0, tabs: null },
      },
    });
    expect(leadWithProjects.choices.map((choice) => choice.id)).toEqual([
      "tasks",
      "space:projects",
      "space:my-day",
    ]);
    expect(leadWithProjects.defaults).toEqual(["tasks", "space:projects"]);
    expect(leadWithProjects.tabs).toEqual(["chats", "tasks", "space:projects", "files"]);
    expect(
      kinBarOrder(["space:clients", "space:projects", "tasks"], leadWithProjects.collapse),
    ).toEqual(["space:projects", "tasks"]);
    expect(
      kinBarLayout({
        ...layout,
        spaces: [
          { id: "tasks", name: "Tasks" },
          { id: "projects", name: "Projects" },
        ],
        seesClients: false,
        lists: [],
        destinations: ["chats", "tasks", "clients", "files"],
        bar: undefined,
      }).tabs,
    ).toEqual(["chats", "tasks", "space:projects", "files"]);
    const chat = kinBarLayout({ ...layout, destinations: ["chats"] });
    expect(chat.tabs).toEqual(["chats"]);
    expect(chat.choices).toEqual([]);
  });
  it("does not turn a disabled section or a renamed list into an extra tab", () => {
    const modified = kinBarLayout({
      ...layout,
      bar: {
        team: { rev: 2, tabs: ["tasks", "deals", "list:visits"] },
        personal: { rev: 0, tabs: null },
      },
      lists: [{ list: "visits", name: "Appointments" }],
      shell: { rev: 2, sections: [...layout.shell.sections, { id: "deals", on: false }] },
    });
    expect(modified.tabs).toEqual(["chats", "tasks", "list:visits", "files"]);
    expect(modified.choices).toContainEqual({
      id: "list:visits",
      title: "Appointments",
      team: true,
    });
  });
});

it("keeps a draft's Space through a team reorder until save, but never past lost access", () => {
  const tabs = ["chats", "money", "tasks", "clients", "files"] as const;
  const active = "space:prospects";
  const available = { [active]: "Prospects" };
  expect(kinBarDuringDraft(tabs, active, true, available)).toEqual([
    "chats",
    "money",
    "tasks",
    active,
    "files",
  ]);
  expect(kinBarDuringDraft(tabs, active, false, available)).toBe(tabs);
  expect(kinBarDuringDraft(tabs, active, true, {})).toBe(tabs);
});

describe("mobile All spaces model, icons, badges, and personal pinning", () => {
  it("maps every contract KinSpaceIcon and resolves built-in, custom, and non-space symbols", () => {
    for (const icon of KIN_SPACE_ICONS) {
      expect(KIN_SPACE_SYMBOL[icon]).toBeDefined();
    }
    expect(kinBarChoiceSymbol("tasks")).toBe(KIN_SPACE_SYMBOL.tasks);
    expect(kinBarChoiceSymbol("money")).toBe(KIN_SPACE_SYMBOL.money);
    expect(kinBarChoiceSymbol("clients")).toBe(KIN_SPACE_SYMBOL.clients);
    expect(kinBarChoiceSymbol("space:projects")).toBe(KIN_SPACE_SYMBOL.projects);
    expect(kinBarChoiceSymbol("space:prospects")).toBe(KIN_SPACE_SYMBOL.prospects);
    expect(kinBarChoiceSymbol("space:proof-studio", "stamp")).toBe(KIN_SPACE_SYMBOL.stamp);
    expect(kinBarChoiceSymbol("space:custom-desk")).toBe(KIN_SPACE_SYMBOL.layers);
    expect(kinBarChoiceSymbol("deals")).toBe(KIN_SPACE_SYMBOL.prospects);
    expect(kinBarChoiceSymbol("list:visits")).toBe("list.bullet");
  });

  it("builds one Spaces list in pin order with icons, needsYou badges, shared markers, and archived spaces", () => {
    const spaces = [
      { id: "tasks", name: "Tasks" },
      { id: "money", name: "Ledger", customized: true as const },
      { id: "clients", name: "Clients" },
      { id: "projects", name: "Projects" },
      { id: "prospects", name: "Prospects" },
      {
        id: "proof-studio",
        name: "Proof studio",
        icon: "stamp" as const,
        shared: true as const,
        needsYou: 2,
      },
      { id: "studio-desk", name: "Studio desk", icon: "wrench" as const },
      {
        id: "old-launch",
        name: "Old launch",
        icon: "flag" as const,
        shared: true as const,
        archived: true as const,
      },
    ];
    const layout = kinBarLayout({
      destinations: ["chats", "tasks", "money", "clients", "files"],
      shell: {
        rev: 1,
        sections: [
          { id: "clients", name: "Patients", on: true },
          { id: "list:visits", on: true, dock: false },
        ],
      },
      seesClients: true,
      spaces,
      lists: [{ list: "visits", name: "Visits" }],
      bar: {
        team: { rev: 1, tabs: ["tasks", "space:old-launch", "space:proof-studio", "money"] },
        personal: { rev: 0, tabs: null },
      },
    });
    expect(layout.tabs).toEqual(["chats", "tasks", "space:proof-studio", "money", "files"]);
    const resolvedChoices = layout.choices.map((choice) => ({
      ...choice,
      title: choice.title ?? choice.id,
    }));
    const model = kinAllSpacesModel({
      choices: resolvedChoices,
      spaces,
      tabs: layout.tabs,
      tasksNeedsYou: 3,
    });

    // One unified Spaces list: pinned Spaces first in bar order, then unpinned active Spaces.
    expect(model.spaces.map((row) => row.id)).toEqual([
      "tasks",
      "space:proof-studio",
      "money",
      "clients",
      "space:projects",
      "space:prospects",
      "space:studio-desk",
    ]);
    expect(model.spaces.map((row) => row.title)).toEqual([
      "tasks",
      "Proof studio",
      "Ledger",
      "Patients",
      "Projects",
      "Prospects",
      "Studio desk",
    ]);
    expect(model.spaces[0]).toMatchObject({
      id: "tasks",
      icon: "tasks",
      shared: false,
      needsYou: 3,
      badge: "3",
      pinned: true,
    });
    expect(model.spaces[1]).toMatchObject({
      id: "space:proof-studio",
      icon: "stamp",
      symbol: KIN_SPACE_SYMBOL.stamp,
      shared: true,
      needsYou: 2,
      badge: "2",
      pinned: true,
    });
    expect(model.spaces[6]).toMatchObject({
      id: "space:studio-desk",
      icon: "wrench",
      symbol: KIN_SPACE_SYMBOL.wrench,
      shared: false,
      needsYou: 0,
      badge: null,
      pinned: false,
    });
    expect(model.full).toBe(true);
    expect(model.other).toEqual([
      { id: "list:visits", title: "Visits", symbol: "list.bullet", pinned: false },
    ]);
    expect(model.archived).toEqual([
      {
        id: "old-launch",
        name: "Old launch",
        icon: "flag",
        symbol: KIN_SPACE_SYMBOL.flag,
        shared: true,
      },
    ]);
  });

  it("merges chats, tasks, and pinned Space needsYou counts for dock badges", () => {
    const spaceNeedsYou = kinBarSpaceNeedsYou([
      { id: "tasks", name: "Tasks", needsYou: 1 },
      { id: "proof-studio", name: "Proof studio", needsYou: 2 },
      { id: "busy-space", name: "Busy", needsYou: 120 },
      { id: "archived-space", name: "Archived", needsYou: 5, archived: true },
    ]);
    expect(spaceNeedsYou).toEqual({
      tasks: 1,
      "space:proof-studio": 2,
      "space:busy-space": 120,
    });
    expect(
      kinDockBadges({
        base: { chats: "4" },
        tasksNeedsYou: 3,
        spaceNeedsYou,
      }),
    ).toEqual({
      chats: "4",
      tasks: "4",
      "space:proof-studio": "2",
      "space:busy-space": "99+",
    });
    expect(
      kinDockBadges({
        base: undefined,
        tasksNeedsYou: null,
        spaceNeedsYou: {},
      }),
    ).toEqual({});
  });

  it("gives each dock tab its Space's chosen icon, and keeps a dock of built-ins on the native bar", () => {
    const icons = kinDockIcons([
      { id: "tasks", name: "Tasks", icon: "flag" },
      { id: "proof-studio", name: "Proof studio", icon: "stamp" },
      { id: "old-desk", name: "Old desk", icon: "heart", archived: true },
      { id: "plain-desk", name: "Plain desk" },
    ]);
    expect(icons).toEqual({ tasks: "flag", "space:proof-studio": "stamp" });
    expect(
      ["chats", "tasks", "space:proof-studio", "space:plain-desk", "deals", "files"].map((tab) =>
        kinDockSymbol(tab, icons),
      ),
    ).toEqual([
      "text.bubble",
      // A primary place keeps its own symbol, whatever its Space row says.
      KIN_SPACE_SYMBOL.tasks,
      KIN_SPACE_SYMBOL.stamp,
      KIN_SPACE_SYMBOL.layers,
      KIN_SPACE_SYMBOL.prospects,
      "doc.text",
    ]);
    expect(kinDockNativeDraws(["chats", "tasks", "money", "clients", "list:L-1", "files"])).toBe(
      true,
    );
    expect(kinDockNativeDraws(["chats", "tasks", "space:proof-studio", "files"])).toBe(false);
    expect(kinDockNativeDraws(["chats", "deals", "files"])).toBe(false);
  });

  it("draws a badge only on a tab the dock holds", () => {
    expect(
      kinDockShownBadges(["chats", "space:proof-studio", "files"], {
        chats: "4",
        tasks: "2",
        "space:proof-studio": "1",
        "space:unpinned": "7",
        files: "",
      }),
    ).toEqual(
      new Map([
        ["chats", "4"],
        ["space:proof-studio", "1"],
      ]),
    );
    expect(kinDockShownBadges(["chats"], undefined).size).toBe(0);
  });

  it("mutates personal bottom bar without changing team defaults, handles full bar and reset", () => {
    const teamOnlyBar = {
      team: { rev: 2, tabs: ["tasks", "money"] },
      personal: { rev: 0, tabs: null },
    } as const;
    // Pinning inherits team tabs in order and writes only to personal scope.
    expect(
      kinBarPersonalMutation({
        bar: teamOnlyBar,
        current: ["tasks", "money"],
        action: { kind: "toggle", tab: "space:proof-studio" },
      }),
    ).toEqual({
      kind: "save",
      scope: "personal",
      rev: 0,
      tabs: ["tasks", "money", "space:proof-studio"],
    });
    // Unpinning removes only the chosen tab on personal scope, including the last pinned tab.
    expect(
      kinBarPersonalMutation({
        bar: teamOnlyBar,
        current: ["tasks", "money"],
        action: { kind: "toggle", tab: "money" },
      }),
    ).toEqual({
      kind: "save",
      scope: "personal",
      rev: 0,
      tabs: ["tasks"],
    });
    expect(
      kinBarPersonalMutation({
        bar: teamOnlyBar,
        current: ["tasks"],
        action: { kind: "toggle", tab: "tasks" },
      }),
    ).toEqual({
      kind: "save",
      scope: "personal",
      rev: 0,
      tabs: [],
    });
    // Full bar requests replacement, then replaces in place preserving order.
    const fullBar = {
      team: { rev: 2, tabs: ["tasks", "money", "clients"] },
      personal: { rev: 1, tabs: null },
    } as const;
    expect(
      kinBarPersonalMutation({
        bar: fullBar,
        current: ["tasks", "money", "clients"],
        action: { kind: "toggle", tab: "space:proof-studio" },
      }),
    ).toEqual({
      kind: "full",
      current: ["tasks", "money", "clients"],
    });
    // A full bar still unpins: the pinned check comes before the full one.
    expect(
      kinBarPersonalMutation({
        bar: fullBar,
        current: ["tasks", "money", "clients"],
        action: { kind: "toggle", tab: "money" },
      }),
    ).toEqual({
      kind: "save",
      scope: "personal",
      rev: 1,
      tabs: ["tasks", "clients"],
    });
    expect(
      kinBarPersonalMutation({
        bar: fullBar,
        current: ["tasks", "money", "clients"],
        action: { kind: "replace", replace: "money", add: "space:proof-studio" },
      }),
    ).toEqual({
      kind: "save",
      scope: "personal",
      rev: 1,
      tabs: ["tasks", "space:proof-studio", "clients"],
    });
    // Reversible reset restores following team defaults.
    expect(
      kinBarPersonalMutation({
        bar: {
          team: { rev: 2, tabs: ["tasks", "money"] },
          personal: { rev: 4, tabs: ["tasks", "space:proof-studio"] },
        },
        current: ["tasks", "space:proof-studio"],
        action: { kind: "reset" },
      }),
    ).toEqual({
      kind: "save",
      scope: "personal",
      rev: 4,
      tabs: null,
    });
    // Older host without bar is a safe no-op.
    expect(
      kinBarPersonalMutation({
        bar: null,
        current: ["tasks"],
        action: { kind: "toggle", tab: "money" },
      }),
    ).toEqual({ kind: "noop" });
  });

  it("guards All spaces access and auto-closes stale full-bar sheets on live sync", () => {
    expect(kinAllSpacesAccessState({ answered: false, status: "loading", work: false })).toEqual({
      kind: "loading",
    });
    expect(kinAllSpacesAccessState({ answered: true, status: "unavailable", work: false })).toEqual(
      { kind: "unavailable" },
    );
    expect(kinAllSpacesAccessState({ answered: true, status: "unavailable", work: true })).toEqual({
      kind: "ready",
    });
    expect(kinAllSpacesAccessState({ answered: true, status: "ready", work: true })).toEqual({
      kind: "ready",
    });

    const target = { id: "space:proof-studio" as const, title: "Proof studio" };
    const choices = [{ id: "tasks" as const }, { id: "space:proof-studio" as const }];
    expect(kinActiveReplaceTarget({ target, canPin: true, choices, pinned: ["tasks"] })).toBe(
      target,
    );
    // Live sync pinned it elsewhere -> close replace sheet.
    expect(
      kinActiveReplaceTarget({
        target,
        canPin: true,
        choices,
        pinned: ["tasks", "space:proof-studio"],
      }),
    ).toBeNull();
    // Live sync archived or revoked it -> close replace sheet.
    expect(
      kinActiveReplaceTarget({
        target,
        canPin: true,
        choices: [{ id: "tasks" }],
        pinned: ["tasks"],
      }),
    ).toBeNull();
  });
});
