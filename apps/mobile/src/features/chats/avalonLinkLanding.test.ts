import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { avalonLinkLanding, avalonNotificationLanding } from "./avalonLinkLanding";

const AVALON = new Set([
  "AvalonFile",
  "AvalonFiles",
  "AvalonChat",
  "AvalonChats",
  "AvalonCompanyChats",
  "AvalonWork",
]);
const file = { name: "AvalonFile", params: { environmentId: "e", orgId: "o", file: "f1" } };
const trash = { name: "AvalonFiles", params: { environmentId: "e", orgId: "o", trash: "1" } };
const linked = (...routes: Array<{ name: string; params?: object }>) => ({
  routes: [{ name: "Home" }, ...routes],
});
const land = (
  link: ReturnType<typeof linked>,
  current: { routes: Array<{ name: string; key?: string; params?: object }> },
  avalonIsHome = true,
) => {
  const action = avalonLinkLanding({ link, current, avalonIsHome, avalonRoutes: AVALON });
  return action?.payload as { index: number; routes: Array<{ name: string; key?: string }> };
};

describe("an Avalon link opened while Avalon is Home", () => {
  it("lands right over Home whatever was open, so one Back brings the dock back", () => {
    // What the walk built: links to a file and to Trash pushed over a chat list page.
    const deep = {
      routes: [
        { name: "Home", key: "home" },
        { name: "AvalonCompanyChats", key: "c" },
        { name: "AvalonChat", key: "k" },
        { name: "AvalonFile", key: "f" },
      ],
    };
    const landed = land(linked(trash), deep);
    expect(landed.routes.map((route) => route.name)).toEqual(["Home", "AvalonFiles"]);
    // Home keeps its route, and with it its tab.
    expect(landed.routes[0]!.key).toBe("home");
    expect(landed.index).toBe(1);
  });

  it("opens the chat list link as Home itself, never a list page over it", () => {
    const landed = land(linked({ name: "AvalonChats" }), {
      routes: [{ name: "Home", key: "home" }],
    });
    expect(landed).toEqual({
      index: 0,
      routes: [{ name: "Home", key: "home", params: { avalonOpenChats: true } }],
    });
  });

  it("keeps the screen already showing the same link", () => {
    const open = {
      routes: [
        { name: "Home", key: "home" },
        { ...file, key: "f" },
      ],
    };
    expect(land(linked(file), open).routes[1]!.key).toBe("f");
    expect(land(linked(trash), open).routes[1]!.key).toBeUndefined();
  });

  it("leaves links where coding is Home, and links to screens that aren't Avalon's", () => {
    expect(land(linked(file), { routes: [{ name: "Home" }] }, false)).toBeUndefined();
    expect(land(linked({ name: "Thread" }), { routes: [{ name: "Home" }] })).toBeUndefined();
  });
});

describe("a notification's paths", () => {
  it("keeps the entire landing in one guarded action, with the chat below its record", () => {
    const home = { name: "Home", key: "home" };
    const chat = { name: "AvalonChat", params: { chatId: "1" } };
    const task = { name: "AvalonWorkItem", params: { task: "W-2" } };
    const paths = ["/avalon/chat/1", "/avalon/task/2"];
    const action = avalonNotificationLanding(
      paths,
      (path) => linked(path === paths[0] ? chat : task),
      { routes: [home, { name: "AvalonRules", key: "dirty" }] },
    );
    expect(action).toEqual({ type: "RESET", payload: { index: 2, routes: [home, chat, task] } });
  });

  it("does not stack a missing or non-Avalon destination", () => {
    for (const next of [undefined, linked({ name: "Thread" })]) {
      expect(
        avalonNotificationLanding(
          ["chat", "other"],
          (path) => (path === "chat" ? linked({ name: "AvalonChat" }) : next),
          undefined,
        ),
      ).toBeUndefined();
    }
  });
});

