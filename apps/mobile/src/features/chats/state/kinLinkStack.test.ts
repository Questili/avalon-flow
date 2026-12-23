import { describe, expect, it } from "vite-plus/test";

import { kinLinkPlace, type KinLinkRoute } from "./kinLinkStack";

const route = (name: string, key?: string): KinLinkRoute => {
  const param = { KinDoc: "doc", KinChat: "chatId" }[name];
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
  it("opens a page over the one it was followed from, so Back retraces each step", () => {
    const doc = route("KinDoc", "D-1");
    expect(opened([route("Home"), doc], route("KinDoc", "D-2"))).toEqual([
      "Home",
      "KinDoc:D-1",
      "KinDoc:D-2",
    ]);
    // From a Space's record the same doc opens again: going back would drop the Space.
    expect(opened([route("Home"), doc, route("KinEngineRecord")], doc)).toEqual([
      "Home",
      "KinDoc:D-1",
      "KinEngineRecord",
      "KinDoc:D-1",
    ]);
  });

  it("goes back to a page already open instead of stacking it twice", () => {
    const routes = [route("Home"), route("KinDoc", "D-1"), route("KinChat", "one")];
    expect(kinLinkPlace(routes, route("KinDoc", "D-1"))).toEqual({ keep: 1, again: true });
    expect(opened(routes, route("KinDoc", "D-1"))).toEqual(["Home", "KinDoc:D-1"]);
  });

  it("only goes back to the same record on the same host and team", () => {
    const record = (environmentId: string, orgId: string) => ({
      name: "KinDoc",
      params: { environmentId, orgId, doc: "D-1" },
    });
    const routes = [route("Home"), record("one", "team"), route("KinSearch")];
    expect(kinLinkPlace(routes, record("two", "team"))).toEqual({ keep: 3, again: false });
    expect(kinLinkPlace(routes, record("one", "other"))).toEqual({ keep: 3, again: false });
    expect(kinLinkPlace(routes, record("one", "team"))).toEqual({ keep: 1, again: true });
  });

  it("keeps search results underneath the record", () => {
    expect(opened([route("Home"), route("KinSearch")], route("KinDoc", "D-1"))).toEqual([
      "Home",
      "KinSearch",
      "KinDoc:D-1",
    ]);
  });
});
