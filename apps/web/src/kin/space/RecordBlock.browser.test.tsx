import type {
  KinSpaceField,
  KinSpaceListBlock,
  KinSpaceRecordBlock,
  KinSpaceRow,
  KinSpaceView,
} from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { Kit } from "./kit";
import { ListBlock } from "./ListBlock";
import { RecordBlock } from "./RecordBlock";
import { makeTestKit } from "./space.testkit";

const NAME: KinSpaceField = { name: "name", label: "Name", kind: "text", writes: true };
const CAME: KinSpaceField = { name: "came", label: "Came from", kind: "text", writes: true };
// A table draws from four columns up; fewer draw as rows.
const TOWN: KinSpaceField = { name: "town", label: "Town", kind: "text", writes: true };
const SEEN: KinSpaceField = { name: "seen", label: "Seen", kind: "text", writes: true };

const prospect = (key: string, name: string, came: string | null): KinSpaceRow => ({
  key,
  rev: 1,
  values: { name, came, town: "Kochi", seen: "Twice" },
  can: { edit: true, remove: true },
});

const TABLE: KinSpaceListBlock = {
  type: "list",
  id: "all",
  title: "Prospects",
  layout: "table",
  source: { list: "clients" },
  columns: ["name", "came", "town", "seen"],
  opens: "prospect",
};
const RECORD: KinSpaceRecordBlock = {
  type: "record",
  id: "record",
  list: "clients",
  fields: ["name", "came"],
};

/** The space as a page holds it: the list, or the open record with a way back to it. */
function Space(props: { readonly rows: ReadonlyArray<KinSpaceRow>; readonly open: string | null }) {
  const m = useMessages();
  const [rows, setRows] = useState(props.rows);
  const [open, setOpen] = useState(props.open);
  const view: KinSpaceView = {
    space: "prospects",
    body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [TABLE] }] },
    from: "starter",
    rev: 0,
    history: [],
    can: { add: [] },
    me: "me",
    people: [],
    lists: [{ list: "clients", fields: [NAME, CAME, TOWN, SEEN], rows, more: 0 }],
  };
  const send = {
    change: async (op: { readonly _tag: string; readonly key: string }) => {
      if (op._tag === "remove") setRows((now) => now.filter((row) => row.key !== op.key));
      return { ok: true, value: { rev: 2 } };
    },
  } as unknown as Kit["send"];
  const kit = makeTestKit(view, m, {
    locale: "en-IN",
    param: open ?? undefined,
    send,
    openKey: open,
    open: (_page, key) => setOpen(key),
    close: () => setOpen(null),
  });
  return open === null ? (
    <ListBlock block={TABLE} kit={{ ...kit, param: undefined }} />
  ) : (
    <RecordBlock block={RECORD} kit={kit} />
  );
}

describe("RecordBlock", () => {
  it("returns to the list once the open record is removed", async () => {
    await using screen = await render(
      <Space
        rows={[
          prospect("P-1", "Tidewater Bakeries", "Referral"),
          prospect("P-2", "Marigold Tea House", "Website"),
        ]}
        open="P-1"
      />,
    );
    await screen.getByRole("button", { name: "Remove: Tidewater Bakeries" }).click();
    await expect.element(screen.getByRole("table")).toBeVisible();
    await expect.element(screen.getByText("Marigold Tea House")).toBeVisible();
    await expect.element(screen.getByText("Tidewater Bakeries")).not.toBeInTheDocument();
  });

  it.each([false, true])(
    "shows details in place without Remove where remove is refused (edit: %s)",
    async (edit) => {
      await using screen = await render(
        <Space
          rows={[
            {
              ...prospect("P-1", "Tidewater Bakeries", "Referral"),
              can: { edit, remove: false },
            },
          ]}
          open="P-1"
        />,
      );
      await expect.element(screen.getByText("Came from")).toBeVisible();
      await expect
        .element(screen.getByRole("link", { name: "Open details" }))
        .not.toBeInTheDocument();
      if (edit)
        await expect
          .element(screen.getByRole("textbox", { name: "Came from" }))
          .toHaveValue("Referral");
      else await expect.element(screen.getByText("Referral")).toBeVisible();
      await expect
        .element(screen.getByRole("button", { name: "Remove: Tidewater Bakeries" }))
        .not.toBeInTheDocument();
    },
  );

  it("can always be closed when its record isn't there", async () => {
    await using screen = await render(
      <Space rows={[prospect("P-1", "Tidewater Bakeries", "Referral")]} open="P-gone" />,
    );
    await expect.element(screen.getByText("This one isn't in this space.")).toBeVisible();
    await screen.getByRole("button", { name: "Close" }).click();
    await expect.element(screen.getByRole("table")).toBeVisible();
  });
});

