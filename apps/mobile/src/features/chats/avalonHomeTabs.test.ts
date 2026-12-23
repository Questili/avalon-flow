import { describe, expect, it } from "vite-plus/test";
import {
  AVALON_SPACE_SYMBOL,
  avalonActiveReplaceTarget,
  avalonAllSpacesAccessState,
  avalonAllSpacesModel,
  avalonBarChoiceSymbol,
  avalonBarChoiceTitle,
  avalonBarSpaceTitle,
  avalonDockBadges,
  avalonDockIcons,
  avalonDockShownBadges,
  avalonDockSymbol,
} from "./avalonBar";

import {
  avalonBarLayout,
  avalonBarOrder,
  avalonBarPersonalMutation,
} from "@t3tools/client-runtime/avalon/avalonBar";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { mSource } from "gt-react-native";
import {
  AVALON_PROSPECTS_NAME,
  avalonDockNativeTab,
  avalonDockNativeTitles,
} from "./components/avalonDockTitles";
import { AVALON_SPACE_ICONS, type EnvironmentId } from "@t3tools/contracts";

import {
  avalonBarDuringDraft,
  avalonHomeEnded,
  avalonHomeTabBody,
  avalonMountedTabs,
  avalonNewlyEnded,
  avalonPhoneTabBody,
  avalonTabThemes,
} from "./avalonHomeTabs";
import {
  buildAvalonPhoneCachedDock,
  avalonPhoneColdOpenDock,
  avalonPhoneDockActiveReplace,
  avalonPhoneDockBadges,
  avalonPhoneDockLayout,
  avalonPhoneTabNow,
  avalonPhoneDockMutate,
  normalizeAvalonPhoneCachedDock,
} from "./avalonPhoneDock";

describe("avalonMountedTabs", () => {
  it("a visited tab stays mounted when another is opened", () => {
    const offered = ["chats", "tasks", "money"];
    const first = avalonMountedTabs([], "chats", offered);
    const second = avalonMountedTabs(first, "tasks", offered);
    expect(second).toEqual(["chats", "tasks"]);
    expect(avalonMountedTabs(second, "chats", offered)).toBe(second);
  });

  it("a tab no longer offered is dropped", () => {
    expect(avalonMountedTabs(["chats", "money", "tasks"], "tasks", ["chats", "tasks"])).toEqual([
      "chats",
      "tasks",
    ]);
  });

  it("an unvisited tab is not mounted", () => {
    expect(avalonMountedTabs(["chats"], "files", ["chats", "tasks", "money", "files"])).toEqual([
      "chats",
      "files",
    ]);
  });
});

describe("avalonHomeTabBody", () => {
  it.each(["chats", "tasks", "money", "clients", "files", "deals", "space:prospects"])(
    "%s says access ended and draws no company data once the host ends it",
    (tab) => {
      expect(avalonHomeTabBody({ tab, accessEnded: true, work: true })).toEqual({
        _tag: "accessEnded",
      });
    },
  );

  it("opens primary Spaces when advertised, and falls back to places otherwise", () => {
    const open = (tab: string, space = false) =>
      avalonHomeTabBody({ tab, space, accessEnded: false, work: true });
    expect(open("tasks", true)).toEqual({ _tag: "space", space: "tasks" });
    expect(open("money", true)).toEqual({ _tag: "space", space: "money" });
    expect(open("clients", true)).toEqual({ _tag: "space", space: "clients" });
    expect(open("tasks", false)).toEqual({ _tag: "place", place: "tasks", searchDeals: false });
    expect(open("clients", false)).toEqual({ _tag: "place", place: "clients", searchDeals: false });
    expect(open("files", true)).toEqual({ _tag: "place", place: "files", searchDeals: false });
    expect(open("deals")).toEqual({ _tag: "place", place: "clients", searchDeals: true });
    expect(open("space:client-onboarding")).toEqual({ _tag: "space", space: "client-onboarding" });
    expect(open("chats")).toEqual({ _tag: "chats" });
  });

  it("never routes malformed, legacy list:, or native-only IDs into Work, or opens it without a target", () => {
    for (const tab of [
      "space:",
      "space:bad_id",
      "list:leads",
      "list:space:deals",
      "list:builtin:deals",
    ]) {
      expect(avalonHomeTabBody({ tab, accessEnded: false, work: true })).toEqual({ _tag: "chats" });
    }
    for (const tab of ["deals", "space:prospects"]) {
      expect(avalonHomeTabBody({ tab, accessEnded: false, work: false })).toEqual({
        _tag: "chats",
      });
    }
  });
});

