import { KinListId, KinPersonId, type KinListDefinition } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { KIN_WORK_DEFAULT_FILTER, type KinWorkNames } from "./kinWork.ts";
import { kinPlaceLists, kinWorkFilterLabel, kinWorkPlaceParam } from "./kinWorkHome.ts";

// Invented people, clients and figures only.
const me = { _tag: "person", personId: KinPersonId.make("invented-owner") } as const;
const names: KinWorkNames = {
  people: new Map([[me.personId, "Invented Owner"]]),
  agents: new Map(),
  me: me.personId,
  zone: "UTC",
};
const list = (id: string, patch: Partial<KinListDefinition> = {}): KinListDefinition => ({
  list: KinListId.make(id),
  name: id as KinListDefinition["name"],
  prefix: "X",
  builtIn: false,
  states: ["open", "waiting", "done", "dropped"],
  stateLabels: {},
  defaultState: "open",
  categories: [],
  fields: [],
  sensitive: true,
  amount: true,
  currency: "INR",
  archivedAt: null,
  rev: 0,
  open: 0,
  ...patch,
});

describe("the places", () => {
  it("opens old Work links where their things now live", () => {
    expect(kinWorkPlaceParam("projects")).toEqual({
      place: "clients",
      projects: true,
      lists: false,
    });
    expect(kinWorkPlaceParam("money")).toEqual({ place: "money", projects: false, lists: false });
    expect(kinWorkPlaceParam("lists")).toEqual({ place: "tasks", projects: false, lists: true });
    // An old Docs link lands on Files.
    expect(kinWorkPlaceParam("docs")).toEqual({ place: "files", projects: false, lists: false });
    expect(kinWorkPlaceParam(undefined)).toEqual({
      place: "tasks",
      projects: false,
      lists: false,
    });
  });
  it("puts beside the docs only the lists Money doesn't already show", () => {
    const leads = list("leads", { archivedAt: "2026-11-01T00:00:00.000Z" });
    expect(
      kinPlaceLists([
        list("invoices"),
        list("expenses"),
        list("subscriptions"),
        list("work", { builtIn: true }),
        leads,
      ]),
    ).toEqual([list("work", { builtIn: true }), leads]);
  });
});

describe("Tasks' one filter", () => {
  it("says nothing on open tasks and names everything else in one chip", () => {
    expect(kinWorkFilterLabel(KIN_WORK_DEFAULT_FILTER, names)).toBeNull();
    expect(
      kinWorkFilterLabel(
        {
          ...KIN_WORK_DEFAULT_FILTER,
          view: "late",
          party: { key: "C-1" as never, title: "Acme Foods" },
          owner: me,
        },
        names,
      ),
    ).toBe("Late · Acme Foods · You");
  });
});
