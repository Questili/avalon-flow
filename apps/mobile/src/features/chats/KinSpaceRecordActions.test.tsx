import {
  kinSpaceRecordActionScope,
  kinSpaceRecordActionTarget,
} from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import {
  EnvironmentId,
  KinOrgId,
  KinRecordKey,
  type KinSpaceBlock,
  type KinSpaceList,
  type KinSpacePage,
  type KinSpaceRecordSlot,
} from "@t3tools/contracts";
import { mFallback } from "gt-react-native";
import { Suspense, isValidElement, type ReactElement } from "react";
import { expect, it } from "vite-plus/test";

import { KinSpaceRecordActions } from "./KinSpaceRecordActions";
import type { KinSpaceKit } from "./state/kinSpaceKit";

const ENV = EnvironmentId.make("host-a");
const ORG = KinOrgId.make("org-1");

function defaultSlotFor(list: KinSpaceList): KinSpaceRecordSlot {
  switch (list) {
    case "work":
      return "taskActions";
    case "projects":
      return "projectActions";
    case "clients":
      return "clientActions";
    case "invoices":
      return "invoiceActions";
    default:
      return "entryActions";
  }
}

function makeKit(options: {
  param?: string | undefined;
  openKey?: KinRecordKey | null;
  me?: string;
  list?: KinSpaceList;
  slot?: KinSpaceRecordSlot;
  rowKey?: string;
  opened?: KinSpaceKit["view"]["opened"];
  pages?: KinSpacePage[];
  lists?: KinSpaceKit["view"]["lists"];
  target?: KinSpaceKit["target"];
}): KinSpaceKit {
  const list = options.list ?? "work";
  const slot = options.slot ?? defaultSlotFor(list);
  const key = options.rowKey ?? "W-12";
  const row = {
    key: KinRecordKey.make(key),
    rev: 1,
    values: { title: "Record title" },
    can: { edit: true, remove: false },
  };
  const noop = () => {};
  return {
    m: mFallback,
    target: options.target ?? { environmentId: ENV, orgId: ORG },
    now: 0,
    param: "param" in options ? options.param : key,
    openKey: "openKey" in options ? (options.openKey ?? null) : KinRecordKey.make(key),
    text: String,
    amount: String,
    settling: false,
    reshape: noop,
    send: {
      rows: () => Promise.resolve({ ok: false as const, changed: false as const, problem: "" }),
      change: () => Promise.resolve({ ok: false as const, changed: false as const, problem: "" }),
      shape: () => Promise.resolve({ ok: false as const, changed: false as const, problem: "" }),
    },
    open: noop,
    owner: null,
    narrowTo: noop,
    view: {
      space: "custom",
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
      rev: 0,
      from: "starter",
      history: [],
      can: { add: [] },
      me: options.me ?? "person:owner",
      people: [],
      lists: options.lists ?? [{ list, fields: [], rows: [row], more: 0 }],
      opened: "opened" in options ? options.opened : [{ list, row }],
    },
  };
}

function renderedPanel(kit: KinSpaceKit, slot: KinSpaceRecordSlot): ReactElement | null {
  const element = KinSpaceRecordActions({ kit, slot });
  if (element === null) return null;
  expect(isValidElement(element)).toBe(true);
  expect(element.type).toBe(Suspense);
  const child = (element.props as { readonly children?: unknown }).children;
  expect(isValidElement(child)).toBe(true);
  return child as ReactElement;
}