describe("avalonNewlyEnded", () => {
  it("names only the access that ended since the last look, so each company is dropped once", () => {
    expect(avalonNewlyEnded([], ["env-a"])).toEqual(["env-a"]);
    expect(avalonNewlyEnded(["env-a"], ["env-a", "env-b"])).toEqual(["env-b"]);
    expect(avalonNewlyEnded(["env-a", "env-b"], ["env-b"])).toEqual([]);
  });
});

describe("avalonHomeEnded", () => {
  const a = "env-a" as EnvironmentId;
  const b = "env-b" as EnvironmentId;
  const on = (environmentId: EnvironmentId, connected: boolean): AvalonHost => ({
    _tag: "host",
    environmentId,
    connected,
    probe: { _tag: "pending" },
  });

  it("ends Home only for the company on screen, so another paired company stays usable", () => {
    expect(avalonHomeEnded(on(b, true), [a], [a])).toBeNull();
    expect(avalonHomeEnded(on(a, false), [a], [a])).toBe("teammate");
  });

  it("treats an owner's signed-out phone like a teammate's ended access", () => {
    expect(avalonHomeEnded(on(a, false), [a], [])).toBe("owner");
  });

  it("never ends Home for a session the host did not reject", () => {
    expect(avalonHomeEnded(on(a, false), [], [])).toBeNull();
    expect(avalonHomeEnded(on(a, true), [], [])).toBeNull();
  });
});

