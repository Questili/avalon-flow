import { kinSpacePageRecord } from "@t3tools/client-runtime/kin/kinSpaceRecordActions";
import { RegistryContext } from "@effect/atom-react";
import { kinSpaceValueText } from "@t3tools/client-runtime/kin/kinSpace";
import { kinAccessMeAtom } from "@t3tools/client-runtime/kin/kinAccess";
import {
  EnvironmentId,
  KinOrgId,
  KinPersonId,
  KinRecordId,
  KinRecordKey,
  type KinPartyPage,
  type KinSpaceBlock,
  type KinSpaceRecordSlot,
  type KinSpaceRecordBlock,
  type KinSpaceRow,
  type KinSpaceView,
} from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { connectionAtomRuntime } from "../../connection/runtime";
import { kinClient } from "../kinClient";
import { kinWorkLiveAtom } from "../useKinWork";
import type { Kit } from "./kit";
import { RecordPanelFields, recordPanelFields } from "./RecordFields";
import { RecordBlock } from "./RecordBlock";
import { SpaceRecordActions } from "./SpaceRecordActions";

const environmentId = EnvironmentId.make("env-record-actions");
const orgId = KinOrgId.make("org-record-actions");
const zoya = KinPersonId.make("person-zoya");
const CLIENT = KinRecordKey.make("C-1");

const clientRow: KinSpaceRow = {
  key: CLIENT,
  rev: 1,
  values: {
    title: "Tidewater Bakeries",
    source: "Referral",
    xSpaceArea: "Westside",
    owner: `person:${zoya}`,
  },
  can: { edit: true, remove: true },
};
const RECORD: KinSpaceRecordBlock = {
  type: "record",
  id: "record",
  list: "clients",
  fields: ["title", "source", "owner"],
};
const SLOT = (slot: KinSpaceRecordSlot): KinSpaceBlock => ({ type: "slot", id: "acts", slot });

function viewOf(input: {
  readonly blocks?: ReadonlyArray<KinSpaceBlock>;
  readonly pages?: KinSpaceView["body"]["pages"];
  readonly param?: "key";
  readonly opened?: boolean;
  readonly firstPageRow?: boolean;
}): KinSpaceView {
  return {
    space: "crm",
    body: {
      name: "CRM",
      version: 1,
      pages: input.pages ?? [
        { id: "home", blocks: [] },
        {
          id: "client",
          ...(input.param ? { param: input.param } : {}),
          blocks: input.blocks ?? [RECORD, SLOT("clientActions")],
        },
      ],
    },
    from: "mine",
    rev: 1,
    history: [],
    can: { add: [] },
    me: `person:${zoya}`,
    people: [{ id: `person:${zoya}`, name: "Zoya" }],
    lists: [
      {
        list: "clients",
        fields: [
          { name: "title", label: "Name", kind: "text", writes: true },
          { name: "source", label: "Came from", kind: "text", writes: true },
          { name: "owner", label: "Looks after", kind: "person", writes: true },
          { name: "xSpaceArea", label: "Area", kind: "text", writes: true },
        ],
        rows: input.firstPageRow ? [clientRow] : [],
        more: input.firstPageRow ? 0 : 1,
      },
    ],
    ...(input.opened === false ? {} : { opened: [{ list: "clients", row: clientRow }] }),
  };
}

const detail: KinPartyPage = {
  party: {
    recordId: KinRecordId.make("rec-C-1"),
    key: CLIENT,
    name: "Tidewater Bakeries",
    kind: "client",
    owner: { _tag: "person", personId: zoya },
    active: true,
    sensitive: false,
    weOwe: 0,
    theyOwe: 0,
    late: 0,
    overdue: 0,
    lastContactAt: null,
    next: null,
    rev: 1,
    notes: "Prefers email updates",
    terms: null,
    address: null,
    gstin: null,
    placeOfSupply: null,
    sensitiveFields: [],
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
    closedAt: null,
    seq: 1,
  },
  weOwe: { records: [], total: 0 },
  theyOwe: { records: [], total: 0 },
  projects: [],
  contacts: [],
  touches: [],
  seq: 1,
  asOf: "2026-12-13",
  can: { edit: true, log: true, owner: true },
};