it("routes all five record action slots to their canonical native panel with exact target, key and expect guard", () => {
  const taskKit = makeKit({
    list: "work",
    rowKey: "W-12",
    pages: [
      {
        id: "detail",
        param: "key",
        blocks: [
          { type: "record", id: "rec", list: "work", fields: ["title"] },
          { type: "slot", id: "act", slot: "taskActions" },
        ],
      },
    ],
  });
  const projectKit = makeKit({
    list: "projects",
    rowKey: "P-4",
    pages: [
      {
        id: "detail",
        param: "key",
        blocks: [
          { type: "record", id: "rec", list: "projects", fields: ["title"] },
          { type: "slot", id: "act", slot: "projectActions" },
        ],
      },
    ],
  });
  const clientKit = makeKit({
    list: "clients",
    rowKey: "C-9",
    pages: [
      {
        id: "detail",
        param: "key",
        blocks: [
          { type: "record", id: "rec", list: "clients", fields: ["title"] },
          { type: "slot", id: "act", slot: "clientActions" },
        ],
      },
    ],
  });
  const invoiceKit = makeKit({
    list: "invoices",
    rowKey: "INV-3",
    pages: [
      {
        id: "detail",
        param: "key",
        blocks: [
          { type: "record", id: "rec", list: "invoices", fields: ["title"] },
          { type: "slot", id: "act", slot: "invoiceActions" },
        ],
      },
    ],
  });
  const entryKit = makeKit({
    list: "list:expenses",
    rowKey: "E-7",
    pages: [
      {
        id: "detail",
        param: "key",
        blocks: [
          { type: "record", id: "rec", list: "list:expenses", fields: ["title"] },
          { type: "slot", id: "act", slot: "entryActions" },
        ],
      },
    ],
  });

  const task = renderedPanel(taskKit, "taskActions");
  const project = renderedPanel(projectKit, "projectActions");
  const client = renderedPanel(clientKit, "clientActions");
  const invoice = renderedPanel(invoiceKit, "invoiceActions");
  const entry = renderedPanel(entryKit, "entryActions");

  expect(task?.props).toEqual({
    environmentId: ENV,
    orgId: ORG,
    itemKey: "W-12",
    expect: { _tag: "task" },
  });
  expect(project?.props).toEqual({
    environmentId: ENV,
    orgId: ORG,
    projectKey: "P-4",
  });
  expect(client?.props).toEqual({
    environmentId: ENV,
    orgId: ORG,
    clientKey: "C-9",
  });
  expect(invoice?.props).toEqual({
    environmentId: ENV,
    orgId: ORG,
    itemKey: "INV-3",
    expect: { _tag: "invoice" },
  });
  expect(entry?.props).toEqual({
    environmentId: ENV,
    orgId: ORG,
    itemKey: "E-7",
    expect: { _tag: "entry", list: "expenses" },
  });

  // Task, invoice and list entry share KinWorkItemInline; project and client use their own panels.
  expect(task?.type).toBe(invoice?.type);
  expect(task?.type).toBe(entry?.type);
  expect(project?.type).not.toBe(task?.type);
  expect(client?.type).not.toBe(task?.type);
  expect(client?.type).not.toBe(project?.type);
});

