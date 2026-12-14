import {
  EnvironmentId,
  KinOrgId,
  KinRecordKey,
  type KinSpaceBlock,
  type KinSpaceList,
  type KinSpacePage,
  type KinSpaceRecordSlot,
  type KinSpaceRow,
  type KinSpaceView,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinSpaceRecordActionScope,
  kinSpaceRecordPanel,
  kinSpacePageRecord,
  kinSpaceParentField,
  kinSpaceRecordActionTarget,
  type KinSpaceRecordActionInput,
} from "./kinSpaceRecordActions.ts";

const ENV = EnvironmentId.make("host-a");
const ORG = KinOrgId.make("org-1");

function makeRow(key: string): KinSpaceRow {
  return {
    key: KinRecordKey.make(key),
    rev: 1,
    values: { title: "Record title" },
    can: { edit: true, remove: false },
  };
}

function makeInput(options: {
  readonly list?: KinSpaceList;
  readonly slot?: KinSpaceRecordSlot;
  readonly rowKey?: string;
  readonly param?: string | undefined;
  readonly openKey?: KinRecordKey | null;
  readonly me?: string;
  readonly pages?: ReadonlyArray<KinSpacePage>;
  readonly opened?: KinSpaceView["opened"];
}): KinSpaceRecordActionInput {
  const list = options.list ?? "work";
  const slot = options.slot ?? "taskActions";
  const rowKey = options.rowKey ?? "W-12";
  const row = makeRow(rowKey);
  return {
    param: "param" in options ? options.param : rowKey,
    openKey: "openKey" in options ? (options.openKey ?? null) : KinRecordKey.make(rowKey),
    view: {
      me: options.me ?? "person:owner",
      body: {
        name: "Custom",
        version: 1,
        pages: options.pages ?? [
          {
            id: "detail",
            param: "key",
            blocks: [
              { type: "record", id: "rec", list, fields: ["title"] },
              { type: "slot", id: "act", slot },
            ],
          },
        ],
      },
      ...("opened" in options
        ? options.opened === undefined
          ? {}
          : { opened: options.opened }
        : { opened: [{ list, row }] }),
    },
  };
}