describe("ListTable", () => {
  it("draws the quiet rule in an empty cell, as rows and the record do", async () => {
    await using screen = await render(
      <Space
        rows={[
          prospect("P-1", "Tidewater Bakeries", "Referral"),
          prospect("P-2", "Marigold Tea House", null),
        ]}
        open={null}
      />,
    );
    const empty = screen.getByRole("row").filter({ hasText: "Marigold Tea House" });
    await expect.element(empty.getByRole("img", { name: "None" })).toBeInTheDocument();
    const full = screen.getByRole("row").filter({ hasText: "Tidewater Bakeries" });
    await expect.element(full.getByRole("img", { name: "None" })).not.toBeInTheDocument();
  });
});

const STATUS: KinSpaceField = {
  name: "state",
  label: "Status",
  kind: "choice",
  writes: true,
  options: [
    { id: "open", name: "Planned" },
    { id: "doing", name: "Building" },
    { id: "done", name: "Shipped" },
    { id: "dropped", name: "Cancelled" },
  ],
};
const RELEASE: KinSpaceField = { name: "title", label: "Release", kind: "text", writes: true };
const release = (key: string, state: string, states?: ReadonlyArray<string>): KinSpaceRow => ({
  key,
  rev: 1,
  values: { title: `Release ${key}`, state },
  can: { edit: true, remove: false, ...(states === undefined ? {} : { states }) },
});
const RELEASE_BOARD: KinSpaceListBlock = {
  type: "list",
  id: "board",
  title: "Releases",
  layout: "board",
  source: { list: "list:releases" },
  groupBy: "state",
  columns: ["title", "state"],
};

/** A team list with a move rule, as its board or one open entry. */
function Releases(props: {
  readonly rows: ReadonlyArray<KinSpaceRow>;
  readonly open?: string;
  readonly edits: Array<Record<string, unknown>>;
}) {
  const m = useMessages();
  const view: KinSpaceView = {
    space: "releases",
    body: { name: "Releases", version: 1, pages: [{ id: "home", blocks: [RELEASE_BOARD] }] },
    from: "starter",
    rev: 0,
    history: [],
    can: { add: [] },
    me: "me",
    people: [],
    lists: [{ list: "list:releases", fields: [RELEASE, STATUS], rows: props.rows, more: 0 }],
  };
  const kit = makeTestKit(view, m, {
    locale: "en-IN",
    param: props.open,
    edit: async (_list, _row, values) => {
      props.edits.push(values);
      return true;
    },
    send: { change: async () => ({ ok: true, value: { rev: 2 } }) } as unknown as Kit["send"],
    openKey: props.open ?? null,
  });
  return props.open === undefined ? (
    <ListBlock block={RELEASE_BOARD} kit={kit} />
  ) : (
    <RecordBlock
      block={{ type: "record", id: "release", list: "list:releases", fields: ["title", "state"] }}
      kit={kit}
    />
  );
}