const registry = () =>
  AtomRegistry.make({
    initialValues: [
      Atom.initialValue(kinClient.workRead.permissionStateAtom(environmentId), "granted" as const),
      Atom.initialValue(kinClient.workCreate.permissionAtom(environmentId), true),
      Atom.initialValue(kinClient.spaceChange.permissionAtom(environmentId), true),
      Atom.initialValue(kinClient.workUpdate.permissionAtom(environmentId), true),
      Atom.initialValue(kinClient.workNewInvoice.permissionAtom(environmentId), true),
      Atom.initialValue(
        kinWorkLiveAtom({ environmentId, orgId }),
        AsyncResult.success({
          seq: 1,
          lists: {},
          changed: {},
          rows: null,
          unnamed: 0,
          unlisted: 0,
          failed: false,
          summary: { parties: { open: 1 }, edits: true },
        } as never),
      ),
      Atom.initialValue(kinAccessMeAtom(connectionAtomRuntime, environmentId), {
        personId: zoya,
        access: "owner",
        places: { clients: true, money: true, docs: true },
        shell: { rev: 0, sections: [{ id: "clients", on: true }] },
      } as never),
      Atom.initialValue(
        kinClient.people({ environmentId, input: { orgId } }),
        AsyncResult.success({ people: [], joined: [], apart: [] } as never),
      ),
      Atom.initialValue(
        kinClient.workChoices({ environmentId, input: { orgId } }),
        AsyncResult.success({ clients: [], projects: [] } as never),
      ),
      Atom.initialValue(
        kinClient.workClient({ environmentId, input: { orgId, key: CLIENT } }),
        AsyncResult.success(detail),
      ),
    ],
  });

function Harness(props: {
  readonly view: KinSpaceView;
  readonly withRecord?: boolean;
  readonly param: string | undefined;
  readonly openKey?: KinRecordKey | null;
  readonly slot: KinSpaceRecordSlot;
}) {
  const m = useMessages();
  const [atoms] = useState(registry);
  const openKey =
    "openKey" in props
      ? (props.openKey ?? null)
      : props.param
        ? (props.param as KinRecordKey)
        : null;
  const kit = {
    target: { environmentId, orgId },
    view: props.view,
    text: (field: Parameters<Kit["text"]>[0], value: Parameters<Kit["text"]>[1]) =>
      kinSpaceValueText(props.view, field, value, { day: (iso) => iso, locale: "en-IN" }),
    m,
    param: props.param,
    openKey,
    close: () => undefined,
  } as unknown as Kit;
  return (
    <RegistryContext.Provider value={atoms}>
      <ToastProvider>
        <div data-testid="page">
          <RecordPanelFields
            value={
              props.withRecord
                ? recordPanelFields(kit, kinSpacePageRecord(kit, props.view.body.pages[1]))
                : null
            }
          >
            {props.withRecord ? <RecordBlock block={RECORD} kit={kit} /> : null}
            <SpaceRecordActions kit={kit} slot={props.slot} />
          </RecordPanelFields>
        </div>
      </ToastProvider>
    </RegistryContext.Provider>
  );
}

