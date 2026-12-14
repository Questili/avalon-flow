import { describe, expect, it } from "vite-plus/test";

import { kinLinkPlace, kinSpaceUnder, type KinLinkRoute } from "./kinLinkStack";

const route = (name: string, key?: string): KinLinkRoute => {
  const param = { KinWorkItem: "task", KinClient: "party", KinProject: "project", KinDoc: "doc" }[
    name
  ];
  return param === undefined || key === undefined ? { name } : { name, params: { [param]: key } };
};
const label = (one: KinLinkRoute) => {
  const key = Object.values(one.params ?? {})[0];
  return key === undefined ? one.name : `${one.name}:${String(key)}`;
};
const opened = (routes: ReadonlyArray<KinLinkRoute>, next: KinLinkRoute) => {
  const place = kinLinkPlace(routes, next);
  return [...routes.slice(0, place.keep), next].map(label);
};

describe("kinLinkPlace", () => {
  it("opens a record over the page it was followed from, so Back retraces each step", () => {
    expect(opened([route("Home")], route("KinClient", "C-1"))).toEqual(["Home", "KinClient:C-1"]);
    const client = route("KinClient", "C-1");
    expect(opened([route("Home"), client, route("KinSpace")], client)).toEqual([
      "Home",
      "KinClient:C-1",
      "KinSpace",
      "KinClient:C-1",
    ]);
    // Search result, then its project, then a doc: Back goes doc, project, task, Tasks.
    expect(
      opened(
        [route("Home"), route("KinWorkItem", "W-13"), route("KinProject", "P-1")],
        route("KinDoc", "D-2"),
      ),
    ).toEqual(["Home", "KinWorkItem:W-13", "KinProject:P-1", "KinDoc:D-2"]);
    // Task to linked task: the first task stays under it.
    expect(
      opened([route("Home"), route("KinWorkItem", "W-1")], route("KinWorkItem", "W-2")),
    ).toEqual(["Home", "KinWorkItem:W-1", "KinWorkItem:W-2"]);
  });

  it("goes back to a page already open instead of stacking it twice", () => {
    const routes = [
      route("Home"),
      route("KinProject", "P-1"),
      route("KinWorkItem", "W-8"),
      route("KinDoc", "D-2"),
    ];
    expect(kinLinkPlace(routes, route("KinProject", "P-1"))).toEqual({ keep: 1, again: true });
    expect(opened(routes, route("KinWorkItem", "W-8"))).toEqual([
      "Home",
      "KinProject:P-1",
      "KinWorkItem:W-8",
    ]);
  });

  it("only goes back to the same record on the same host and team", () => {
    const record = (environmentId: string, orgId: string) => ({
      name: "KinDeal",
      params: { environmentId, orgId, deal: "D-1" },
    });
    const routes = [route("Home"), record("one", "team"), route("KinSearch")];
    expect(kinLinkPlace(routes, record("two", "team"))).toEqual({ keep: 3, again: false });
    expect(kinLinkPlace(routes, record("one", "other"))).toEqual({ keep: 3, again: false });
    expect(kinLinkPlace(routes, record("one", "team"))).toEqual({ keep: 1, again: true });
  });

  it("keeps search and concern results underneath the record", () => {
    expect(opened([route("Home"), route("KinSearch")], route("KinDoc", "D-1"))).toEqual([
      "Home",
      "KinSearch",
      "KinDoc:D-1",
    ]);
    expect(opened([route("Home"), route("KinDealsConcern")], { name: "KinDeal" })).toEqual([
      "Home",
      "KinDealsConcern",
      "KinDeal",
    ]);
  });
});

describe("kinSpaceUnder", () => {
  const space = { name: "KinSpace", params: { space: "tasks" } };
  const at = (name: string, key: string) => ({ name, key });
  it("puts the record's Space under a record a notification opened over its chat", () => {
    const routes = [at("Home", "h"), at("KinChat", "c"), at("KinRecordLanding", "r")];
    expect(kinSpaceUnder(routes, "r", space)?.map((one) => one.name)).toEqual([
      "Home",
      "KinChat",
      "KinSpace",
      "KinRecordLanding",
    ]);
  });

  it("adds nothing over a page that already draws the Space, or once the record has gone", () => {
    expect(kinSpaceUnder([at("KinWork", "w"), at("KinRecordLanding", "r")], "r", space)).toBeNull();
    expect(
      kinSpaceUnder([at("KinSpace", "s"), at("KinRecordLanding", "r")], "r", space),
    ).toBeNull();
    expect(kinSpaceUnder([at("Home", "h"), at("KinChat", "c")], "r", space)).toBeNull();
  });
});