describe("dynamic Space and Home links resolve against routes.tsx", () => {
  const { getStateFromPath } = NodeModule.createRequire(
    NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
  )("@react-navigation/core") as {
    readonly getStateFromPath: typeof import("@react-navigation/native").getStateFromPath;
  };
  const routesSource = NodeFS.readFileSync(NodePath.join(__dirname, "routes.tsx"), "utf8");
  const extractLinking = (screenName: string) => {
    const start = routesSource.indexOf(`  ${screenName}: createNativeStackScreen(`);
    expect(start, screenName).toBeGreaterThan(-1);
    const block = routesSource.slice(start, start + 420);
    const pathMatch = block.match(/path:\s*"([^"]+)"/);
    const aliasMatch = block.match(/alias:\s*\[([^\]]+)\]/);
    const aliases = aliasMatch ? [...aliasMatch[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!) : [];
    return { path: pathMatch![1]!, alias: aliases };
  };
  const screens = {
    Home: "",
    AvalonEngine: extractLinking("AvalonEngine"),
    AvalonEngineRecord: extractLinking("AvalonEngineRecord"),
    AvalonEngineDraft: extractLinking("AvalonEngineDraft"),
    AvalonWaiting: extractLinking("AvalonWaiting"),
  };
  const read = (path: string) => getStateFromPath(path, { initialRouteName: "Home", screens });

  it.each([
    [
      "/kin/env-1/org-1/engine/clinic",
      "AvalonEngine",
      { environmentId: "env-1", orgId: "org-1", space: "clinic" },
    ],
    [
      "/kin/env-1/org-1/app/clinic",
      "AvalonEngine",
      { environmentId: "env-1", orgId: "org-1", space: "clinic" },
    ],
    [
      "/kin/env-1/org-1/engine/clinic?screen=archive&record=rec-9",
      "AvalonEngine",
      {
        environmentId: "env-1",
        orgId: "org-1",
        space: "clinic",
        screen: "archive",
        record: "rec-9",
      },
    ],
    [
      "/kin/env-1/org-1/engine/clinic/records/rec-9",
      "AvalonEngineRecord",
      { environmentId: "env-1", orgId: "org-1", space: "clinic", record: "rec-9" },
    ],
    [
      "/kin/env-1/org-1/app/clinic/records/rec-9",
      "AvalonEngineRecord",
      { environmentId: "env-1", orgId: "org-1", space: "clinic", record: "rec-9" },
    ],
    [
      "/kin/env-1/org-1/engine/draft-4/draft",
      "AvalonEngineDraft",
      { environmentId: "env-1", orgId: "org-1", draft: "draft-4" },
    ],
    ["/kin/env-1/org-1/waiting", "AvalonWaiting", { environmentId: "env-1", orgId: "org-1" }],
    ["/kin/waiting", "AvalonWaiting", undefined],
    ["/kin/env-1/org-1/bell", "AvalonWaiting", { environmentId: "env-1", orgId: "org-1" }],
  ])("parses %s to %s", (path, name, params) => {
    const state = read(path);
    expect(state?.routes.at(-1)).toMatchObject(params === undefined ? { name } : { name, params });
  });

  it("stacks Space under its record when a Space record push arrives", () => {
    const action = avalonNotificationLanding(
      ["/kin/env-1/org-1/engine/clinic", "/kin/env-1/org-1/engine/clinic/records/rec-9"],
      read,
      { routes: [{ name: "Home", key: "home" }] },
    );
    expect(action).toEqual({
      type: "RESET",
      payload: {
        index: 2,
        routes: [
          { name: "Home", key: "home" },
          {
            name: "AvalonEngine",
            params: { environmentId: "env-1", orgId: "org-1", space: "clinic" },
          },
          {
            name: "AvalonEngineRecord",
            params: { environmentId: "env-1", orgId: "org-1", space: "clinic", record: "rec-9" },
          },
        ],
      },
    });
  });
});
