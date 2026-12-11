import { describe, expect, it } from "vite-plus/test";

import { kinLinkLanding, kinLinkStacks, openKinLinksTogether } from "./kinLinkLanding";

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
    expect(landed).toEqual({ index: 0, routes: [{ name: "Home", key: "home" }] });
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
  const opened = (paths: ReadonlyArray<string>, fail?: string) => {
    const seen: Array<[string, boolean]> = [];
    const navigate = (path: string) => {
      seen.push([path, kinLinkStacks()]);
      if (path === fail) throw new Error("no route");
    };
    return { seen, run: () => openKinLinksTogether(paths, navigate) };
  };

  it("land the first over Home and stack the rest on it, and nothing after", () => {
    const record = opened(["/kin/chat/1", "/kin/task/2", "/kin/task/3"]);
    record.run();
    expect(record.seen).toEqual([
      ["/kin/chat/1", false],
      ["/kin/task/2", true],
      ["/kin/task/3", true],
    ]);
    // A link opened next (a home link, a coding link, another notification) lands on its own.
    expect(kinLinkStacks()).toBe(false);
    const single = opened(["/kin/chat/4"]);
    single.run();
    expect(single.seen).toEqual([["/kin/chat/4", false]]);
    opened([]).run();
    expect(kinLinkStacks()).toBe(false);
  });

  it("stop stacking when a path fails to open", () => {
    const record = opened(["/kin/chat/1", "/bad", "/kin/task/3"], "/bad");
    expect(record.run).toThrow("no route");
    expect(record.seen).toEqual([
      ["/kin/chat/1", false],
      ["/bad", true],
    ]);
    expect(kinLinkStacks()).toBe(false);
  });
});
