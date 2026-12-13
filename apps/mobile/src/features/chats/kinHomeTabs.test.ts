import { describe, expect, it } from "vite-plus/test";
import { kinBarLayout, kinBarOrder } from "./kinBar";

import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import type { EnvironmentId } from "@t3tools/contracts";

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
