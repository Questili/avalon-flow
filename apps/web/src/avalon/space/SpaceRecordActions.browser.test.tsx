import { avalonSpacePageRecord } from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import { RegistryContext } from "@effect/atom-react";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordId,
  AvalonRecordKey,
  type AvalonPartyPage,
  type AvalonSpaceBlock,
  type AvalonSpaceRecordSlot,
  type AvalonSpaceRecordBlock,
  type AvalonSpaceRow,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import type { AtomRegistry } from "effect/reactivity";
import { useMessages } from "gt-react";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { ToastProvider } from "../../components/ui/toast";
import { RecordPanelFields, recordPanelFields } from "./RecordFields";
import { RecordBlock } from "./RecordBlock";
import { SpaceRecordActions } from "./SpaceRecordActions";
import { makeSpaceTestRegistry, makeTestKit, SPACE_TEST_ZOYA as zoya } from "./space.testkit";

const environmentId = EnvironmentId.make("env-record-actions");
const orgId = AvalonOrgId.make("org-record-actions");
const CLIENT = AvalonRecordKey.make("C-1");

const clientRow: AvalonSpaceRow = {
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
const RECORD: AvalonSpaceRecordBlock = {
  type: "record",
  id: "record",
  list: "clients",
  fields: ["title", "source", "owner"],
};
const SLOT = (slot: AvalonSpaceRecordSlot): AvalonSpaceBlock => ({
  type: "slot",
  id: "acts",
  slot,
});

function viewOf(input: {
  readonly blocks?: ReadonlyArray<AvalonSpaceBlock>;
  readonly pages?: AvalonSpaceView["body"]["pages"];
  readonly param?: "key";
  readonly opened?: boolean;
  readonly firstPageRow?: boolean;
}): AvalonSpaceView {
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

const detail: AvalonPartyPage = {
  party: {
    recordId: AvalonRecordId.make("rec-C-1"),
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

function Harness(props: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly view: AvalonSpaceView;
  readonly withRecord?: boolean;
  readonly param: string | undefined;
  readonly openKey?: AvalonRecordKey | null;
  readonly slot: AvalonSpaceRecordSlot;
}) {
  const m = useMessages();
  const openKey =
    "openKey" in props
      ? (props.openKey ?? null)
      : props.param
        ? (props.param as AvalonRecordKey)
        : null;
  const kit = makeTestKit(props.view, m, {
    target: { environmentId, orgId },
    locale: "en-IN",
    param: props.param,
    openKey,
    close: () => undefined,
  });
  return (
    <RegistryContext.Provider value={props.registry}>
      <ToastProvider>
        <div data-testid="page">
          <RecordPanelFields
            value={
              props.withRecord
                ? recordPanelFields(kit, avalonSpacePageRecord(kit, props.view.body.pages[1]))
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
      const registry = makeSpaceTestRegistry({ environmentId, orgId, openParties: 1, detail });
      using _dispose = { [Symbol.dispose]: () => registry.dispose() };
      const view = viewOf({ param: "key", blocks: [RECORD, SLOT("clientActions")] });
      const row = { ...clientRow, can: { ...clientRow.can, remove } };
      await using screen = await render(
        <Harness
          registry={registry}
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

  it.each<{
    readonly name: string;
    readonly view: AvalonSpaceView;
    readonly slot: AvalonSpaceRecordSlot;
  }>([
    {
      // Never falls back to a first-page list row.
      name: "view.opened omits the record, though the list's first page holds it",
      view: viewOf({ param: "key", opened: false, firstPageRow: true }),
      slot: "clientActions",
    },
    {
      name: "its slot is hidden",
      view: viewOf({
        param: "key",
        blocks: [RECORD, { ...SLOT("clientActions"), hidden: true }],
      }),
      slot: "clientActions",
    },
    {
      name: "the slot belongs to another list",
      view: viewOf({ param: "key" }),
      slot: "taskActions",
    },
    {
      name: "the record and its slot sit on different pages",
      view: viewOf({
        pages: [
          { id: "rec", param: "key", blocks: [RECORD] },
          { id: "acts", param: "key", blocks: [SLOT("clientActions")] },
        ],
      }),
      slot: "clientActions",
    },
  ])("draws nothing when $name", async ({ view, slot }) => {
    const registry = makeSpaceTestRegistry({ environmentId, orgId, openParties: 1, detail });
    using _dispose = { [Symbol.dispose]: () => registry.dispose() };
    await using screen = await render(
      <Harness registry={registry} view={view} param="C-1" openKey={CLIENT} slot={slot} />,
    );
    await expect.element(screen.getByTestId("page")).toBeEmptyDOMElement();
  });
});
