import { describe, expect, it } from "vite-plus/test";

import { avalonLinkPlace, avalonSpaceUnder, type AvalonLinkRoute } from "./avalonLinkStack";

const route = (name: string, key?: string): AvalonLinkRoute => {
  const param = {
    AvalonWorkItem: "task",
    AvalonClient: "party",
    AvalonProject: "project",
    AvalonDoc: "doc",
  }[name];
  return param === undefined || key === undefined ? { name } : { name, params: { [param]: key } };
};
const label = (one: AvalonLinkRoute) => {
  const key = Object.values(one.params ?? {})[0];
  return key === undefined ? one.name : `${one.name}:${String(key)}`;
};
const opened = (routes: ReadonlyArray<AvalonLinkRoute>, next: AvalonLinkRoute) => {
  const place = avalonLinkPlace(routes, next);
  return [...routes.slice(0, place.keep), next].map(label);
};

describe("avalonLinkPlace", () => {
  it("opens a record over the page it was followed from, so Back retraces each step", () => {
    expect(opened([route("Home")], route("AvalonClient", "C-1"))).toEqual([
      "Home",
      "AvalonClient:C-1",
    ]);
    const client = route("AvalonClient", "C-1");
    expect(opened([route("Home"), client, route("AvalonSpace")], client)).toEqual([
      "Home",
      "AvalonClient:C-1",
      "AvalonSpace",
      "AvalonClient:C-1",
    ]);
    // Search result, then its project, then a doc: Back goes doc, project, task, Tasks.
    expect(
      opened(
        [route("Home"), route("AvalonWorkItem", "W-13"), route("AvalonProject", "P-1")],
        route("AvalonDoc", "D-2"),
      ),
    ).toEqual(["Home", "AvalonWorkItem:W-13", "AvalonProject:P-1", "AvalonDoc:D-2"]);
    // Task to linked task: the first task stays under it.
    expect(
      opened([route("Home"), route("AvalonWorkItem", "W-1")], route("AvalonWorkItem", "W-2")),
    ).toEqual(["Home", "AvalonWorkItem:W-1", "AvalonWorkItem:W-2"]);
  });

  it("goes back to a page already open instead of stacking it twice", () => {
    const routes = [
      route("Home"),
      route("AvalonProject", "P-1"),
      route("AvalonWorkItem", "W-8"),
      route("AvalonDoc", "D-2"),
    ];
    expect(avalonLinkPlace(routes, route("AvalonProject", "P-1"))).toEqual({
      keep: 1,
      again: true,
    });
    expect(opened(routes, route("AvalonWorkItem", "W-8"))).toEqual([
      "Home",
      "AvalonProject:P-1",
      "AvalonWorkItem:W-8",
    ]);
  });

  it("only goes back to the same record on the same host and team", () => {
    const record = (environmentId: string, orgId: string) => ({
      name: "AvalonDeal",
      params: { environmentId, orgId, deal: "D-1" },
    });
    const routes = [route("Home"), record("one", "team"), route("AvalonSearch")];
    expect(avalonLinkPlace(routes, record("two", "team"))).toEqual({ keep: 3, again: false });
    expect(avalonLinkPlace(routes, record("one", "other"))).toEqual({ keep: 3, again: false });
    expect(avalonLinkPlace(routes, record("one", "team"))).toEqual({ keep: 1, again: true });
  });

  it("keeps search and concern results underneath the record", () => {
    expect(opened([route("Home"), route("AvalonSearch")], route("AvalonDoc", "D-1"))).toEqual([
      "Home",
      "AvalonSearch",
      "AvalonDoc:D-1",
    ]);
    expect(opened([route("Home"), route("AvalonDealsConcern")], { name: "AvalonDeal" })).toEqual([
      "Home",
      "AvalonDealsConcern",
      "AvalonDeal",
    ]);
  });
});

describe("avalonSpaceUnder", () => {
  const space = { name: "AvalonSpace", params: { space: "tasks" } };
  const at = (name: string, key: string) => ({ name, key });
  it("puts the record's Space under a record a notification opened over its chat", () => {
    const routes = [at("Home", "h"), at("AvalonChat", "c"), at("AvalonRecordLanding", "r")];
    expect(avalonSpaceUnder(routes, "r", space)?.map((one) => one.name)).toEqual([
      "Home",
      "AvalonChat",
      "AvalonSpace",
      "AvalonRecordLanding",
    ]);
  });

  it("adds nothing over a page that already draws the Space, or once the record has gone", () => {
    expect(
      avalonSpaceUnder([at("AvalonWork", "w"), at("AvalonRecordLanding", "r")], "r", space),
    ).toBeNull();
    expect(
      avalonSpaceUnder([at("AvalonSpace", "s"), at("AvalonRecordLanding", "r")], "r", space),
    ).toBeNull();
    expect(avalonSpaceUnder([at("Home", "h"), at("AvalonChat", "c")], "r", space)).toBeNull();
  });
});
