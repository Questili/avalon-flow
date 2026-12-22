import {
  AvalonAgentId,
  AvalonBillBatchId,
  AvalonListId,
  AvalonRecordKey,
  type AvalonSpaceBlock,
  type AvalonSpaceBody,
} from "@t3tools/contracts";
import {
  avalonComposedIntent,
  avalonSpacePageControls,
} from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_PLACE_PATH,
  avalonPlaceOfWork,
  avalonPlaceHome,
  avalonRecordOf,
  AVALON_SPACE_PATH,
  avalonDealAddress,
  avalonRecordPlace,
  avalonSearchHitPlace,
  avalonSearchOf,
  avalonSpaceRecordAddress,
  avalonTaskAddress,
  validateAvalonAgentSearch,
  validateAvalonPlaceSearch,
  withAvalonAgentPage,
} from "./avalonPlaces";

const key = AvalonRecordKey.make("T-12");
const party = AvalonRecordKey.make("C-3");

it("keeps a composed Space's place: its form opens once, and a narrowing its home can't draw goes to the place's list", () => {
  const body = (blocks: ReadonlyArray<AvalonSpaceBlock>, composed = true): AvalonSpaceBody => ({
    name: "Mine",
    version: 1,
    ...(composed ? { composed: true as const } : {}),
    pages: [{ id: "home", blocks: [...blocks] }],
  });
  const intent = (
    space: string,
    blocks: ReadonlyArray<AvalonSpaceBlock>,
    form?: "new" | "invoice",
  ) =>
    avalonComposedIntent(
      { space, body: body(blocks) },
      avalonSpacePageControls(blocks, []).slots,
      form,
    );
  const queue: AvalonSpaceBlock = { type: "slot", id: "queue", slot: "taskQueue" };
  const projects: AvalonSpaceBlock = { type: "slot", id: "projects", slot: "projectList" };
  const hidden = (block: AvalonSpaceBlock): AvalonSpaceBlock => ({
    type: "container",
    id: "box",
    hidden: true,
    blocks: [block],
  });

  expect(
    avalonComposedIntent({ space: "tasks", body: body([], false) }, new Set(), "new"),
  ).toBeNull();
  expect(intent("tasks", [], "new")).toEqual({ form: "new", narrows: "tasks" });
  expect(intent("tasks", [queue], "new")).toEqual({ form: "new", narrows: null });
  expect(intent("tasks", [hidden(queue)])).toEqual({ form: null, narrows: "tasks" });
  expect(intent("tasks", [], "invoice")?.form).toBeNull();
  expect(intent("money", [], "invoice")).toEqual({ form: "invoice", narrows: null });
  expect(intent("money", [], "new")?.form).toBeNull();
  expect(intent("projects", [queue])).toEqual({ form: null, narrows: "projects" });
  expect(intent("projects", [projects], "new")).toEqual({ form: null, narrows: null });
  // A personal Space stands for no place, so it takes neither.
  expect(intent("mine-notes", [], "new")).toEqual({ form: null, narrows: null });
});

it("does not replace a Clients link with Projects while the chat-only viewer is loading", () => {
  const spaces = [
    { id: "clients", name: "Clients" },
    { id: "projects", name: "Projects" },
  ];
  expect(avalonPlaceHome(spaces, "clients", "clients", null)).toBeUndefined();
  expect(avalonPlaceHome(spaces, "clients", "clients", true)).toBe("clients");
  expect(avalonPlaceHome(spaces, "clients", "clients", false)).toBe("projects");
  expect(avalonPlaceHome(spaces, "clients", "projects", null)).toBe("projects");
  expect(avalonPlaceHome([], "clients", "clients", null)).toBeNull();
});

