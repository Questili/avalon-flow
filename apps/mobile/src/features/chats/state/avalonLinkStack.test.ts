import {
  createAvalonSearch,
  type AvalonSearchState,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import { avalonLinkPlace, type AvalonLinkRoute } from "./avalonLinkStack";

const route = (name: string, key?: string): AvalonLinkRoute => {
  const param = { AvalonDoc: "doc", AvalonChat: "chatId" }[name];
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
  it("opens a page over the one it was followed from, so Back retraces each step", () => {
    const doc = route("AvalonDoc", "D-1");
    expect(opened([route("Home"), doc], route("AvalonDoc", "D-2"))).toEqual([
      "Home",
      "AvalonDoc:D-1",
      "AvalonDoc:D-2",
    ]);
    // From a Space's record the same doc opens again: going back would drop the Space.
    expect(opened([route("Home"), doc, route("AvalonEngineRecord")], doc)).toEqual([
      "Home",
      "AvalonDoc:D-1",
      "AvalonEngineRecord",
      "AvalonDoc:D-1",
    ]);
  });

  it("goes back to a page already open instead of stacking it twice", () => {
    const routes = [route("Home"), route("AvalonDoc", "D-1"), route("AvalonChat", "one")];
    expect(avalonLinkPlace(routes, route("AvalonDoc", "D-1"))).toEqual({ keep: 1, again: true });
    expect(opened(routes, route("AvalonDoc", "D-1"))).toEqual(["Home", "AvalonDoc:D-1"]);
  });

  it("only goes back to the same record on the same host and team", () => {
    const record = (environmentId: string, orgId: string) => ({
      name: "AvalonDoc",
      params: { environmentId, orgId, doc: "D-1" },
    });
    const routes = [route("Home"), record("one", "team"), route("AvalonChat")];
    expect(avalonLinkPlace(routes, record("two", "team"))).toEqual({ keep: 3, again: false });
    expect(avalonLinkPlace(routes, record("one", "other"))).toEqual({ keep: 3, again: false });
    expect(avalonLinkPlace(routes, record("one", "team"))).toEqual({ keep: 1, again: true });
  });

  it("pushes a new AvalonDoc route when v or card differs, preserving edits on the open doc", () => {
    const doc = (extra?: {
      readonly v?: string;
      readonly card?: string;
      readonly section?: string;
    }): AvalonLinkRoute => ({
      name: "AvalonDoc",
      params: { environmentId: "env-1", orgId: "org-1", doc: "D-1", ...extra },
    });
    const routes = [route("Home"), doc(), route("AvalonChat", "chat-1")];

    // Opening Details from a doc card (different v/card) must push instead of resetting latest D-1.
    expect(avalonLinkPlace(routes, doc({ v: "2" }))).toEqual({ keep: 3, again: false });
    expect(avalonLinkPlace(routes, doc({ v: "2", card: "w-1" }))).toEqual({
      keep: 3,
      again: false,
    });

    // Opening the same latest doc with a section reuses the open route so it scrolls in place.
    expect(avalonLinkPlace(routes, doc({ section: "pricing" }))).toEqual({ keep: 1, again: true });

    // A pinned version/card route is only reused when both v and card match.
    const pinnedRoutes = [
      route("Home"),
      doc({ v: "2", card: "w-1" }),
      route("AvalonChat", "chat-1"),
    ];
    expect(avalonLinkPlace(pinnedRoutes, doc({ v: "2", card: "w-2" }))).toEqual({
      keep: 3,
      again: false,
    });
    expect(avalonLinkPlace(pinnedRoutes, doc({ v: "3", card: "w-1" }))).toEqual({
      keep: 3,
      again: false,
    });
    expect(avalonLinkPlace(pinnedRoutes, doc({ v: "2", card: "w-1" }))).toEqual({
      keep: 1,
      again: true,
    });
  });

  it("keeps search results underneath the record", () => {
    expect(opened([route("Home"), route("AvalonSearch")], route("AvalonDoc", "D-1"))).toEqual([
      "Home",
      "AvalonSearch",
      "AvalonDoc:D-1",
    ]);
  });

  it("keeps the edited query beneath even a previously opened result and refreshes it on Back", async () => {
    const states: AvalonSearchState[] = [];
    const search = createAvalonSearch({
      read: async () =>
        AsyncResult.success({ hits: [], indexed: true, asOf: "2026-01-01T00:00:00Z" }),
      schedule: (run) => {
        run();
        return () => {};
      },
      onChange: (state) => states.push(state),
    });
    search.setText("ship");
    search.setText("parcel");
    const doc = route("AvalonDoc", "D-1");
    const stack = opened([route("Home"), doc, route("AvalonSearch")], doc);
    search.suspend();
    expect(states.at(-1)).toMatchObject({ text: "parcel", hits: null });
    expect(stack.slice(0, -1)).toEqual(["Home", "AvalonDoc:D-1", "AvalonSearch"]);
    search.retry();
    await Promise.resolve();
    expect(states.at(-1)).toMatchObject({ text: "parcel", answered: "parcel", loading: false });
  });
});