describe("SpaceRecordActions", () => {
  it.each([true, false])(
    "draws the client's own governed page for the opened client (remove: %s)",
    async (remove) => {
      const view = viewOf({ param: "key", blocks: [RECORD, SLOT("clientActions")] });
      const row = { ...clientRow, can: { ...clientRow.can, remove } };
      await using screen = await render(
        <Harness
          withRecord
          view={{ ...view, opened: [{ list: "clients", row }] }}
          param="C-1"
          openKey={CLIENT}
          slot="clientActions"
        />,
      );
      await expect
        .element(screen.getByRole("heading", { name: "Tidewater Bakeries", level: 2 }))
        .toBeVisible();
      await expect.element(screen.getByRole("button", { name: "Log contact" })).toBeVisible();
      await expect.element(screen.getByRole("textbox", { name: "Name" })).not.toBeInTheDocument();
      await expect
        .element(screen.getByRole("button", { name: "Remove: Tidewater Bakeries" }))
        .not.toBeInTheDocument();
      await expect.element(screen.getByRole("textbox", { name: "Area" })).toHaveValue("Westside");
      await expect
        .element(screen.getByRole("textbox", { name: "Came from" }))
        .toHaveValue("Referral");
      await expect
        .element(
          screen.getByRole("combobox", { name: "Looks after" }).getByText("Zoya", { exact: true }),
        )
        .toBeVisible();
      await expect.element(screen.getByText("Looked after by")).not.toBeInTheDocument();
      await expect.element(screen.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
      await screen.getByRole("button", { name: "More", exact: true }).click();
      await expect.element(page.getByRole("menu")).toBeVisible();
      const item = page.getByRole("menuitem", { name: "Remove", exact: true });
      if (remove) await expect.element(item).toBeVisible();
      else await expect.element(item).not.toBeInTheDocument();
    },
  );

  it("never falls back to a first-page list row when view.opened omits the record", async () => {
    await using screen = await render(
      <Harness
        view={viewOf({
          param: "key",
          blocks: [RECORD, SLOT("clientActions")],
          opened: false,
          firstPageRow: true,
        })}
        param="C-1"
        openKey={CLIENT}
        slot="clientActions"
      />,
    );
    await expect.element(screen.getByTestId("page")).toBeEmptyDOMElement();
  });

  it("draws nothing when the record is unopened, mismatched, hidden, missing its visible slot, or split across pages", async () => {
    const cases: ReadonlyArray<{
      readonly name: string;
      readonly view: KinSpaceView;
      readonly param: string | undefined;
      readonly openKey?: KinRecordKey | null;
      readonly slot: KinSpaceRecordSlot;
    }> = [
      {
        name: "different record than opened",
        view: viewOf({ param: "key", blocks: [RECORD, SLOT("clientActions")] }),
        param: "C-9",
        openKey: KinRecordKey.make("C-9"),
        slot: "clientActions",
      },
      {
        name: "null openKey",
        view: viewOf({ param: "key", blocks: [RECORD, SLOT("clientActions")] }),
        param: "C-1",
        openKey: null,
        slot: "clientActions",
      },
      {
        name: "mismatched openKey",
        view: viewOf({ param: "key", blocks: [RECORD, SLOT("clientActions")] }),
        param: "C-1",
        openKey: KinRecordKey.make("C-2"),
        slot: "clientActions",
      },
      {
        name: "invalid param",
        view: viewOf({ param: "key", blocks: [RECORD, SLOT("clientActions")] }),
        param: "not a key!",
        openKey: null,
        slot: "clientActions",
      },
      {
        name: "wrong slot for opened list",
        view: viewOf({ param: "key", blocks: [RECORD, SLOT("clientActions")] }),
        param: "C-1",
        openKey: CLIENT,
        slot: "taskActions",
      },
      {
        name: "hidden slot",
        view: viewOf({
          param: "key",
          blocks: [RECORD, { ...SLOT("clientActions"), hidden: true }],
        }),
        param: "C-1",
        openKey: CLIENT,
        slot: "clientActions",
      },
      {
        name: "record inside hidden container",
        view: viewOf({
          param: "key",
          blocks: [
            { type: "container", id: "wrap", hidden: true, blocks: [RECORD] },
            SLOT("clientActions"),
          ],
        }),
        param: "C-1",
        openKey: CLIENT,
        slot: "clientActions",
      },
      {
        name: "record and slot on different key pages",
        view: viewOf({
          pages: [
            { id: "rec", param: "key", blocks: [RECORD] },
            { id: "acts", param: "key", blocks: [SLOT("clientActions")] },
          ],
        }),
        param: "C-1",
        openKey: CLIENT,
        slot: "clientActions",
      },
    ];

    for (const item of cases) {
      await using screen = await render(
        <Harness
          view={item.view}
          param={item.param}
          {...("openKey" in item ? { openKey: item.openKey } : {})}
          slot={item.slot}
        />,
      );
      await expect.element(screen.getByTestId("page")).toBeEmptyDOMElement();
    }
  });
});