describe("status move rules", () => {
  it("offers only the moves a custom status allows, and no picker where none is left", async () => {
    const edits: Array<Record<string, unknown>> = [];
    await using screen = await render(
      <Releases rows={[release("R-1", "open", ["doing"])]} open="R-1" edits={edits} />,
    );
    await userEvent.click(screen.getByRole("combobox", { name: "Status" }));
    await expect.element(page.getByRole("option", { name: "Building" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "Planned" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "Shipped" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("option", { name: "Cancelled" })).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("option", { name: "Building" }));
    await expect.poll(() => edits).toEqual([{ state: "doing" }]);
  });

  it("reads a status with no move left as its label", async () => {
    await using screen = await render(
      <Releases rows={[release("R-2", "done", [])]} open="R-2" edits={[]} />,
    );
    await expect.element(screen.getByText("Shipped")).toBeVisible();
    await expect.element(screen.getByRole("combobox", { name: "Status" })).not.toBeInTheDocument();
  });

  it("steps a board card to the nearest lane its rule allows, and ordinary cards to the next", async () => {
    const edits: Array<Record<string, unknown>> = [];
    await using screen = await render(
      <Releases
        rows={[
          release("R-3", "open", ["done"]),
          release("R-4", "open"),
          release("R-5", "done", []),
        ]}
        edits={edits}
      />,
    );
    const card = (key: string) => screen.container.querySelector(`[data-kin-row="${key}"]`)!;
    (card("R-3") as HTMLElement).focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await expect.poll(() => edits).toEqual([{ state: "done" }]);
    (card("R-4") as HTMLElement).focus();
    await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
    await expect.poll(() => edits).toEqual([{ state: "done" }, { state: "doing" }]);
    expect(card("R-5").closest("[draggable]")?.getAttribute("draggable")).toBe("false");
    expect(card("R-3").closest("[draggable]")?.getAttribute("draggable")).toBe("true");
  });
});

it("edits amounts in major units, opens a linked target and keeps reverse totals separate", async () => {
  const edits: unknown[] = [];
  const opened: string[] = [];
  function Repair() {
    const m = useMessages();
    const fields: KinSpaceField[] = [
      { name: "title", label: "Repair", kind: "text", writes: true },
      { name: "charge", label: "Repair charge", kind: "money", writes: true },
      { name: "account", label: "Account", kind: "link", to: "list:accounts", writes: true },
      { name: "due", label: "Inspection date", kind: "date", writes: true },
      { name: "evidence", label: "File", kind: "text", attachment: true, writes: true },
    ];
    const row: KinSpaceRow = {
      key: "REP-3",
      rev: 8,
      can: { edit: true, remove: false },
      values: {
        title: "Boiler service",
        charge: { minor: 1245, currency: "EUR" },
        account: { key: "ACC-1", title: "North Manufacturing and Distribution" },
        due: "2026-12-19",
      },
      files: { evidence: ["repair-photo"] },
      rollups: {
        parts_used: {
          count: 3,
          totals: [
            { minor: 7400, currency: "EUR" },
            { minor: 2500, currency: "GBP" },
          ],
        },
      },
    };
    const view: KinSpaceView = {
      space: "repairs",
      body: {
        name: "Repairs",
        version: 1,
        pages: [
          {
            id: "home",
            blocks: [{ ...RELEASE_BOARD, source: { list: "list:accounts" }, opens: "account" }],
          },
          {
            id: "account",
            param: "key",
            blocks: [{ type: "record", id: "customer", list: "list:accounts", fields: ["title"] }],
          },
        ],
      },
      from: "starter",
      rev: 1,
      history: [],
      can: { add: [] },
      me: "me",
      people: [],
      lists: [{ list: "list:repairs", fields, rows: [row], more: 0 }],
    };
    const kit = makeTestKit(view, m, {
      param: row.key,
      openKey: row.key,
      open: (page, key) => opened.push(page + ":" + key),
      edit: async (_list, _row, values) => {
        edits.push(values);
        return true;
      },
    });
    return (
      <div className="mx-auto max-w-lg p-4">
        <RecordBlock
          kit={kit}
          block={{
            type: "record",
            id: "repair",
            list: "list:repairs",
            fields: fields.map((one) => one.name),
          }}
        />
      </div>
    );
  }
  await using screen = await render(<Repair />);
  await expect.element(screen.getByText("Parts used")).toBeVisible();
  await expect.element(screen.getByText("EUR €74")).toBeVisible();
  await expect.element(screen.getByText("GBP £25")).toBeVisible();
  const charge = screen.getByRole("textbox", { name: "Repair charge" });
  await expect.element(charge).toHaveValue("EUR 12.45");
  await userEvent.fill(charge, "GBP 54.21");
  await userEvent.click(
    screen.getByRole("button", { name: "North Manufacturing and Distribution" }),
  );
  expect(edits).toEqual([{ charge: { minor: 5421, currency: "GBP" } }]);
  expect(opened).toEqual(["account:ACC-1"]);
});
