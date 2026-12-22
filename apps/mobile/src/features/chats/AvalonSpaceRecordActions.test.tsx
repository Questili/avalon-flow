import {
  avalonSpaceRecordActionScope,
  avalonSpaceRecordActionTarget,
} from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonSpaceList,
  type AvalonSpaceRecordSlot,
} from "@t3tools/contracts";
import { mSource } from "gt-react-native";
import { Suspense, isValidElement, type ReactElement } from "react";
import { expect, it } from "vite-plus/test";

import { AvalonSpaceRecordActions } from "./AvalonSpaceRecordActions";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";

const ENV = EnvironmentId.make("host-a");
const ORG = AvalonOrgId.make("org-1");

function makeKit(options: {
  list: AvalonSpaceList;
  slot: AvalonSpaceRecordSlot;
  rowKey: string;
  opened?: AvalonSpaceKit["view"]["opened"];
}): AvalonSpaceKit {
  const { list, slot, rowKey } = options;
  const row = {
    key: AvalonRecordKey.make(rowKey),
    rev: 1,
    values: { title: "Record title" },
    can: { edit: true, remove: false },
  };
  const noop = () => {};
  return {
    m: mSource,
    target: { environmentId: ENV, orgId: ORG },
    now: 0,
    param: rowKey,
    openKey: AvalonRecordKey.make(rowKey),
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
        pages: [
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
      me: "person:owner",
      people: [],
      lists: [{ list, fields: [], rows: [row], more: 0 }],
      opened: "opened" in options ? options.opened : [{ list, row }],
    },
  };
}

function renderedPanel(kit: AvalonSpaceKit, slot: AvalonSpaceRecordSlot): ReactElement | null {
  const element = AvalonSpaceRecordActions({ kit, slot });
  if (element === null) return null;
  expect(isValidElement(element)).toBe(true);
  expect(element.type).toBe(Suspense);
  const child = (element.props as { readonly children?: unknown }).children;
  expect(isValidElement(child)).toBe(true);
  return child as ReactElement;
}

it("routes all five record action slots to their canonical native panel with exact target, scope key and expect guard", () => {
  const cases = [
    {
      slot: "taskActions",
      list: "work",
      rowKey: "W-12",
      props: { environmentId: ENV, orgId: ORG, itemKey: "W-12", expect: { _tag: "task" } },
    },
    {
      slot: "projectActions",
      list: "projects",
      rowKey: "P-4",
      props: { environmentId: ENV, orgId: ORG, projectKey: "P-4" },
    },
    {
      slot: "clientActions",
      list: "clients",
      rowKey: "C-9",
      props: { environmentId: ENV, orgId: ORG, clientKey: "C-9" },
    },
    {
      slot: "invoiceActions",
      list: "invoices",
      rowKey: "INV-3",
      props: { environmentId: ENV, orgId: ORG, itemKey: "INV-3", expect: { _tag: "invoice" } },
    },
    {
      slot: "entryActions",
      list: "list:expenses",
      rowKey: "E-7",
      props: {
        environmentId: ENV,
        orgId: ORG,
        itemKey: "E-7",
        expect: { _tag: "entry", list: "expenses" },
      },
    },
  ] as const;

  const panels = new Map<AvalonSpaceRecordSlot, ReactElement | null>();
  for (const one of cases) {
    const kit = makeKit(one);
    const panel = renderedPanel(kit, one.slot);
    expect(panel?.props, one.slot).toEqual(one.props);
    expect(panel?.key, one.slot).toBe(
      avalonSpaceRecordActionScope(kit, avalonSpaceRecordActionTarget(kit, one.slot)!),
    );
    panels.set(one.slot, panel);
  }

  // Task, invoice and list entry share AvalonWorkItemInline; project and client use their own panels.
  expect(panels.get("taskActions")?.type).toBe(panels.get("invoiceActions")?.type);
  expect(panels.get("taskActions")?.type).toBe(panels.get("entryActions")?.type);
  expect(panels.get("projectActions")?.type).not.toBe(panels.get("taskActions")?.type);
  expect(panels.get("clientActions")?.type).not.toBe(panels.get("taskActions")?.type);
  expect(panels.get("clientActions")?.type).not.toBe(panels.get("projectActions")?.type);

  expect(
    AvalonSpaceRecordActions({
      kit: makeKit({ list: "work", slot: "taskActions", rowKey: "W-12", opened: undefined }),
      slot: "taskActions",
    }),
  ).toBeNull();
});