describe("avalonTabThemes", () => {
  it("draws a tab afresh when it comes back after the theme changed while it was hidden", () => {
    const filesShown = avalonTabThemes(null, "files", "light");
    const chatsShown = avalonTabThemes(filesShown, "chats", "light");
    const switched = avalonTabThemes(chatsShown, "chats", "dark");
    expect(switched.fresh).toEqual({});
    const back = avalonTabThemes(switched, "files", "dark");
    expect(back.fresh).toEqual({ files: 1 });
    expect(avalonTabThemes(avalonTabThemes(back, "chats", "dark"), "files", "dark").fresh).toEqual({
      files: 1,
    });
  });

  it("keeps the showing tab and tabs hidden through no switch as they are", () => {
    const first = avalonTabThemes(null, "chats", "light");
    const switched = avalonTabThemes(first, "chats", "dark");
    expect(switched.fresh).toEqual({});
    expect(avalonTabThemes(switched, "chats", "dark")).toBe(switched);
    expect(
      avalonTabThemes(avalonTabThemes(switched, "tasks", "dark"), "chats", "dark").fresh,
    ).toEqual({});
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
      ],
    },
    spaces: [
      { id: "prospects", name: "New patients" },
      { id: "my-day", name: "Today" },
    ],
    seesClients: true,
    bar: {
      team: { rev: 2, tabs: ["space:prospects", "deals"] },
      personal: { rev: 0, tabs: null },
    },
  } as const;
  it("uses the same company, custom and translated titles off the dock", () => {
    const { choices } = avalonBarLayout(layout);
    const labels = { clients: "Clients", tasks: "Tâches", money: "Money" };
    expect(avalonBarSpaceTitle(choices, "clients", labels)).toBe("Patients");
    expect(avalonBarSpaceTitle(choices, "tasks", labels)).toBe("Tâches");
    expect(avalonBarSpaceTitle(choices, "prospects", labels)).toBe("New patients");
    expect(avalonBarSpaceTitle(choices, "my-day", labels)).toBe("Today");
    expect(avalonBarSpaceTitle(choices, "unknown", labels)).toBeUndefined();
    const custom = avalonBarLayout({
      ...layout,
      spaces: [{ id: "clients", name: "Care team", customized: true }],
    });
    expect(avalonBarSpaceTitle(custom.choices, "clients", labels)).toBe("Care team");
  });
  it("keeps anchors, collapses legacy deals into Prospects when available, and distinguishes empty from reset", () => {
    const inherited = avalonBarLayout(layout);
    expect(inherited.tabs).toEqual(["chats", "space:prospects", "files"]);
    expect(inherited.choices).toContainEqual({ id: "space:my-day", title: "Today", team: false });
    expect(inherited.choices).toContainEqual({ id: "clients", title: "Patients", team: true });
    expect(inherited.choices.some((choice) => choice.id === "deals")).toBe(false);
    const own = (tabs: readonly string[]) =>
      avalonBarLayout({ ...layout, bar: { ...layout.bar, personal: { rev: 3, tabs } } });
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
    expect(avalonBarLayout({ ...layout, bar: undefined }).tabs).toEqual([
      "chats",
      "tasks",
      "money",
      "clients",
      "files",
    ]);
    // Without a Prospects space (old host or no prospects/deals yet), legacy deals stays available.
    const noProspects = avalonBarLayout({
      ...layout,
      spaces: [{ id: "my-day", name: "Today" }],
      bar: { ...layout.bar, personal: { rev: 3, tabs: ["deals", "space:my-day"] } },
    });
    expect(noProspects.tabs).toEqual(["chats", "deals", "space:my-day", "files"]);
    expect(noProspects.choices).toContainEqual({ id: "deals", team: true });
  });
  it("names Deals as the Prospects it opens, in All spaces, on the bar and on the pushed page", () => {
    const labels = {
      ...avalonDockNativeTitles(undefined),
      prospects: mSource(AVALON_PROSPECTS_NAME),
    };
    const titled = (input: Parameters<typeof avalonBarLayout>[0]) => {
      const { choices } = avalonBarLayout(input);
      const deals = choices.find((choice) => choice.id === "deals")!;
      return {
        listed: avalonBarChoiceTitle(deals, labels, avalonDockNativeTab("deals")),
        pushed: avalonBarSpaceTitle(choices, "prospects", labels),
        opens: avalonHomeTabBody({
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
    const shown = avalonBarLayout(input);
    const body = (tab: string) =>
      avalonHomeTabBody({
        tab,
        work: true,
        accessEnded: false,
        space: shown.choices.find((item) => item.id === tab)?.layout !== undefined,
      });
    expect(body("tasks")).toEqual({ _tag: "space", space: "tasks" });
    expect(body("money")).toEqual({ _tag: "space", space: "money" });
    expect(body("clients")).toEqual({ _tag: "space", space: "clients" });
    expect(shown.tabs).toEqual(["chats", "money", "tasks", "files"]);
    expect(shown.choices.map((item) => item.id)).toEqual(["tasks", "money", "clients", "deals"]);
    expect(shown.choices.find((item) => item.id === "money")?.title).toBe("Ledger");
    expect(shown.choices.find((item) => item.id === "clients")?.title).toBe("Patients");
    expect(avalonBarLayout({ ...input, destinations: ["chats", "tasks", "files"] }).tabs).toEqual([
      "chats",
      "tasks",
      "files",
    ]);
    // Old host (no Spaces advertised): primary places fall back to their full home.
    const oldHost = avalonBarLayout({ ...input, spaces: [] });
    expect(
      avalonHomeTabBody({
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
      const shown = avalonBarLayout({ ...layout, spaces, bar, seesClients: false });
      expect(shown.tabs).toEqual(["chats", "tasks", "files"]);
      expect(shown.choices.map(({ id }) => id)).toEqual(["tasks"]);
      expect(
        avalonAllSpacesModel({
          choices: shown.choices.map((one) => ({ ...one, title: one.id })),
          spaces,
          tabs: shown.tabs,
        }).full,
      ).toBe(false);
      const granted = avalonBarLayout({
        ...layout,
        spaces: [...spaces, { id: "money", name: "Money" }],
        bar,
        seesClients: false,
      });
      expect(granted.tabs).toEqual(["chats", "money", "tasks", "files"]);
    }
  });

  it("keeps a listed Projects Space when the company has no Clients destination", () => {
    const bar = avalonBarLayout({
      ...layout,
      spaces: [{ id: "projects", name: "Delivery" }],
      destinations: ["chats", "tasks", "files"],
      seesClients: false,
    });
    expect(bar.choices.map((choice) => choice.id)).toContain("space:projects");
  });
  it("a project lead keeps project-only Clients fallback and does not inherit CRM spaces or private lists", () => {
    const lead = avalonBarLayout({
      ...layout,
      spaces: [
        { id: "tasks", name: "Tasks" },
        { id: "clients", name: "Clients" },
        { id: "prospects", name: "New patients" },
        { id: "my-day", name: "Today" },
      ],
      seesClients: false,
      destinations: ["chats", "tasks", "clients", "files"],
    });
    expect(lead.tabs).toEqual(["chats", "files"]);
    expect(lead.choices.map((choice) => choice.id)).toEqual(["tasks", "clients", "space:my-day"]);
    expect(lead.choices.find((choice) => choice.id === "tasks")?.layout).toBe("starter");
    expect(lead.choices.find((choice) => choice.id === "clients")?.layout).toBeUndefined();
    const leadWithProjects = avalonBarLayout({
      ...layout,
      spaces: [
        { id: "tasks", name: "Tasks" },
        { id: "projects", name: "Projects" },
        { id: "clients", name: "Clients" },
        { id: "prospects", name: "New patients" },
        { id: "my-day", name: "Today" },
      ],
      seesClients: false,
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
      avalonBarOrder(["space:clients", "space:projects", "tasks"], leadWithProjects.collapse),
    ).toEqual(["space:projects", "tasks"]);
    expect(
      avalonBarLayout({
        ...layout,
        spaces: [
          { id: "tasks", name: "Tasks" },
          { id: "projects", name: "Projects" },
        ],
        seesClients: false,
        destinations: ["chats", "tasks", "clients", "files"],
        bar: undefined,
      }).tabs,
    ).toEqual(["chats", "tasks", "space:projects", "files"]);
    const chat = avalonBarLayout({ ...layout, destinations: ["chats"] });
    expect(chat.tabs).toEqual(["chats"]);
    expect(chat.choices).toEqual([]);
  });
  it("does not turn a disabled section into an extra tab", () => {
    const modified = avalonBarLayout({
      ...layout,
      bar: {
        team: { rev: 2, tabs: ["tasks", "deals"] },
        personal: { rev: 0, tabs: null },
      },
      shell: { rev: 2, sections: [...layout.shell.sections, { id: "deals", on: false }] },
    });
    expect(modified.tabs).toEqual(["chats", "tasks", "files"]);
  });
});

it("keeps a draft's Space through a team reorder until save, but never past lost access", () => {
  const tabs = ["chats", "money", "tasks", "clients", "files"] as const;
  const active = "space:prospects";
  const available = { [active]: "Prospects" };
  expect(avalonBarDuringDraft(tabs, active, true, available)).toEqual([
    "chats",
    "money",
    "tasks",
    active,
    "files",
  ]);
  expect(avalonBarDuringDraft(tabs, active, false, available)).toBe(tabs);
  expect(avalonBarDuringDraft(tabs, active, true, {})).toBe(tabs);
});

describe("mobile All spaces model, icons, badges, and personal pinning", () => {
  it("maps every contract AvalonSpaceIcon and resolves built-in, custom, and non-space symbols", () => {
    for (const icon of AVALON_SPACE_ICONS) {
      expect(AVALON_SPACE_SYMBOL[icon]).toBeDefined();
    }
    expect(avalonBarChoiceSymbol("tasks")).toBe(AVALON_SPACE_SYMBOL.tasks);
    expect(avalonBarChoiceSymbol("money")).toBe(AVALON_SPACE_SYMBOL.money);
    expect(avalonBarChoiceSymbol("clients")).toBe(AVALON_SPACE_SYMBOL.clients);
    expect(avalonBarChoiceSymbol("space:projects")).toBe(AVALON_SPACE_SYMBOL.projects);
    expect(avalonBarChoiceSymbol("space:prospects")).toBe(AVALON_SPACE_SYMBOL.prospects);
    expect(avalonBarChoiceSymbol("space:proof-studio", "stamp")).toBe(AVALON_SPACE_SYMBOL.stamp);
    expect(avalonBarChoiceSymbol("space:custom-desk")).toBe(AVALON_SPACE_SYMBOL.layers);
    expect(avalonBarChoiceSymbol("deals")).toBe(AVALON_SPACE_SYMBOL.prospects);
  });

  it("builds one Spaces list in pin order with icons, the Tasks badge, shared markers, and archived spaces", () => {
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
    const layout = avalonBarLayout({
      destinations: ["chats", "tasks", "money", "clients", "files"],
      shell: {
        rev: 1,
        sections: [{ id: "clients", name: "Patients", on: true }],
      },
      seesClients: true,
      spaces,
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
    const model = avalonAllSpacesModel({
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
      symbol: AVALON_SPACE_SYMBOL.stamp,
      shared: true,
      needsYou: 0,
      badge: null,
      pinned: true,
    });
    expect(model.spaces[6]).toMatchObject({
      id: "space:studio-desk",
      icon: "wrench",
      symbol: AVALON_SPACE_SYMBOL.wrench,
      shared: false,
      needsYou: 0,
      badge: null,
      pinned: false,
    });
    expect(model.full).toBe(true);
    expect(model.other).toEqual([]);
    expect(model.archived).toEqual([
      {
        id: "old-launch",
        name: "Old launch",
        icon: "flag",
        symbol: AVALON_SPACE_SYMBOL.flag,
        shared: true,
      },
    ]);
  });

  it("merges chats and Tasks' Needs you count for dock badges", () => {
    expect(avalonDockBadges({ base: { chats: "4" }, tasksNeedsYou: 3 })).toEqual({
      chats: "4",
      tasks: "3",
    });
    expect(avalonDockBadges({ base: undefined, tasksNeedsYou: null })).toEqual({});
    expect(avalonDockBadges({ base: undefined, tasksNeedsYou: 120 })).toEqual({ tasks: "99+" });
  });

  it("gives each dock tab its Space's chosen icon", () => {
    const icons = avalonDockIcons([
      { id: "tasks", name: "Tasks", icon: "flag" },
      { id: "proof-studio", name: "Proof studio", icon: "stamp" },
      { id: "old-desk", name: "Old desk", icon: "heart", archived: true },
      { id: "plain-desk", name: "Plain desk" },
    ]);
    expect(icons).toEqual({ tasks: "flag", "space:proof-studio": "stamp" });
    expect(
      ["chats", "tasks", "space:proof-studio", "space:plain-desk", "deals", "files"].map((tab) =>
        avalonDockSymbol(tab, icons),
      ),
    ).toEqual([
      "text.bubble",
      // A primary place keeps its own symbol, whatever its Space row says.
      AVALON_SPACE_SYMBOL.tasks,
      AVALON_SPACE_SYMBOL.stamp,
      AVALON_SPACE_SYMBOL.layers,
      AVALON_SPACE_SYMBOL.prospects,
      "folder",
    ]);
  });

  it("draws a badge only on a tab the dock holds", () => {
    expect(
      avalonDockShownBadges(["chats", "space:proof-studio", "files"], {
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
    expect(avalonDockShownBadges(["chats"], undefined).size).toBe(0);
  });

  it("mutates personal bottom bar without changing team defaults, handles full bar and reset", () => {
    const teamOnlyBar = {
      team: { rev: 2, tabs: ["tasks", "money"] },
      personal: { rev: 0, tabs: null },
    } as const;
    // Pinning inherits team tabs in order and writes only to personal scope.
    expect(
      avalonBarPersonalMutation({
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
      avalonBarPersonalMutation({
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
      avalonBarPersonalMutation({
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
      avalonBarPersonalMutation({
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
      avalonBarPersonalMutation({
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
      avalonBarPersonalMutation({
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
      avalonBarPersonalMutation({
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
      avalonBarPersonalMutation({
        bar: null,
        current: ["tasks"],
        action: { kind: "toggle", tab: "money" },
      }),
    ).toEqual({ kind: "noop" });
  });

  it("guards All spaces access and auto-closes stale full-bar sheets on live sync", () => {
    expect(avalonAllSpacesAccessState({ answered: false, status: "loading", work: false })).toEqual(
      {
        kind: "loading",
      },
    );
    expect(
      avalonAllSpacesAccessState({ answered: true, status: "unavailable", work: false }),
    ).toEqual({ kind: "unavailable" });
    expect(
      avalonAllSpacesAccessState({ answered: true, status: "unavailable", work: true }),
    ).toEqual({
      kind: "ready",
    });
    expect(avalonAllSpacesAccessState({ answered: true, status: "ready", work: true })).toEqual({
      kind: "ready",
    });

    const target = { id: "space:proof-studio" as const, title: "Proof studio" };
    const choices = [{ id: "tasks" as const }, { id: "space:proof-studio" as const }];
    expect(avalonActiveReplaceTarget({ target, canPin: true, choices, pinned: ["tasks"] })).toBe(
      target,
    );
    // Live sync pinned it elsewhere -> close replace sheet.
    expect(
      avalonActiveReplaceTarget({
        target,
        canPin: true,
        choices,
        pinned: ["tasks", "space:proof-studio"],
      }),
    ).toBeNull();
    // Live sync archived or revoked it -> close replace sheet.
    expect(
      avalonActiveReplaceTarget({
        target,
        canPin: true,
        choices: [{ id: "tasks" }],
        pinned: ["tasks"],
      }),
    ).toBeNull();
  });
});

describe("dynamic Spaces phone shell dock", () => {
  const spaces = [
    { space: "clinic", name: "Clinic", paused: false },
    { space: "stock", name: "Stock", paused: false },
    { space: "repairs", name: "Repairs", paused: false },
    { space: "old_desk", name: "Old desk", paused: true },
  ] as const;

  it("draws only Chats, Files, Waiting, and dynamic Spaces, and rejects hard-coded domain tabs", () => {
    expect(avalonPhoneTabBody({ tab: "chats", accessEnded: false, company: true })).toEqual({
      _tag: "chats",
    });
    expect(avalonPhoneTabBody({ tab: "files", accessEnded: false, company: true })).toEqual({
      _tag: "files",
    });
    expect(avalonPhoneTabBody({ tab: "waiting", accessEnded: false, company: true })).toEqual({
      _tag: "waiting",
    });
    expect(avalonPhoneTabBody({ tab: "engine:clinic", accessEnded: false, company: true })).toEqual(
      {
        _tag: "engine",
        space: "clinic",
      },
    );
    for (const rejected of [
      "tasks",
      "money",
      "clients",
      "deals",
      "space:tasks",
      "engine:",
      "engine:Bad-Id",
    ]) {
      expect(avalonPhoneTabBody({ tab: rejected, accessEnded: false, company: true })).toEqual({
        _tag: "chats",
      });
    }
    for (const tab of ["chats", "files", "waiting", "engine:clinic"]) {
      expect(avalonPhoneTabBody({ tab, accessEnded: true, company: true })).toEqual({
        _tag: "accessEnded",
      });
    }
    expect(
      avalonPhoneTabBody({ tab: "engine:clinic", accessEnded: false, company: false }),
    ).toEqual({
      _tag: "chats",
    });
  });

  it("builds Chats, Files, Waiting plus up to two chosen Spaces, or the first two of the starting order", () => {
    const empty = avalonPhoneDockLayout({ spaces: [], chosen: null, start: ["clinic"] });
    expect(empty.tabs).toEqual(["chats", "files", "waiting"]);
    expect(empty.pinnedSpaces).toEqual([]);
    expect(empty.unpinnedSpaces).toEqual([]);

    const byDefault = avalonPhoneDockLayout({
      spaces: [
        { space: "old_desk", name: "Old desk", paused: true },
        { space: "clinic", name: "Clinic", paused: false },
        { space: "stock", name: "Stock", paused: false },
      ],
      chosen: null,
      start: ["clinic", "stock", "old_desk"],
    });
    expect(byDefault.tabs).toEqual(["chats", "files", "waiting", "engine:clinic", "engine:stock"]);
    expect(byDefault.titles).toEqual({ "engine:clinic": "Clinic", "engine:stock": "Stock" });
    expect(byDefault.unpinnedSpaces.map((s) => s.space)).toEqual(["old_desk"]);

    // Explicit empty choice pins zero Spaces while keeping all live Spaces in the sheet.
    const none = avalonPhoneDockLayout({ spaces, chosen: [], start: ["clinic"] });
    expect(none.tabs).toEqual(["chats", "files", "waiting"]);
    expect(none.unpinnedSpaces.map((s) => s.space)).toEqual([
      "clinic",
      "stock",
      "repairs",
      "old_desk",
    ]);

    // Custom order drops Spaces the person lost access to and stays capped at 2.
    const chosen = avalonPhoneDockLayout({
      spaces,
      chosen: ["revoked", "repairs", "clinic", "stock"],
      start: ["stock", "old_desk"],
    });
    expect(chosen.tabs).toEqual(["chats", "files", "waiting", "engine:repairs", "engine:clinic"]);
    expect(chosen.pinnedSpaces).toEqual(["repairs", "clinic"]);
  });

  it("keeps a chosen Space on the bar as what holds it, with one badge, and as itself once out", () => {
    const inside = { space: "front", name: "Front" };
    const held = [
      { space: "front", name: "Front", paused: false },
      { space: "clinic", name: "Clinic", paused: false, inside },
      { space: "stock", name: "Stock", paused: true, inside },
      { space: "repairs", name: "Repairs", paused: false },
    ];
    const chosen = ["stock", "clinic", "repairs"];
    const layout = avalonPhoneDockLayout({ spaces: held, chosen, start: [] });
    expect(layout.pinnedSpaces).toEqual(["front", "repairs"]);
    expect(layout.titles).toEqual({ "engine:front": "Front", "engine:repairs": "Repairs" });
    expect(layout.unpinnedSpaces).toEqual([]);
    expect(avalonPhoneTabNow("engine:clinic", layout.places)).toBe("engine:front");
    expect(avalonPhoneTabNow("files", layout.places)).toBe("files");
    expect(
      avalonPhoneDockBadges({
        unread: null,
        waitingCount: 0,
        spaceCounts: { clinic: 2, stock: 1 },
        places: layout.places,
      }),
    ).toEqual({ "engine:front": "3" });

    // Someone who can open one part still finds it under the holder's name.
    const one = avalonPhoneDockLayout({ spaces: [held[1]!], chosen: null, start: ["front"] });
    expect(one.tabs.slice(3)).toEqual(["engine:front"]);
    expect(one.places[0]).toMatchObject({ name: "Front", opens: "clinic" });

    const out = held.map(({ space, name, paused }) => ({ space, name, paused }));
    expect(avalonPhoneDockLayout({ spaces: out, chosen, start: [] }).pinnedSpaces).toEqual([
      "stock",
      "clinic",
    ]);
  });

  it("toggles, replaces, reorders, and resets chosen Spaces safely", () => {
    expect(
      avalonPhoneDockMutate({
        spaces,
        currentPinned: ["clinic"],
        action: { kind: "toggle", space: "stock" },
      }),
    ).toEqual({ kind: "save", chosen: ["clinic", "stock"] });

    expect(
      avalonPhoneDockMutate({
        spaces,
        currentPinned: ["clinic", "stock"],
        action: { kind: "toggle", space: "repairs" },
      }),
    ).toEqual({ kind: "full", current: ["clinic", "stock"] });

    expect(
      avalonPhoneDockMutate({
        spaces,
        currentPinned: ["clinic", "stock"],
        action: { kind: "toggle", space: "clinic" },
      }),
    ).toEqual({ kind: "save", chosen: ["stock"] });

    expect(
      avalonPhoneDockMutate({
        spaces,
        currentPinned: ["clinic", "stock"],
        action: { kind: "replace", replace: "clinic", add: "repairs" },
      }),
    ).toEqual({ kind: "save", chosen: ["repairs", "stock"] });

    expect(
      avalonPhoneDockMutate({
        spaces,
        currentPinned: ["clinic", "stock"],
        action: { kind: "move", space: "stock", delta: -1 },
      }),
    ).toEqual({ kind: "save", chosen: ["stock", "clinic"] });

    expect(
      avalonPhoneDockMutate({
        spaces,
        currentPinned: ["clinic"],
        action: { kind: "reset" },
      }),
    ).toEqual({ kind: "save", chosen: null });

    expect(
      avalonPhoneDockActiveReplace({
        target: spaces[2],
        pinnedSpaces: ["clinic", "stock"],
        spaces,
      }),
    ).toBe(spaces[2]);
    expect(
      avalonPhoneDockActiveReplace({
        target: spaces[2],
        pinnedSpaces: ["clinic", "repairs"],
        spaces,
      }),
    ).toBeNull();
  });

  it("caches cold-open dynamic dock without allowing legacy domain tabs through, and badges Chats and Waiting", () => {
    const normalized = normalizeAvalonPhoneCachedDock({
      v: 1,
      tabs: [
        "chats",
        "tasks",
        "money",
        "files",
        "waiting",
        "engine:clinic",
        "engine:stock",
        "engine:extra",
      ],
      titles: { "engine:clinic": "Clinic", "engine:extra": "Extra" },
      icons: { "engine:clinic": "medical", "engine:stock": "nonsense", "engine:extra": "box" },
    });
    expect(normalized).toEqual({
      tabs: ["chats", "files", "waiting", "engine:clinic", "engine:stock"],
      titles: { "engine:clinic": "Clinic", "engine:stock": "stock" },
      icons: { "engine:clinic": "medical" },
    });
    expect(
      avalonPhoneColdOpenDock({
        live: null,
        cached: normalizeAvalonPhoneCachedDock(
          buildAvalonPhoneCachedDock({
            tabs: ["chats", "files", "waiting", "engine:clinic"],
            titles: { "engine:clinic": "Clinic" },
            icons: { "engine:clinic": "medical" },
          }),
        ),
      }),
    ).toEqual({
      tabs: ["chats", "files", "waiting", "engine:clinic"],
      titles: { "engine:clinic": "Clinic" },
      icons: { "engine:clinic": "medical" },
      known: false,
    });
    expect(avalonPhoneColdOpenDock({ live: null, cached: null })).toEqual({
      tabs: ["chats", "files", "waiting"],
      titles: {},
      icons: {},
      known: false,
    });
    expect(
      avalonPhoneDockBadges({
        unread: "5",
        waitingCount: 120,
        spaceCounts: { clinic: 4, stock: 0, gone: 9 },
        places: avalonPhoneDockLayout({ spaces, chosen: null, start: [] }).places,
      }),
    ).toEqual({
      chats: "5",
      waiting: "99+",
      "engine:clinic": "4",
    });
    expect(avalonPhoneDockBadges({ unread: null, waitingCount: 0 })).toEqual({});
  });
});