describe("kinSpaceRecordActions", () => {
  it("binds the name to the active visible record, not its first field, slot, or a saved string", () => {
    const block = {
      id: "customer",
      type: "record",
      list: "clients",
      fields: ["notes", "title"],
    } as const;
    const page = { id: "client", title: "Details", param: "key", blocks: [block] } as const;
    const hidden = {
      id: "hidden",
      param: "key",
      blocks: [
        { type: "container", id: "group", hidden: true, blocks: [{ ...block, id: "parked" }] },
      ],
    } as const;
    const notes = {
      id: "notes",
      param: "key",
      blocks: [{ ...block, id: "memo", fields: ["notes"] }],
    } as const;
    const input = makeInput({ rowKey: "C-8", list: "clients", pages: [page, hidden, notes] });
    const renamed = {
      ...input,
      view: {
        ...input.view,
        opened: [
          {
            list: "clients" as const,
            row: { ...makeRow("C-8"), values: { title: "Renamed", notes: "Private text" } },
          },
        ],
      },
    };
    expect(kinSpacePageRecord(input, page)).toMatchObject({ title: "Record title", panel: null });
    expect(kinSpacePageRecord(renamed, block)?.title).toBe("Renamed");
    expect(kinSpacePageRecord(renamed, notes)?.title).toBeNull();
    expect(kinSpacePageRecord(renamed, hidden)).toBeNull();
    expect(kinSpacePageRecord({ ...renamed, openPage: notes.id }, page)).toBeNull();
    expect(kinSpacePageRecord({ ...renamed, param: "C-9" }, page)).toBeNull();
    expect(kinSpacePageRecord({ ...renamed, view: { ...renamed.view, me: "" } }, page)).toBeNull();
    expect(
      kinSpacePageRecord({ ...renamed, view: { ...renamed.view, opened: [] } }, page),
    ).toBeNull();
    expect(
      kinSpacePageRecord(
        {
          ...renamed,
          view: { ...renamed.view, opened: [...renamed.view.opened, ...renamed.view.opened] },
        },
        page,
      ),
    ).toBeNull();
  });

  it("omits a parent link only when the page names it and every row must belong to it", () => {
    const record = { type: "record", id: "client", list: "clients", fields: ["title"] } as const;
    const field = {
      kind: "link",
      to: "clients",
      name: "party",
      label: "Client",
      writes: false,
    } as const;
    const block = {
      type: "list",
      id: "tasks",
      layout: "rows",
      columns: ["title"],
      source: { list: "work", where: [{ field: "party", op: "is", value: "$param.key" }] },
    } as const;
    const input = makeInput({
      list: "clients",
      rowKey: "C-91",
      pages: [{ id: "account", param: "key", blocks: [record, block] }],
    });
    expect(kinSpaceParentField(input, block, [field])).toBe("party");
    expect(
      kinSpaceParentField(input, { ...block, source: { list: "work" } }, [field]),
    ).toBeUndefined();
    expect(kinSpaceParentField({ ...input, openKey: null }, block, [field])).toBeUndefined();
    expect(kinSpaceParentField(input, block, [{ ...field, to: "projects" }])).toBeUndefined();
  });

  it("gives the native panel the heading only for its own opened, visible record block", () => {
    const record = { id: "client", type: "record", list: "clients", fields: ["title"] } as const;
    const slot = { id: "panel", type: "slot", slot: "clientActions" } as const;
    const other = { ...record, id: "plain" };
    const input = makeInput({
      list: "clients",
      rowKey: "C-7",
      pages: [
        { id: "plain-page", param: "key", blocks: [other] },
        {
          id: "full-page",
          param: "key",
          blocks: [record, { id: "group", type: "container", blocks: [slot] }],
        },
      ],
    });
    expect(kinSpaceRecordPanel(input, record)).toBe("clientActions");
    expect(kinSpaceRecordPanel(input, other)).toBeNull();
    expect(kinSpaceRecordPanel({ ...input, openKey: null }, record)).toBeNull();
    expect(
      kinSpaceRecordPanel({ ...input, view: { ...input.view, opened: [] } }, record),
    ).toBeNull();
    expect(kinSpaceRecordPanel({ ...input, view: { ...input.view, me: "" } }, record)).toBeNull();
  });

  it("resolves all five record action slots for matching opened records on visible key pages", () => {
    expect(
      kinSpaceRecordActionTarget(
        makeInput({ list: "work", slot: "taskActions", rowKey: "W-12" }),
        "taskActions",
      ),
    ).toEqual({ slot: "taskActions", key: "W-12", list: "work" });

    expect(
      kinSpaceRecordActionTarget(
        makeInput({ list: "projects", slot: "projectActions", rowKey: "P-4" }),
        "projectActions",
      ),
    ).toEqual({ slot: "projectActions", key: "P-4", list: "projects" });

    expect(
      kinSpaceRecordActionTarget(
        makeInput({ list: "clients", slot: "clientActions", rowKey: "C-9" }),
        "clientActions",
      ),
    ).toEqual({ slot: "clientActions", key: "C-9", list: "clients" });

    expect(
      kinSpaceRecordActionTarget(
        makeInput({ list: "invoices", slot: "invoiceActions", rowKey: "INV-3" }),
        "invoiceActions",
      ),
    ).toEqual({ slot: "invoiceActions", key: "INV-3", list: "invoices" });

    expect(
      kinSpaceRecordActionTarget(
        makeInput({ list: "list:expenses", slot: "entryActions", rowKey: "E-7" }),
        "entryActions",
      ),
    ).toEqual({ slot: "entryActions", key: "E-7", list: "list:expenses", register: "expenses" });
  });

  it("supports visible record and slot blocks nested inside visible containers", () => {
    const nested = makeInput({
      list: "work",
      slot: "taskActions",
      rowKey: "W-12",
      pages: [
        {
          id: "detail",
          param: "key",
          blocks: [
            {
              type: "container",
              id: "outer",
              blocks: [
                {
                  type: "container",
                  id: "inner-rec",
                  blocks: [{ type: "record", id: "rec", list: "work", fields: ["title"] }],
                },
                {
                  type: "container",
                  id: "inner-act",
                  blocks: [{ type: "slot", id: "act", slot: "taskActions" }],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(kinSpaceRecordActionTarget(nested, "taskActions")).toEqual({
      slot: "taskActions",
      key: "W-12",
      list: "work",
    });
  });

  it("refuses missing/invalid params, mismatched or null openKey, missing viewer, absent opened rows, wrong lists, and invalid or hidden placement", () => {
    const hiddenRecordContainer: KinSpaceBlock = {
      type: "container",
      id: "wrap-rec",
      hidden: true,
      blocks: [{ type: "record", id: "rec", list: "work", fields: ["title"] }],
    };
    const hiddenSlotContainer: KinSpaceBlock = {
      type: "container",
      id: "wrap-slot",
      hidden: true,
      blocks: [{ type: "slot", id: "act", slot: "taskActions" }],
    };

    const cases: ReadonlyArray<{
      readonly name: string;
      readonly slot: KinSpaceRecordSlot;
      readonly input: KinSpaceRecordActionInput;
    }> = [
      {
        name: "missing param",
        slot: "taskActions",
        input: makeInput({ param: undefined }),
      },
      {
        name: "empty param",
        slot: "taskActions",
        input: makeInput({ param: "" }),
      },
      {
        name: "invalid key format",
        slot: "taskActions",
        input: makeInput({ param: "not a key!", openKey: null }),
      },
      {
        name: "invalid key format even when openKey matches raw string",
        slot: "taskActions",
        input: makeInput({
          param: "not a key!",
          openKey: "not a key!" as KinRecordKey,
        }),
      },
      {
        name: "openKey is null",
        slot: "taskActions",
        input: makeInput({ param: "W-12", openKey: null }),
      },
      {
        name: "openKey mismatches param",
        slot: "taskActions",
        input: makeInput({ param: "W-12", openKey: KinRecordKey.make("W-99") }),
      },
      {
        name: "empty viewer me",
        slot: "taskActions",
        input: makeInput({ me: "   " }),
      },
      {
        name: "absent from view.opened (no first-page fallback)",
        slot: "taskActions",
        input: makeInput({ opened: undefined }),
      },
      {
        name: "empty view.opened array",
        slot: "taskActions",
        input: makeInput({ opened: [] }),
      },
      {
        name: "view.opened holds different key",
        slot: "taskActions",
        input: makeInput({
          param: "W-12",
          openKey: KinRecordKey.make("W-12"),
          opened: [{ list: "work", row: makeRow("W-99") }],
        }),
      },
      {
        name: "wrong list for taskActions",
        slot: "taskActions",
        input: makeInput({ list: "clients", slot: "taskActions", rowKey: "C-1" }),
      },
      {
        name: "invoice opened in entryActions slot",
        slot: "entryActions",
        input: makeInput({ list: "invoices", slot: "entryActions", rowKey: "INV-1" }),
      },
      {
        name: "custom register opened in invoiceActions slot",
        slot: "invoiceActions",
        input: makeInput({ list: "list:expenses", slot: "invoiceActions", rowKey: "E-1" }),
      },
      {
        name: "entryActions opened register differs from key page record register",
        slot: "entryActions",
        input: makeInput({
          list: "list:expenses",
          slot: "entryActions",
          rowKey: "V-1",
          opened: [{ list: "list:site_visits", row: makeRow("V-1") }],
        }),
      },
      {
        name: "page lacks param:key",
        slot: "taskActions",
        input: makeInput({
          pages: [
            {
              id: "home",
              blocks: [
                { type: "record", id: "rec", list: "work", fields: ["title"] },
                { type: "slot", id: "act", slot: "taskActions" },
              ],
            },
          ],
        }),
      },
      {
        name: "key page omits slot block",
        slot: "taskActions",
        input: makeInput({
          pages: [
            {
              id: "detail",
              param: "key",
              blocks: [{ type: "record", id: "rec", list: "work", fields: ["title"] }],
            },
          ],
        }),
      },
      {
        name: "key page omits record block",
        slot: "taskActions",
        input: makeInput({
          pages: [
            {
              id: "detail",
              param: "key",
              blocks: [{ type: "slot", id: "act", slot: "taskActions" }],
            },
          ],
        }),
      },
      {
        name: "record block is hidden",
        slot: "taskActions",
        input: makeInput({
          pages: [
            {
              id: "detail",
              param: "key",
              blocks: [
                { type: "record", id: "rec", list: "work", fields: ["title"], hidden: true },
                { type: "slot", id: "act", slot: "taskActions" },
              ],
            },
          ],
        }),
      },
      {
        name: "record block is inside hidden container",
        slot: "taskActions",
        input: makeInput({
          pages: [
            {
              id: "detail",
              param: "key",
              blocks: [hiddenRecordContainer, { type: "slot", id: "act", slot: "taskActions" }],
            },
          ],
        }),
      },
      {
        name: "slot block is hidden",
        slot: "taskActions",
        input: makeInput({
          pages: [
            {
              id: "detail",
              param: "key",
              blocks: [
                { type: "record", id: "rec", list: "work", fields: ["title"] },
                { type: "slot", id: "act", slot: "taskActions", hidden: true },
              ],
            },
          ],
        }),
      },
      {
        name: "slot block is inside hidden container",
        slot: "taskActions",
        input: makeInput({
          pages: [
            {
              id: "detail",
              param: "key",
              blocks: [
                { type: "record", id: "rec", list: "work", fields: ["title"] },
                hiddenSlotContainer,
              ],
            },
          ],
        }),
      },
      {
        name: "record and slot are split across two different key pages",
        slot: "taskActions",
        input: makeInput({
          pages: [
            {
              id: "record-only",
              param: "key",
              blocks: [{ type: "record", id: "rec", list: "work", fields: ["title"] }],
            },
            {
              id: "slot-only",
              param: "key",
              blocks: [{ type: "slot", id: "act", slot: "taskActions" }],
            },
          ],
        }),
      },
      {
        name: "entryActions opened register page omits slot even when another register page has one",
        slot: "entryActions",
        input: makeInput({
          list: "list:site_visits",
          slot: "entryActions",
          rowKey: "V-5",
          pages: [
            {
              id: "expenses",
              param: "key",
              blocks: [
                { type: "record", id: "r-exp", list: "list:expenses", fields: ["title"] },
                { type: "slot", id: "a-exp", slot: "entryActions" },
              ],
            },
            {
              id: "visits",
              param: "key",
              blocks: [
                { type: "record", id: "r-vis", list: "list:site_visits", fields: ["title"] },
              ],
            },
          ],
        }),
      },
      {
        name: "ambiguous matching opened entries across two different registers",
        slot: "entryActions",
        input: makeInput({
          list: "list:expenses",
          slot: "entryActions",
          rowKey: "E-7",
          opened: [
            { list: "list:expenses", row: makeRow("E-7") },
            { list: "list:site_visits", row: makeRow("E-7") },
          ],
          pages: [
            {
              id: "expenses",
              param: "key",
              blocks: [
                { type: "record", id: "r-exp", list: "list:expenses", fields: ["title"] },
                { type: "slot", id: "a-exp", slot: "entryActions" },
              ],
            },
            {
              id: "visits",
              param: "key",
              blocks: [
                { type: "record", id: "r-vis", list: "list:site_visits", fields: ["title"] },
                { type: "slot", id: "a-vis", slot: "entryActions" },
              ],
            },
          ],
        }),
      },
    ];

    for (const item of cases) {
      expect(kinSpaceRecordActionTarget(item.input, item.slot), item.name).toBeNull();
    }
  });

  it("resolves only the currently opened record's slot when a space has multiple record pages", () => {
    const pages: ReadonlyArray<KinSpacePage> = [
      {
        id: "task",
        param: "key",
        blocks: [
          { type: "record", id: "r-task", list: "work", fields: ["title"] },
          { type: "slot", id: "a-task", slot: "taskActions" },
        ],
      },
      {
        id: "client",
        param: "key",
        blocks: [
          { type: "record", id: "r-client", list: "clients", fields: ["title"] },
          { type: "slot", id: "a-client", slot: "clientActions" },
        ],
      },
    ];
    const clientInput = makeInput({ list: "clients", rowKey: "C-42", pages });
    expect(kinSpaceRecordActionTarget(clientInput, "clientActions")).toEqual({
      slot: "clientActions",
      key: "C-42",
      list: "clients",
    });
    expect(kinSpaceRecordActionTarget(clientInput, "taskActions")).toBeNull();
  });

  it("isolates mount scope across host, org, viewer, slot, list and key without colon collisions", () => {
    const taskTarget = {
      slot: "taskActions" as const,
      key: KinRecordKey.make("W-12"),
      list: "work" as const,
    };
    const otherKeyTarget = {
      slot: "taskActions" as const,
      key: KinRecordKey.make("W-13"),
      list: "work" as const,
    };
    const expenseTarget = {
      slot: "entryActions" as const,
      key: KinRecordKey.make("W-12"),
      list: "list:expenses" as const,
      register: "expenses",
    };

    const base = kinSpaceRecordActionScope(
      { target: { environmentId: ENV, orgId: ORG }, view: { me: "person:alice" } },
      taskTarget,
    );
    const otherViewer = kinSpaceRecordActionScope(
      { target: { environmentId: ENV, orgId: ORG }, view: { me: "person:bob" } },
      taskTarget,
    );
    const otherOrg = kinSpaceRecordActionScope(
      {
        target: { environmentId: ENV, orgId: KinOrgId.make("org-2") },
        view: { me: "person:alice" },
      },
      taskTarget,
    );
    const otherHost = kinSpaceRecordActionScope(
      {
        target: { environmentId: EnvironmentId.make("host-b"), orgId: ORG },
        view: { me: "person:alice" },
      },
      taskTarget,
    );
    const otherList = kinSpaceRecordActionScope(
      { target: { environmentId: ENV, orgId: ORG }, view: { me: "person:alice" } },
      expenseTarget,
    );
    const otherKey = kinSpaceRecordActionScope(
      { target: { environmentId: ENV, orgId: ORG }, view: { me: "person:alice" } },
      otherKeyTarget,
    );

    expect(new Set([base, otherViewer, otherOrg, otherHost, otherList, otherKey]).size).toBe(6);

    const colonA = kinSpaceRecordActionScope(
      {
        target: { environmentId: EnvironmentId.make("a:b"), orgId: KinOrgId.make("c") },
        view: { me: "person:alice" },
      },
      taskTarget,
    );
    const colonB = kinSpaceRecordActionScope(
      {
        target: { environmentId: EnvironmentId.make("a"), orgId: KinOrgId.make("b:c") },
        view: { me: "person:alice" },
      },
      taskTarget,
    );
    expect(colonA).not.toBe(colonB);
  });
});
