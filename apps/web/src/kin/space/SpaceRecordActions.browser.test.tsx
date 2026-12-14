import { RegistryContext } from "@effect/atom-react";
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
  type KinSpaceRow,
  type KinSpaceView,
} from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { useMessages } from "gt-react";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { connectionAtomRuntime } from "../../connection/runtime";
import { kinClient } from "../kinClient";
import { kinWorkLiveAtom } from "../useKinWork";
import type { Kit } from "./kit";
import { SpaceRecordActions } from "./SpaceRecordActions";

const environmentId = EnvironmentId.make("env-record-actions");
const orgId = KinOrgId.make("org-record-actions");
const zoya = KinPersonId.make("person-zoya");
const CLIENT = KinRecordKey.make("C-1");

const clientRow: KinSpaceRow = {
  key: CLIENT,
  rev: 1,
  values: { name: "Tidewater" },
  can: { edit: false, remove: false },
};
const RECORD: KinSpaceBlock = { type: "record", id: "record", list: "clients", fields: ["name"] };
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
    people: [],
    lists: [
      {
        list: "clients",
        fields: [],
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
    m,
    param: props.param,
    openKey,
    close: () => undefined,
  } as unknown as Kit;
  return (
    <RegistryContext.Provider value={atoms}>
      <ToastProvider>
        <div data-testid="page">
          <SpaceRecordActions kit={kit} slot={props.slot} />
        </div>
      </ToastProvider>
    </RegistryContext.Provider>
  );
}

describe("SpaceRecordActions", () => {
  it("draws the client's own governed page for the opened client", async () => {
    await using screen = await render(
      <Harness
        view={viewOf({ param: "key", blocks: [RECORD, SLOT("clientActions")] })}
        param="C-1"
        openKey={CLIENT}
        slot="clientActions"
      />,
    );
    await expect
      .element(screen.getByRole("heading", { name: "Tidewater Bakeries", level: 2 }))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Log contact" })).toBeVisible();
  });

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
