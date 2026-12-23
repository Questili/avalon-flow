import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { kinLinkLanding, kinNotificationLanding } from "./kinLinkLanding";

const KIN = new Set(["KinFile", "KinFiles", "KinChat", "KinChats", "KinCompanyChats", "KinWork"]);
const file = { name: "KinFile", params: { environmentId: "e", orgId: "o", file: "f1" } };
const trash = { name: "KinFiles", params: { environmentId: "e", orgId: "o", trash: "1" } };
const linked = (...routes: Array<{ name: string; params?: object }>) => ({
  routes: [{ name: "Home" }, ...routes],
});
const land = (
  link: ReturnType<typeof linked>,
  current: { routes: Array<{ name: string; key?: string; params?: object }> },
  kinIsHome = true,
) => {
  const action = kinLinkLanding({ link, current, kinIsHome, kinRoutes: KIN });
  return action?.payload as { index: number; routes: Array<{ name: string; key?: string }> };
};

describe("a Kin link opened while Kin is Home", () => {
  it("lands right over Home whatever was open, so one Back brings the dock back", () => {
    // What the walk built: links to a file and to Trash pushed over a chat list page.
    const deep = {
      routes: [
        { name: "Home", key: "home" },
        { name: "KinCompanyChats", key: "c" },
        { name: "KinChat", key: "k" },
        { name: "KinFile", key: "f" },
      ],
    };
    const landed = land(linked(trash), deep);
    expect(landed.routes.map((route) => route.name)).toEqual(["Home", "KinFiles"]);
    // Home keeps its route, and with it its tab.
    expect(landed.routes[0]!.key).toBe("home");
    expect(landed.index).toBe(1);
  });

  it("opens the chat list link as Home itself, never a list page over it", () => {
    const landed = land(linked({ name: "KinChats" }), { routes: [{ name: "Home", key: "home" }] });
    expect(landed).toEqual({
      index: 0,
      routes: [{ name: "Home", key: "home", params: { kinOpenChats: true } }],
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

  it("leaves links where coding is Home, and links to screens that aren't Kin's", () => {
    expect(land(linked(file), { routes: [{ name: "Home" }] }, false)).toBeUndefined();
    expect(land(linked({ name: "Thread" }), { routes: [{ name: "Home" }] })).toBeUndefined();
  });
});

describe("a notification's paths", () => {
  it("keeps the entire landing in one guarded action, with the chat below its record", () => {
    const home = { name: "Home", key: "home" };
    const chat = { name: "KinChat", params: { chatId: "1" } };
    const task = { name: "KinWorkItem", params: { task: "W-2" } };
    const paths = ["/kin/chat/1", "/kin/task/2"];
    const action = kinNotificationLanding(
      paths,
      (path) => linked(path === paths[0] ? chat : task),
      { routes: [home, { name: "KinRules", key: "dirty" }] },
    );
    expect(action).toEqual({ type: "RESET", payload: { index: 2, routes: [home, chat, task] } });
  });

  it("does not stack a missing or non-Kin destination", () => {
    for (const next of [undefined, linked({ name: "Thread" })]) {
      expect(
        kinNotificationLanding(
          ["chat", "other"],
          (path) => (path === "chat" ? linked({ name: "KinChat" }) : next),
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
    KinEngine: extractLinking("KinEngine"),
    KinEngineRecord: extractLinking("KinEngineRecord"),
    KinEngineDraft: extractLinking("KinEngineDraft"),
    KinWaiting: extractLinking("KinWaiting"),
  };
  const read = (path: string) => getStateFromPath(path, { initialRouteName: "Home", screens });

  it.each([
    [
      "/kin/env-1/org-1/engine/clinic",
      "KinEngine",
      { environmentId: "env-1", orgId: "org-1", space: "clinic" },
    ],
    [
      "/kin/env-1/org-1/app/clinic",
      "KinEngine",
      { environmentId: "env-1", orgId: "org-1", space: "clinic" },
    ],
    [
      "/kin/env-1/org-1/engine/clinic?screen=archive&record=rec-9",
      "KinEngine",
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
      "KinEngineRecord",
      { environmentId: "env-1", orgId: "org-1", space: "clinic", record: "rec-9" },
    ],
    [
      "/kin/env-1/org-1/app/clinic/records/rec-9",
      "KinEngineRecord",
      { environmentId: "env-1", orgId: "org-1", space: "clinic", record: "rec-9" },
    ],
    [
      "/kin/env-1/org-1/engine/draft-4/draft",
      "KinEngineDraft",
      { environmentId: "env-1", orgId: "org-1", draft: "draft-4" },
    ],
    ["/kin/env-1/org-1/waiting", "KinWaiting", { environmentId: "env-1", orgId: "org-1" }],
    ["/kin/waiting", "KinWaiting", undefined],
    ["/kin/env-1/org-1/bell", "KinWaiting", { environmentId: "env-1", orgId: "org-1" }],
  ])("parses %s to %s", (path, name, params) => {
    const state = read(path);
    expect(state?.routes.at(-1)).toMatchObject(params === undefined ? { name } : { name, params });
  });

  it("stacks Space under its record when a Space record push arrives", () => {
    const action = kinNotificationLanding(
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
            name: "KinEngine",
            params: { environmentId: "env-1", orgId: "org-1", space: "clinic" },
          },
          {
            name: "KinEngineRecord",
            params: { environmentId: "env-1", orgId: "org-1", space: "clinic", record: "rec-9" },
          },
        ],
      },
    });
  });
});
