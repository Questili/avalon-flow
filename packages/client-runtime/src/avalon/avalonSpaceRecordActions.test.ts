import {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonSpaceBlock,
  type AvalonSpaceList,
  type AvalonSpacePage,
  type AvalonSpaceRecordSlot,
  type AvalonSpaceRow,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonSpaceRecordActionScope,
  avalonSpaceRecordPanel,
  avalonSpacePageRecord,
  avalonSpaceParentField,
  avalonSpaceRecordActionTarget,
  type AvalonSpaceRecordActionInput,
} from "./avalonSpaceRecordActions.ts";

function makeRow(key: string): AvalonSpaceRow {
  return {
    key: AvalonRecordKey.make(key),
    rev: 1,
    values: { title: "Record title" },
    can: { edit: true, remove: false },
  };
}

function makeInput(options: {
  readonly list?: AvalonSpaceList;
  readonly slot?: AvalonSpaceRecordSlot;
  readonly rowKey?: string;
  readonly param?: string | undefined;
  readonly openKey?: AvalonRecordKey | null;
  readonly me?: string;
  readonly pages?: ReadonlyArray<AvalonSpacePage>;
  readonly opened?: AvalonSpaceView["opened"];
}): AvalonSpaceRecordActionInput {
  const list = options.list ?? "work";
  const slot = options.slot ?? "taskActions";
  const rowKey = options.rowKey ?? "W-12";
  const row = makeRow(rowKey);
  return {
    param: "param" in options ? options.param : rowKey,
    openKey: "openKey" in options ? (options.openKey ?? null) : AvalonRecordKey.make(rowKey),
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

describe("avalonSpaceRecordActions", () => {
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
    expect(avalonSpacePageRecord(input, page)).toMatchObject({
      title: "Record title",
      panel: null,
    });
    expect(avalonSpacePageRecord(renamed, block)?.title).toBe("Renamed");
    expect(avalonSpacePageRecord(renamed, notes)?.title).toBeNull();
    expect(avalonSpacePageRecord(renamed, hidden)).toBeNull();
    expect(avalonSpacePageRecord({ ...renamed, openPage: notes.id }, page)).toBeNull();
    expect(avalonSpacePageRecord({ ...renamed, param: "C-9" }, page)).toBeNull();
    expect(
      avalonSpacePageRecord({ ...renamed, view: { ...renamed.view, me: "" } }, page),
    ).toBeNull();
    expect(
      avalonSpacePageRecord({ ...renamed, view: { ...renamed.view, opened: [] } }, page),
    ).toBeNull();
    expect(
      avalonSpacePageRecord(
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
    expect(avalonSpaceParentField(input, block, [field])).toBe("party");
    expect(
      avalonSpaceParentField(input, { ...block, source: { list: "work" } }, [field]),
    ).toBeUndefined();
    expect(avalonSpaceParentField({ ...input, openKey: null }, block, [field])).toBeUndefined();
    expect(avalonSpaceParentField(input, block, [{ ...field, to: "projects" }])).toBeUndefined();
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
    expect(avalonSpaceRecordPanel(input, record)).toBe("clientActions");
    expect(avalonSpaceRecordPanel(input, other)).toBeNull();
    expect(avalonSpaceRecordPanel({ ...input, openKey: null }, record)).toBeNull();
    expect(
      avalonSpaceRecordPanel({ ...input, view: { ...input.view, opened: [] } }, record),
    ).toBeNull();
    expect(
      avalonSpaceRecordPanel({ ...input, view: { ...input.view, me: "" } }, record),
    ).toBeNull();
  });

  it.each([
    ["work", "taskActions", "W-12", { slot: "taskActions", key: "W-12", list: "work" }],
    ["projects", "projectActions", "P-4", { slot: "projectActions", key: "P-4", list: "projects" }],
    ["clients", "clientActions", "C-9", { slot: "clientActions", key: "C-9", list: "clients" }],
    [
      "invoices",
      "invoiceActions",
      "INV-3",
      { slot: "invoiceActions", key: "INV-3", list: "invoices" },
    ],
    [
      "list:expenses",
      "entryActions",
      "E-7",
      { slot: "entryActions", key: "E-7", list: "list:expenses", register: "expenses" },
    ],
  ] as const)(
    "resolves %s / %s for a matching opened record on a visible key page",
    (list, slot, rowKey, expected) => {
      expect(avalonSpaceRecordActionTarget(makeInput({ list, slot, rowKey }), slot)).toEqual(
        expected,
      );
    },
  );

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
    expect(avalonSpaceRecordActionTarget(nested, "taskActions")).toEqual({
      slot: "taskActions",
      key: "W-12",
      list: "work",
    });
  });

  it("refuses missing/invalid params, mismatched or null openKey, missing viewer, absent opened rows, wrong lists, and invalid or hidden placement", () => {
    const rec = (list: AvalonSpaceList = "work", id = "rec"): AvalonSpaceBlock => ({
      type: "record",
      id,
      list,
      fields: ["title"],
    });
    const act = (
      slot: AvalonSpaceRecordSlot = "taskActions",
      id = "act",
      hidden?: boolean,
    ): AvalonSpaceBlock => ({
      type: "slot",
      id,
      slot,
      ...(hidden ? { hidden: true } : {}),
    });
    const keyPage = (blocks: ReadonlyArray<AvalonSpaceBlock>, id = "detail"): AvalonSpacePage => ({
      id,
      param: "key",
      blocks,
    });

    const cases: ReadonlyArray<{
      readonly name: string;
      readonly slot: AvalonSpaceRecordSlot;
      readonly input: AvalonSpaceRecordActionInput;
    }> = [
      { name: "missing param", slot: "taskActions", input: makeInput({ param: undefined }) },
      { name: "empty param", slot: "taskActions", input: makeInput({ param: "" }) },
      {
        name: "invalid key format even when openKey matches raw string",
        slot: "taskActions",
        input: makeInput({ param: "not a key!", openKey: "not a key!" as AvalonRecordKey }),
      },
      {
        name: "openKey is null",
        slot: "taskActions",
        input: makeInput({ param: "W-12", openKey: null }),
      },
      {
        name: "openKey mismatches param",
        slot: "taskActions",
        input: makeInput({ param: "W-12", openKey: AvalonRecordKey.make("W-99") }),
      },
      { name: "empty viewer me", slot: "taskActions", input: makeInput({ me: "   " }) },
      {
        name: "absent from view.opened (no first-page fallback)",
        slot: "taskActions",
        input: makeInput({ opened: undefined }),
      },
      {
        name: "view.opened holds different key",
        slot: "taskActions",
        input: makeInput({
          param: "W-12",
          openKey: AvalonRecordKey.make("W-12"),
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
        input: makeInput({ pages: [{ id: "home", blocks: [rec(), act()] }] }),
      },
      {
        name: "key page omits slot block",
        slot: "taskActions",
        input: makeInput({ pages: [keyPage([rec()])] }),
      },
      {
        name: "key page omits record block",
        slot: "taskActions",
        input: makeInput({ pages: [keyPage([act()])] }),
      },
      {
        name: "record block is hidden",
        slot: "taskActions",
        input: makeInput({ pages: [keyPage([{ ...rec(), hidden: true }, act()])] }),
      },
      {
        name: "record block is inside hidden container",
        slot: "taskActions",
        input: makeInput({
          pages: [
            keyPage([{ type: "container", id: "wrap-rec", hidden: true, blocks: [rec()] }, act()]),
          ],
        }),
      },
      {
        name: "slot block is hidden",
        slot: "taskActions",
        input: makeInput({ pages: [keyPage([rec(), act("taskActions", "act", true)])] }),
      },
      {
        name: "slot block is inside hidden container",
        slot: "taskActions",
        input: makeInput({
          pages: [
            keyPage([rec(), { type: "container", id: "wrap-act", hidden: true, blocks: [act()] }]),
          ],
        }),
      },
      {
        name: "record and slot are split across two different key pages",
        slot: "taskActions",
        input: makeInput({
          pages: [keyPage([rec()], "record-only"), keyPage([act()], "slot-only")],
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
            keyPage([rec("list:expenses", "r-exp"), act("entryActions", "a-exp")], "expenses"),
            keyPage([rec("list:site_visits", "r-vis")], "visits"),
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
            keyPage([rec("list:expenses", "r-exp"), act("entryActions", "a-exp")], "expenses"),
            keyPage([rec("list:site_visits", "r-vis"), act("entryActions", "a-vis")], "visits"),
          ],
        }),
      },
    ];

    for (const item of cases) {
      expect(avalonSpaceRecordActionTarget(item.input, item.slot), item.name).toBeNull();
    }
  });

  it("resolves only the currently opened record's slot when a space has multiple record pages", () => {
    const pages: ReadonlyArray<AvalonSpacePage> = [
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
    expect(avalonSpaceRecordActionTarget(clientInput, "clientActions")).toEqual({
      slot: "clientActions",
      key: "C-42",
      list: "clients",
    });
    expect(avalonSpaceRecordActionTarget(clientInput, "taskActions")).toBeNull();
  });

  it("isolates mount scope across host, org, viewer, slot, list and key without colon collisions", () => {
    const task = {
      slot: "taskActions" as const,
      key: AvalonRecordKey.make("W-12"),
      list: "work" as const,
    };
    const scope = (
      env: string,
      org: string,
      me: string,
      target: Parameters<typeof avalonSpaceRecordActionScope>[1] = task,
    ) =>
      avalonSpaceRecordActionScope(
        {
          target: { environmentId: EnvironmentId.make(env), orgId: AvalonOrgId.make(org) },
          view: { me },
        },
        target,
      );
    const scopes = [
      scope("host-a", "org-1", "person:alice"),
      scope("host-b", "org-1", "person:alice"),
      scope("host-a", "org-2", "person:alice"),
      scope("host-a", "org-1", "person:bob"),
      scope("host-a", "org-1", "person:alice", { ...task, key: AvalonRecordKey.make("W-13") }),
      scope("host-a", "org-1", "person:alice", {
        slot: "entryActions",
        key: task.key,
        list: "list:expenses",
        register: "expenses",
      }),
    ];
    expect(new Set(scopes).size).toBe(scopes.length);
    expect(scope("a:b", "c", "person:alice")).not.toBe(scope("a", "b:c", "person:alice"));
  });
});
