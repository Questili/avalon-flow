import { AvalonAgentId } from "@t3tools/contracts/avalonChat";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_OLD_PAGES,
  avalonFilesOpen,
  avalonFilesSearchOf,
  type AvalonFilesOpen,
  avalonOldAddress,
  validateAvalonFilesSearch,
} from "./avalonPlaceSearch";
import {
  avalonChatRecordPlace,
  avalonLinkedRecordPlace,
  withAvalonAgentPage,
} from "./avalonPlaces";

// Invented records only.
const params = { environmentId: "env-1", orgId: "org-1" };
const doc = AvalonRecordKey.make("D-4");

describe("avalonOldAddress", () => {
  it("opens the doc or file an old address named, in Files, with its version and section", () => {
    expect(avalonOldAddress({ doc: "D-4", v: 2, section: "pricing", tab: "docs" }, params)).toEqual(
      {
        to: "/avalon/$environmentId/$orgId/files",
        params,
        search: { doc: "D-4", v: 2, section: "pricing" },
        replace: true,
      },
    );
    expect(avalonOldAddress({ file: "F-7" }, params)).toMatchObject({ search: { file: "F-7" } });
  });

  it.each([
    ["a task", { task: "W-12" }, "W-12"],
    ["a client", { client: "C-3" }, "C-3"],
    ["a project", { project: "P-1" }, "P-1"],
    ["a Space's open record", { open: "INV-4" }, "INV-4"],
  ])("sends %s to the record in its Space", (_what, search, record) => {
    expect(avalonOldAddress(search, params)).toEqual({
      to: "/avalon/$environmentId/$orgId/record/$record",
      params: { ...params, record },
      replace: true,
    });
  });

  it.each([{}, { view: "late" }, { task: "" }, { bills: true }])(
    "opens the company's home when nothing it names can open: %o",
    (search) => {
      expect(avalonOldAddress(search, params)).toEqual({
        to: "/avalon/$environmentId/$orgId",
        params,
        replace: true,
      });
    },
  );

  it("knows every page that is gone, and none that is still here", () => {
    for (const gone of ["waiting", "bell", "tasks", "money", "clients", "numbers", "work", "lists"])
      expect(AVALON_OLD_PAGES.has(gone)).toBe(true);
    for (const kept of ["files", "docs", "bills", "chats", "scheduled", "engine", "record"])
      expect(AVALON_OLD_PAGES.has(kept)).toBe(false);
  });
});

describe("a record named in a chat", () => {
  it("routes cards and Files by the viewer's Space, leaving unknown keys to the host", () => {
    const spaces = [
      { space: "sales", kinds: [{ kind: "deals", one: "Deal", many: "Deals", stages: [] }] },
    ];
    const direct = {
      to: "/avalon/$environmentId/$orgId/engine/$space",
      params: { space: "sales" },
      search: { record: "deals:3" },
    };
    expect(avalonLinkedRecordPlace(spaces, "deals:3")).toEqual(direct);
    expect(avalonLinkedRecordPlace(spaces, "W-12", "deals:3")).toEqual(direct);
    expect(avalonLinkedRecordPlace([], "W-12", "deals:3")).toMatchObject({
      to: "/avalon/$environmentId/$orgId/record/$record",
      params: { record: "W-12" },
    });
    expect(avalonLinkedRecordPlace(spaces, "sales:3")).toMatchObject({
      to: "/avalon/$environmentId/$orgId/record/$record",
      params: { record: "sales:3" },
    });
  });

  it("opens a doc in Files, and any other record in its Space", () => {
    expect(avalonChatRecordPlace({ key: "D-4", kind: "doc" })).toMatchObject({
      to: "/avalon/$environmentId/$orgId/files",
      search: { doc: "D-4" },
    });
    expect(avalonChatRecordPlace({ key: "tasks:3", kind: "record", space: "tasks" })).toMatchObject(
      {
        to: "/avalon/$environmentId/$orgId/engine/$space",
        params: { space: "tasks" },
        search: { record: "tasks:3" },
      },
    );
    // An old notice names no Space: the record page finds it.
    expect(avalonChatRecordPlace({ key: "W-12", kind: "task" })).toMatchObject({
      to: "/avalon/$environmentId/$orgId/record/$record",
      params: { record: "W-12" },
    });
  });
});

describe("Files' address", () => {
  it.each<AvalonFilesOpen | null>([
    null,
    { file: "F-2" },
    { doc },
    { doc, version: 3, section: "pricing" as never },
    { doc, changes: { to: 4, from: 2 } },
    { doc, changes: { to: 4 }, history: true },
  ])("reads back what it writes: %o", (open) => {
    expect(avalonFilesOpen(validateAvalonFilesSearch({ ...avalonFilesSearchOf(open) }))).toEqual(
      open,
    );
  });

  it("clears an empty or malformed value rather than keeping it", () => {
    expect(validateAvalonFilesSearch({ doc: "", v: "two", file: "", view: "work" })).toEqual({
      doc: undefined,
      v: undefined,
      file: undefined,
      view: undefined,
    });
  });
});

it("opens an agent's page over the place and closes Settings", () => {
  const agent = AvalonAgentId.make("agent-1");
  expect(withAvalonAgentPage({ folder: "F-1", settings: "team" }, agent)).toEqual({
    folder: "F-1",
    agent,
  });
});
