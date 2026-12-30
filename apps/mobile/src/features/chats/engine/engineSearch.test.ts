import { avalonFormParts, avalonFormStart } from "@t3tools/client-runtime/avalon/engine/forms";
import type { AvalonEngineQuickAddResult } from "@t3tools/contracts/avalonEngineSearch";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it } from "vite-plus/test";

import { engineQuickAddRows } from "./engineSearch";

const about = {
  id: "orders:1",
  kind: "orders",
  rev: 2,
  title: "Harbor",
  can: [],
  cells: { total: { _tag: "money", amounts: [{ minor: 100, currency: "EUR" }] } },
} as const;
const option = {
  space: "orders",
  spaceName: "Orders",
  kind: "shipments",
  one: "Shipment",
  many: "Shipments",
  sameSpace: true,
  prefilled: ["Harbor"],
  doable: {
    id: "add",
    kind: "shipments",
    label: "Add shipment",
    confirm: false,
    asks: [
      {
        name: "order",
        label: "Order",
        need: true,
        type: { _tag: "link", kind: "orders", many: false },
        start: { _tag: "links", to: [{ id: about.id, title: about.title }] },
      },
      { name: "carrier", label: "Carrier", need: true, type: { _tag: "text" }, start: "Air" },
    ],
  },
} as const;
const answer = { options: [option], about } satisfies AvalonEngineQuickAddResult;

it("offers only host actions before typing and starts the form from the authorized parent and defaults", () => {
  const read = AsyncResult.success({ ...answer, row: about, currency: "BAD" });
  const { rows } = engineQuickAddRows(read, "");
  expect(rows.map((row) => row.form.doable.label)).toEqual(["Add shipment"]);
  const { form } = rows[0]!;
  expect(form).toEqual({
    space: option.space,
    doable: option.doable,
    row: null,
    about,
    currency: "EUR",
  });
  const start = avalonFormStart(form.doable);
  expect(start.carrier).toBe("Air");
  expect(avalonFormParts(form.doable, start, form.about).settled).toBe(true);
  expect(engineQuickAddRows(read, "parcel").rows).toEqual([]);
  const global = engineQuickAddRows(AsyncResult.success({ options: [option] }), "ship");
  expect(global.rows[0]?.form).toEqual({ space: option.space, doable: option.doable, row: null });
});

it("distinguishes loading and failure from no permitted actions without retaining old defaults", () => {
  expect(engineQuickAddRows(null, "")).toEqual({ status: "loading", rows: [] });
  const failed = AsyncResult.fail("offline");
  expect(engineQuickAddRows(failed, "")).toEqual({
    status: "failed",
    cause: failed.cause,
    rows: [],
  });
  expect(engineQuickAddRows(AsyncResult.success({ options: [] }), "")).toEqual({
    status: "ready",
    rows: [],
  });
});
