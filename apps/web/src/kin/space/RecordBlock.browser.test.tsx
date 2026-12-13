import { kinSpaceAmount, kinSpaceValueText } from "@t3tools/client-runtime/kin/kinSpace";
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

import { render } from "../../../test/render";
import type { Kit } from "./kit";
import { ListBlock } from "./ListBlock";
import { RecordBlock } from "./RecordBlock";

const TEST_TARGET = { environmentId: "env", orgId: "org" } as unknown as Kit["target"];

const NAME: KinSpaceField = { name: "name", label: "Name", kind: "text", writes: true };
const CAME: KinSpaceField = { name: "came", label: "Came from", kind: "text", writes: true };

const prospect = (key: string, name: string, came: string | null): KinSpaceRow => ({
  key,
  rev: 1,
  values: { name, came },
  can: { edit: true, remove: true },
});

const TABLE: KinSpaceListBlock = {
  type: "list",
  id: "all",
  title: "Prospects",
  layout: "table",
  source: { list: "clients" },
  columns: ["name", "came"],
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
    lists: [{ list: "clients", fields: [NAME, CAME], rows, more: 0 }],
  };
  const send = {
    change: async (op: { readonly _tag: string; readonly key: string }) => {
      if (op._tag === "remove") setRows((now) => now.filter((row) => row.key !== op.key));
      return { ok: true, value: { rev: 2 } };
    },
  } as unknown as Kit["send"];
  const kit: Kit = {
    target: TEST_TARGET,
    view,
    m,
    now: 0,
    param: open ?? undefined,
    settling: false,
    text: (field, value) =>
      kinSpaceValueText(view, field, value, { day: (iso) => iso, locale: "en-IN" }),
    amount: (amount, currency) => kinSpaceAmount(amount, currency, "en-IN"),
    reshape: () => undefined,
    edit: async () => true,
    send,
    openKey: open,
    open: (_page, key) => setOpen(key),
    owner: null,
    narrowTo: () => undefined,
    close: () => setOpen(null),
  };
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