describe("avalonPlaceOfWork", () => {
  it.each([
    [{}, "tasks", {}],
    [{ show: "tasks" }, "tasks", {}],
    [{ show: "nonsense" }, "tasks", {}],
    [{ show: "clients" }, "clients", {}],
    [{ show: "projects" }, "clients", { tab: "projects" }],
    [{ show: "money" }, "money", {}],
    [{ show: "dates" }, "money", { dates: true }],
    [{ show: "docs" }, "files", {}],
    [{ show: "files" }, "files", {}],
    [{ task: key }, "tasks", { task: key }],
    [{ show: "money", task: key }, "money", { task: key }],
    [{ client: party }, "clients", { client: party }],
    [{ project: party, show: "projects" }, "clients", { project: party }],
    [{ doc: party, section: "s" }, "files", { doc: party, section: "s" }],
    [{ list: AvalonListId.make("invoices") }, "money", { list: "invoices" }],
    [{ list: AvalonListId.make("expenses") }, "money", { list: "expenses" }],
    [{ list: AvalonListId.make("renewals"), show: "lists" }, "tasks", { list: "renewals" }],
    // A record named in the address wins over the part it was shown from.
    [{ show: "dates", client: party }, "clients", { client: party }],
  ] as const)("%j lands on %s", (search, place, kept) => {
    expect(avalonPlaceOfWork(search)).toEqual({ place, search: kept });
  });
});

describe("avalonRecordPlace", () => {
  it.each([
    ["task", "W-1", "tasks", { task: "W-1" }],
    ["client", "C-1", "clients", { client: "C-1" }],
    ["project", "P-1", "clients", { project: "P-1" }],
    ["doc", "D-1", "files", { doc: "D-1" }],
    ["entry", "INV-1", "money", { task: "INV-1" }],
    // A deal's address under Clients, however a message, notice or search names it, forwards to
    // its page in Prospects (`avalonDealAddress`).
    ["entry", "DL-1", "clients", { task: "DL-1" }],
    ["task", "DL-1", "clients", { task: "DL-1" }],
  ] as const)("opens %s %s where it lives", (kind, key, place, search) => {
    expect(avalonRecordPlace({ key, kind })).toEqual({
      to: AVALON_PLACE_PATH[place],
      search,
    });
  });
});

describe("avalonSearchHitPlace", () => {
  it.each([
    ["work", "W-1", null, "tasks", { task: "W-1" }],
    ["work", "DL-1", null, "clients", { task: "DL-1" }],
    ["clients", "C-1", null, "clients", { client: "C-1" }],
    ["projects", "P-1", null, "clients", { project: "P-1" }],
    ["docs", "D-1", "s2", "files", { doc: "D-1", section: "s2" }],
    ["docs", "D-1", null, "files", { doc: "D-1" }],
    ["invoices", "INV-1", null, "money", { task: "INV-1" }],
    ["receipts", "RC-1", null, "money", { task: "RC-1" }],
    ["contacts", "CT-1", null, "tasks", { task: "CT-1" }],
  ] as const)(
    "opens a %s hit %s where a message link to it opens",
    (kind, key, section, place, search) => {
      expect(
        avalonSearchHitPlace({
          kind,
          key,
          section: section === null ? null : { id: section },
          clientKey: null,
        }),
      ).toEqual({
        to: AVALON_PLACE_PATH[place],
        search,
      });
    },
  );

  it("opens a contact on its client's page", () => {
    expect(
      avalonSearchHitPlace({ kind: "contacts", key: "CT-2", section: null, clientKey: "C-1" }),
    ).toEqual({ to: AVALON_PLACE_PATH.clients, search: { client: "C-1" } });
  });

  it("leaves memory to Settings", () => {
    expect(
      avalonSearchHitPlace({ kind: "memory", key: "memory:1", section: null, clientKey: null }),
    ).toBeNull();
  });
});

describe("avalonDealAddress", () => {
  const deal = AvalonRecordKey.make("DL-1");
  it.each([
    // The old Deals tab, with or without a deal open on it, and a deal opened over any place.
    [{ tab: "deals" }, { to: AVALON_SPACE_PATH, search: {} }],
    [
      { tab: "deals", task: deal },
      { to: AVALON_SPACE_PATH, search: { page: "deal", open: deal } },
    ],
    [{ task: deal }, { to: AVALON_SPACE_PATH, search: { page: "deal", open: deal } }],
    // Anything else stays where it is.
    [{ task: AvalonRecordKey.make("W-1") }, null],
    [{ tab: "projects" }, null],
    [{}, null],
  ] as const)("forwards %j to %j", (search, to) => {
    expect(avalonDealAddress(search)).toEqual(to);
  });
});