it("renders nothing when record is absent from view.opened, mismatched, hidden, forbidden, missing visible slot, or on a non-record page", () => {
  const hiddenContainer: KinSpaceBlock = {
    type: "container",
    id: "wrap",
    hidden: true,
    blocks: [{ type: "record", id: "rec", list: "work", fields: ["title"] }],
  };
  const hiddenSlotContainer: KinSpaceBlock = {
    type: "container",
    id: "wrap-slot",
    hidden: true,
    blocks: [{ type: "slot", id: "act", slot: "taskActions" }],
  };

  const invalidCases: ReadonlyArray<{
    readonly name: string;
    readonly slot: KinSpaceRecordSlot;
    readonly kit: KinSpaceKit;
  }> = [
    { name: "missing param", slot: "taskActions", kit: makeKit({ param: undefined }) },
    {
      name: "invalid key",
      slot: "taskActions",
      kit: makeKit({ param: "not a key!", openKey: null }),
    },
    {
      name: "null openKey with valid param",
      slot: "taskActions",
      kit: makeKit({ param: "W-12", openKey: null }),
    },
    {
      name: "openKey mismatch",
      slot: "taskActions",
      kit: makeKit({ param: "W-12", openKey: KinRecordKey.make("W-99") }),
    },
    {
      name: "empty viewer me",
      slot: "taskActions",
      kit: makeKit({ me: "" }),
    },
    {
      name: "absent from view.opened even if present in view.lists",
      slot: "taskActions",
      kit: makeKit({ opened: undefined }),
    },
    {
      name: "view.opened holds different key",
      slot: "taskActions",
      kit: makeKit({
        param: "W-12",
        openKey: KinRecordKey.make("W-12"),
        opened: [
          {
            list: "work",
            row: {
              key: KinRecordKey.make("W-99"),
              rev: 1,
              values: { title: "Other" },
              can: { edit: true, remove: false },
            },
          },
        ],
      }),
    },
    {
      name: "wrong list for taskActions",
      slot: "taskActions",
      kit: makeKit({ list: "clients", slot: "taskActions", rowKey: "C-1" }),
    },
    {
      name: "invoice opened in entryActions slot",
      slot: "entryActions",
      kit: makeKit({ list: "invoices", slot: "entryActions", rowKey: "INV-1" }),
    },
    {
      name: "custom register opened in invoiceActions slot",
      slot: "invoiceActions",
      kit: makeKit({ list: "list:expenses", slot: "invoiceActions", rowKey: "E-1" }),
    },
    {
      name: "entryActions opened register differs from key page record register",
      slot: "entryActions",
      kit: makeKit({
        list: "list:expenses",
        slot: "entryActions",
        rowKey: "V-1",
        opened: [
          {
            list: "list:site_visits",
            row: {
              key: KinRecordKey.make("V-1"),
              rev: 1,
              values: { title: "Visit" },
              can: { edit: true, remove: false },
            },
          },
        ],
      }),
    },
    {
      name: "page lacks param:key",
      slot: "taskActions",
      kit: makeKit({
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
      kit: makeKit({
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
      name: "record block is hidden",
      slot: "taskActions",
      kit: makeKit({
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
      kit: makeKit({
        pages: [
          {
            id: "detail",
            param: "key",
            blocks: [hiddenContainer, { type: "slot", id: "act", slot: "taskActions" }],
          },
        ],
      }),
    },
    {
      name: "slot block is hidden on key page",
      slot: "taskActions",
      kit: makeKit({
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
      kit: makeKit({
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
      kit: makeKit({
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
  ];

  for (const item of invalidCases) {
    expect(kinSpaceRecordActionTarget(item.kit, item.slot), item.name).toBeNull();
    expect(KinSpaceRecordActions({ kit: item.kit, slot: item.slot }), item.name).toBeNull();
  }
});

it("scopes panel identity to environment, org, viewer, list and record, and supports nested visible containers", () => {
  const pageWithContainers: KinSpacePage = {
    id: "detail",
    param: "key",
    blocks: [
      {
        type: "container",
        id: "outer",
        blocks: [
          { type: "record", id: "rec", list: "work", fields: ["title"] },
          { type: "slot", id: "act", slot: "taskActions" },
        ],
      },
    ],
  };

  const alice = makeKit({ me: "person:alice", rowKey: "W-12", pages: [pageWithContainers] });
  const bob = makeKit({ me: "person:bob", rowKey: "W-12", pages: [pageWithContainers] });
  const otherOrg = makeKit({
    me: "person:bob",
    rowKey: "W-12",
    target: { environmentId: ENV, orgId: KinOrgId.make("org-2") },
    pages: [pageWithContainers],
  });

  const aliceTarget = kinSpaceRecordActionTarget(alice, "taskActions");
  const bobTarget = kinSpaceRecordActionTarget(bob, "taskActions");
  const otherOrgTarget = kinSpaceRecordActionTarget(otherOrg, "taskActions");

  expect(aliceTarget).toEqual({ slot: "taskActions", key: "W-12", list: "work" });
  expect(kinSpaceRecordActionScope(alice, aliceTarget!)).not.toBe(
    kinSpaceRecordActionScope(bob, bobTarget!),
  );
  expect(kinSpaceRecordActionScope(bob, bobTarget!)).not.toBe(
    kinSpaceRecordActionScope(otherOrg, otherOrgTarget!),
  );
  expect(renderedPanel(alice, "taskActions")?.key).toBe(
    kinSpaceRecordActionScope(alice, aliceTarget!),
  );
  expect(renderedPanel(otherOrg, "taskActions")?.key).toBe(
    kinSpaceRecordActionScope(otherOrg, otherOrgTarget!),
  );
  expect(renderedPanel(otherOrg, "taskActions")?.props).toEqual({
    environmentId: ENV,
    orgId: "org-2",
    itemKey: "W-12",
    expect: { _tag: "task" },
  });
});

it("resolves only the currently opened record's slot when a space has multiple record pages", () => {
  const pages: KinSpacePage[] = [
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
  const clientKit = makeKit({ list: "clients", rowKey: "C-42", pages });
  expect(kinSpaceRecordActionTarget(clientKit, "clientActions")).toEqual({
    slot: "clientActions",
    key: "C-42",
    list: "clients",
  });
  expect(kinSpaceRecordActionTarget(clientKit, "taskActions")).toBeNull();
  expect(KinSpaceRecordActions({ kit: clientKit, slot: "taskActions" })).toBeNull();
});
