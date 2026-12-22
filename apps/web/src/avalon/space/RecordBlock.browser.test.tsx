import "~/index.css";
import { AvalonChatError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import { avalonClient } from "../avalonClient";
import { avalonHookApp } from "../avalonHookApp";
import type {
  AvalonSpaceField,
  AvalonSpaceListBlock,
  AvalonSpaceRecordBlock,
  AvalonSpaceRow,
  AvalonSpaceView,
} from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { Kit } from "./kit";
import { ListBlock } from "./ListBlock";
import { RecordBlock } from "./RecordBlock";
import { makeTestKit } from "./space.testkit";

const NAME: AvalonSpaceField = { name: "name", label: "Name", kind: "text", writes: true };
const CAME: AvalonSpaceField = { name: "came", label: "Came from", kind: "text", writes: true };
// A table draws from four columns up; fewer draw as rows.
const TOWN: AvalonSpaceField = { name: "town", label: "Town", kind: "text", writes: true };
const SEEN: AvalonSpaceField = { name: "seen", label: "Seen", kind: "text", writes: true };

const prospect = (key: string, name: string, came: string | null): AvalonSpaceRow => ({
  key,
  rev: 1,
  values: { name, came, town: "Kochi", seen: "Twice" },
  can: { edit: true, remove: true },
});

const TABLE: AvalonSpaceListBlock = {
  type: "list",
  id: "all",
  title: "Prospects",
  layout: "table",
  source: { list: "clients" },
  columns: ["name", "came", "town", "seen"],
  opens: "prospect",
};
const RECORD: AvalonSpaceRecordBlock = {
  type: "record",
  id: "record",
  list: "clients",
  fields: ["name", "came"],
};

/** The space as a page holds it: the list, or the open record with a way back to it. */
function Space(props: {
  readonly rows: ReadonlyArray<AvalonSpaceRow>;
  readonly open: string | null;
}) {
  const m = useMessages();
  const [rows, setRows] = useState(props.rows);
  const [open, setOpen] = useState(props.open);
  const view: AvalonSpaceView = {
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
    const width = window.innerWidth,
      height = window.innerHeight;
    await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(width, height) };
    await page.viewport(1100, 800);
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

const STATUS: AvalonSpaceField = {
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
const RELEASE: AvalonSpaceField = { name: "title", label: "Release", kind: "text", writes: true };
const release = (key: string, state: string, states?: ReadonlyArray<string>): AvalonSpaceRow => ({
  key,
  rev: 1,
  values: { title: `Release ${key}`, state },
  can: { edit: true, remove: false, ...(states === undefined ? {} : { states }) },
});
const RELEASE_BOARD: AvalonSpaceListBlock = {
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
  readonly rows: ReadonlyArray<AvalonSpaceRow>;
  readonly open?: string;
  readonly edits: Array<Record<string, unknown>>;
}) {
  const m = useMessages();
  const view: AvalonSpaceView = {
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
    const card = (key: string) => screen.container.querySelector(`[data-avalon-row="${key}"]`)!;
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
    const fields: AvalonSpaceField[] = [
      { name: "title", label: "Repair", kind: "text", writes: true },
      { name: "charge", label: "Repair charge", kind: "money", writes: true },
      { name: "account", label: "Account", kind: "link", to: "list:accounts", writes: true },
      { name: "due", label: "Inspection date", kind: "date", writes: true },
      { name: "evidence", label: "File", kind: "text", attachment: true, writes: true },
    ];
    const row: AvalonSpaceRow = {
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
    const view: AvalonSpaceView = {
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

it("opens projected children and reviews a register transition against the exact opened revision", async () => {
  using _mocks = { [Symbol.dispose]: () => vi.restoreAllMocks() };
  vi.spyOn(avalonHookApp, "avalonHostConnected").mockReturnValue(true);
  vi.spyOn(avalonClient.spaceProposeAction, "permissionAtom").mockReturnValue(Atom.make(true));
  const propose = vi.spyOn(avalonClient.spaceProposeAction, "run").mockReturnValue(
    Effect.succeed({
      _tag: "held",
      opId: "op-release",
      payloadHash: "seal",
      label: "Ship release",
      patch: { state: "done", fee: { minor: 1250, currency: "EUR" } },
    }),
  );
  const cancel = vi.spyOn(avalonClient.spaceCancelAction, "run").mockReturnValue(Effect.void);
  const confirm = vi
    .spyOn(avalonClient.spaceConfirmAction, "run")
    .mockReturnValueOnce(
      Effect.fail(
        new AvalonChatError({
          reason: "invalid_state",
          message: "This entry or action changed. Open it again.",
        }),
      ),
    )
    .mockReturnValue(
      Effect.succeed({ _tag: "done", opId: "op-release", value: { key: "R-8", rev: 9 } }),
    );
  const open = vi.fn();
  const block: AvalonSpaceRecordBlock = {
    type: "record",
    id: "release",
    list: "list:releases",
    fields: ["title", "state", "progress", "cost"],
  };
  function Detail({ rev }: { rev: number }) {
    const m = useMessages();
    const row = {
      ...release("R-8", "doing", ["done"]),
      rev,
      values: { title: "Spring collection", state: "doing", progress: 87.5, cost: null },
      rollups: {
        average_hours: { count: 2, totals: [], value: 3.5 },
        fees: {
          count: 2,
          totals: [
            { minor: 1500, currency: "EUR" },
            { minor: 7200, currency: "GBP" },
          ],
        },
      },
    };
    const kit = makeTestKit(
      {
        space: "launch",
        me: "reader",
        from: "starter",
        rev: 1,
        history: [],
        people: [],
        can: { add: [] },
        body: {
          name: "Launch",
          version: 1,
          pages: [
            { id: "home", blocks: [{ ...TABLE, source: { list: "list:checks" }, opens: "check" }] },
            {
              id: "check",
              param: "key",
              blocks: [{ type: "record", id: "item", list: "list:checks", fields: ["title"] }],
            },
            { id: "details", param: "key", blocks: [block] },
          ],
        },
        lists: [
          {
            list: block.list,
            rows: [],
            more: 0,
            fields: [
              { ...RELEASE, writes: false },
              STATUS,
              { name: "progress", label: "Completion (%)", kind: "number", writes: false },
              { name: "fee", label: "Shipping fee", kind: "money", writes: true },
              { name: "cost", label: "Cost", kind: "money", writes: false },
            ],
          },
        ],
        opened: [
          {
            list: block.list,
            row,
            actions: [{ id: "ship", label: "Ship release", requiresConfirm: true }],
            children: [
              {
                list: "list:checks",
                via: "release",
                label: "Quality checks",
                total: 1,
                fields: [
                  { ...RELEASE, label: "Check", writes: false },
                  { name: "hours", label: "Hours", kind: "number", writes: false },
                ],
                rows: [
                  {
                    key: "CK-2",
                    rev: 3,
                    can: { edit: false, remove: false },
                    values: { title: "Verify packaging", hours: 4, private: "Hidden note" },
                  },
                ],
              },
            ],
          },
        ],
      },
      m,
      { openKey: row.key, param: row.key, openPage: "details", open, mayChange: true },
    );
    return (
      <div className="mx-auto max-w-2xl p-4">
        <RecordBlock block={block} kit={kit} />
      </div>
    );
  }
  await using screen = await render(<Detail rev={7} />);
  await expect.element(screen.getByText("87.5")).toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: "Completion (%)" }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("img", { name: "None" })).toBeVisible();
  await expect.element(screen.getByText("3.5", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("EUR €15")).toBeVisible();
  await expect.element(screen.getByText("GBP £72")).toBeVisible();
  const table = screen.getByRole("table");
  await expect.element(table.getByText("Hours")).toBeVisible();
  expect(screen.container.textContent).not.toContain("Hidden note");
  const shots = import.meta.env.VITE_AVALON_SHOTS as string | undefined;
  const width = window.innerWidth,
    height = window.innerHeight;
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(width, height) };
  for (const size of [375, 1100]) {
    await page.viewport(size, 800);
    expect(screen.container.scrollWidth).toBeLessThanOrEqual(size);
    if (shots) await page.screenshot({ path: shots + "/record-" + size + ".png" });
  }
  await table.getByRole("button", { name: "Verify packaging" }).click();
  expect(open).toHaveBeenCalledWith("check", "CK-2");
  const start = screen.getByRole("button", { name: "Ship release" });
  await start.click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Building")).toBeVisible();
  await expect.element(dialog.getByText("Shipped")).toBeVisible();
  await expect.element(dialog.getByText("EUR 12.50")).toBeVisible();
  if (shots) await page.screenshot({ path: shots + "/action.png" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(cancel.mock.calls[0]?.[1].input).toEqual({ orgId: "org", opId: "op-release" });
  await start.click();
  await screen.rerender(<Detail rev={8} />);
  await expect.element(dialog).not.toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
  await start.click();
  const accept = dialog.getByRole("button", { name: "Confirm" });
  await accept.click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("This entry or action changed. Open it again.");
  await start.click();
  await accept.click();
  await expect.element(screen.getByText("Saved")).toBeVisible();
  const input = {
    orgId: "org",
    space: "launch",
    list: "list:releases",
    key: "R-8",
    rev: 8,
    actionId: "ship",
  };
  expect(propose.mock.lastCall?.[1].input).toEqual(input);
  expect(confirm.mock.lastCall?.[1].input).toEqual({
    ...input,
    opId: "op-release",
    expectedPayloadHash: "seal",
  });
  await screen.rerender(<Detail rev={9} />);
  propose.mockReturnValueOnce(
    Effect.succeed({ _tag: "done", opId: "immediate", value: { key: "R-8", rev: 10 } }),
  );
  await start.click();
  await expect.element(screen.getByText("Saved")).toBeVisible();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(confirm).toHaveBeenCalledTimes(2);
});