describe("avalonSpaceRecordAddress", () => {
  const spaces = [
    { id: "tasks", name: "Tasks" },
    { id: "clients", name: "Clients" },
    { id: "projects", name: "Projects" },
  ];
  const task = AvalonRecordKey.make("W-4");
  const project = AvalonRecordKey.make("P-2");
  it.each([
    // One task, client or project opens in its Space, whichever place the address named.
    [{ task }, { space: "tasks", page: "task", open: task }],
    [{ client: party }, { space: "clients", page: "client", open: party }],
    [
      { project, tab: "projects" },
      { space: "projects", page: "project", open: project },
    ],
    // Entries, stacked records, dialogs, malformed links and Money's own pages keep the place.
    [{ task: AvalonRecordKey.make("INV-1") }, null],
    [{ client: party, task }, null],
    [{ task, open: "search" }, null],
    [{ task, invalidLink: "doc" }, null],
    [{ money: "bank" }, null],
    [{}, null],
  ] as const)("sends %j to %j", (search, to) => {
    expect(avalonSpaceRecordAddress(search, spaces, true, false)).toEqual(to);
  });

  it("waits for access, and keeps the place without the Space, Clients or its section", () => {
    expect(avalonSpaceRecordAddress({ task }, null, true, false)).toBeUndefined();
    expect(avalonSpaceRecordAddress({ client: party }, spaces, null, false)).toBeUndefined();
    expect(avalonSpaceRecordAddress({ client: party }, spaces, false, false)).toBeNull();
    expect(avalonSpaceRecordAddress({ client: party }, spaces, true, true)).toBeNull();
    expect(
      avalonSpaceRecordAddress({ task }, [{ ...spaces[0]!, archived: true }], true, false),
    ).toBeNull();
    expect(avalonSpaceRecordAddress({ project }, spaces.slice(0, 2), true, false)).toBeNull();
  });
});

