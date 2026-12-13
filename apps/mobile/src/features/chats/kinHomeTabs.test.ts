import { describe, expect, it } from "vite-plus/test";
import { kinBarLayout } from "./kinBar";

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

  it("opens Deals directly, distinct from Clients, company lists and spaces", () => {
    const open = (tab: string) => kinHomeTabBody({ tab, accessEnded: false, work: true });
    expect(open("tasks")).toEqual({ _tag: "place", place: "tasks", searchDeals: false });
    expect(open("clients")).toEqual({ _tag: "place", place: "clients", searchDeals: false });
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
  it("keeps anchors, follows the team until customized, and distinguishes empty from reset", () => {
    const inherited = kinBarLayout(layout);
    expect(inherited.tabs).toEqual(["chats", "space:prospects", "list:visits", "deals", "files"]);
    expect(inherited.choices).toContainEqual({ id: "space:my-day", title: "Today", team: false });
    expect(inherited.choices).toContainEqual({ id: "clients", title: "Patients", team: true });
    const own = (tabs: readonly string[]) =>
      kinBarLayout({ ...layout, bar: { ...layout.bar, personal: { rev: 3, tabs } } });
    expect(own([]).tabs).toEqual(["chats", "files"]);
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
  });
  it("merges saved Space pins with the same place and follows only visible layouts", () => {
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
        customized: shown.choices.find((item) => item.id === tab)?.layout === "customized",
      });
    expect(body("tasks")).toEqual({ _tag: "place", place: "tasks", searchDeals: false });
    expect(body("money")).toEqual({ _tag: "space", space: "money" });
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
  });
  it("a project lead does not inherit broad Clients access or a private list", () => {
    const lead = kinBarLayout({
      ...layout,
      seesClients: false,
      lists: [],
      destinations: ["chats", "tasks", "clients", "files"],
    });
    expect(lead.tabs).toEqual(["chats", "files"]);
    expect(lead.choices.map((choice) => choice.id)).toEqual(["tasks", "clients", "space:my-day"]);
    const chat = kinBarLayout({ ...layout, destinations: ["chats"] });
    expect(chat.tabs).toEqual(["chats"]);
    expect(chat.choices).toEqual([]);
  });
  it("does not turn a disabled section or a renamed list into an extra tab", () => {
    const modified = kinBarLayout({
      ...layout,
      lists: [{ list: "visits", name: "Appointments" }],
      shell: { rev: 2, sections: [...layout.shell.sections, { id: "deals", on: false }] },
    });
    expect(modified.tabs).toEqual(["chats", "space:prospects", "list:visits", "files"]);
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