describe("place addresses", () => {
  it("reads back every record it writes", () => {
    const records = [
      { party },
      { project: party },
      { list: AvalonListId.make("renewals") },
      { dates: true },
      { subscriptions: true },
      { bills: null },
      { bills: AvalonBillBatchId.make("b-3f9a") },
      { money: "bank" },
      { money: "entries", figure: '["partners.owed","person","p-1"]\nInvented Partner' },
      { doc: party, version: 2, section: "s", changes: { to: 3, from: 1 }, history: true },
    ] as const;
    for (const record of records)
      expect(avalonRecordOf(validateAvalonPlaceSearch({ ...avalonSearchOf(record) }))).toEqual(
        record,
      );
  });

  it.each([
    ["tasks", {}, "/avalon/$environmentId/$orgId/tasks", {}],
    [
      "money",
      { list: AvalonListId.make("invoices") },
      "/avalon/$environmentId/$orgId/money",
      {
        list: "invoices",
      },
    ],
    [
      "clients",
      { client: party, tab: "projects" },
      "/avalon/$environmentId/$orgId/clients",
      {
        client: party,
        tab: "projects",
      },
    ],
    ["files", { doc: party, v: 2 }, "/avalon/$environmentId/$orgId/files", { doc: party, v: 2 }],
    // Files keeps the folder a doc was opened from, so closing the task leaves it there.
    [
      "files",
      { folder: "F-4" as never, file: "F-9" as never },
      "/avalon/$environmentId/$orgId/files",
      { file: "F-9", folder: "F-4" },
    ],
    // The Projects tab is the Clients place's alone, and a dialog closes as a task opens.
    [
      "tasks",
      { project: party, tab: "projects", open: "search" },
      "/avalon/$environmentId/$orgId/tasks",
      {
        project: party,
      },
    ],
  ] as const)(
    "opens a task over %s %j, and closing it removes only the task",
    (place, search, to, under) => {
      const other = AvalonRecordKey.make("T-13");
      expect(avalonTaskAddress(place, search, key)).toEqual({
        to,
        search: { ...under, task: key },
      });
      expect(avalonTaskAddress(place, { ...search, task: other }, key)).toEqual({
        to,
        search: { ...under, task: key },
      });
      expect(avalonTaskAddress(place, { ...search, task: key }, null)).toEqual({
        to,
        search: under,
      });
    },
  );

  it.each(["new", "search", "import", "invoice", "expense"])(
    "keeps the dialog %s an address asks for, and drops one it doesn't know",
    (open) => {
      expect(validateAvalonPlaceSearch({ open })).toEqual({ open });
      expect(validateAvalonPlaceSearch({ open: `${open}s` })).toEqual({ open: undefined });
    },
  );

  it("opens a retired Docs view link without selecting a view or a record", () => {
    const search = validateAvalonPlaceSearch({ view: "map" });
    expect(search).toEqual({});
    expect(avalonRecordOf(search)).toBeNull();
    expect(avalonPlaceOfWork({ ...search, show: "docs" })).toEqual({ place: "files", search: {} });
  });

  it("drops what isn't a record key or a version", () => {
    expect(
      validateAvalonPlaceSearch({
        task: "",
        v: "0",
        changes: -1,
        dates: "yes",
        history: "1",
        open: "sheet",
        tab: "clients",
      }),
    ).toEqual({});
  });

  it("reads bills with no value as every batch, and a value that is no batch as no place", () => {
    // The router hands a route its validated search over the raw one, so both reach `avalonRecordOf`.
    const placeOf = (raw: Record<string, unknown>) =>
      avalonRecordOf(Object.assign({}, raw, validateAvalonPlaceSearch(raw)));
    expect(placeOf({ bills: "" })).toEqual({ bills: null });
    expect(placeOf({ bills: true })).toEqual({ bills: null });
    expect(placeOf({ bills: "b-3f9a" })).toEqual({ bills: "b-3f9a" });
    expect(placeOf({ bills: 5 })).toBeNull();
    expect(placeOf({ bills: "x".repeat(81) })).toBeNull();
    // A Money page is one it knows, and a partner's page names its figure.
    expect(placeOf({ money: "bank", figure: "kept only on entries" })).toEqual({ money: "bank" });
    expect(placeOf({ money: "entries" })).toBeNull();
    expect(placeOf({ money: "why" })).toBeNull();
  });

  it("clears empty and malformed doc, task and client params under the router's merge", () => {
    const merged = (raw: Record<string, unknown>) =>
      Object.assign({}, raw, validateAvalonPlaceSearch(raw));
    // Empty values behave as no param.
    for (const raw of [{ doc: "" }, { task: "" }, { client: "" }, { project: "" }]) {
      const search = merged(raw);
      expect(search).toEqual({});
      expect(avalonRecordOf(search)).toBeNull();
    }
    // Malformed non-empty values are cleared and flagged once by validateSearch, surviving
    // TanStack Router's second validation pass during buildLocation.
    const badDoc = merged({ doc: "not-a-key" });
    expect(badDoc).toEqual({ invalidLink: "doc" });
    expect(merged(badDoc)).toEqual({ invalidLink: "doc" });
    expect(avalonRecordOf(badDoc)).toBeNull();
    expect(merged({ task: 123 })).toEqual({ invalidLink: "task" });
    expect(merged({ client: "bad" })).toEqual({ invalidLink: "client" });
    expect(avalonRecordOf(merged({ client: "bad" }))).toBeNull();
    expect(merged({ invalidLink: "bogus" })).toEqual({});
    expect(Object.assign({}, { agent: "" }, validateAvalonAgentSearch({ agent: "" }))).toEqual({});
  });

  it("opens an agent's page over the place and closes Settings", () => {
    const agent = AvalonAgentId.make("lead-finance");
    expect(validateAvalonAgentSearch({ agent: "lead-finance" })).toEqual({ agent });
    expect(validateAvalonAgentSearch({ agent: "" })).toEqual({});
    expect(withAvalonAgentPage({ task: key, settings: "agents" }, agent)).toEqual({
      task: key,
      agent,
    });
  });
});
