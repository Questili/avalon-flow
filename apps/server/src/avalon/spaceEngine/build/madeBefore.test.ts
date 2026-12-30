import { assert, it } from "@effect/vitest";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";

import { makeMemoryStore } from "../service/memoryStore.ts";
import type { Cmd, RawRow, SpaceStore } from "../types.ts";
import { madeBefore } from "./madeBefore.ts";

const orgId = AvalonOrgId.make("org-made");
const SHOP = `space: shop
name: Shop
kinds:
  buyers:
    title: name
    fields:
      name: {type: text, need: true}
      phone: {type: text}
      age: {type: number}
  orders:
    title: what
    fields:
      what: {type: text, need: true}
      buyer: {type: link, to: buyers}
      file: {type: file, print: slip}
    prints: [slip]
`;

it.effect("a correction names the PDFs made before it, on the record and on what links to it", () =>
  Effect.gen(function* () {
    const store = makeMemoryStore({
      sources: [{ space: "shop", version: 1, body: SHOP }],
      today: () => "2026-12-22",
    });
    const { c } = yield* store.company(orgId);
    const who = { id: "rhea", owner: true, roles: [] };
    const made = yield* store.act(orgId, who, {
      requestId: "seed",
      via: "app",
      commands: [
        { do: "add", kind: "buyers", as: "b", with: { name: "Sunita", phone: "98400 11111" } },
        { do: "add", kind: "orders", with: { what: "Lamp", buyer: "$b" } },
        { do: "add", kind: "buyers", with: { name: "Dev", phone: "98400 22222" } },
      ],
    });
    if (!("ok" in made)) throw new Error(JSON.stringify(made));
    const [buyer, order, other] = made.wrote.map((one) => one.id) as [string, string, string];
    // The app alone keeps a print, once it is made: these rows read as they do from then on.
    const printed = (row: RawRow | undefined) =>
      row?.id === order ? { ...row, cells: { ...row.cells, file: "f1" } } : row;
    const kept: SpaceStore = {
      ...store,
      record: (...ask) => Effect.map(store.record(...ask), printed),
      list: (...ask) =>
        Effect.map(store.list(...ask), (page) =>
          page === undefined ? page : { ...page, rows: page.rows.map((row) => printed(row)!) },
        ),
      files: () => Effect.succeed(new Map([["f1", { id: "f1", name: "Slip.pdf" } as never]])),
    };
    const after = (...commands: ReadonlyArray<Cmd>) => madeBefore(kept, orgId, who, c, commands);
    const phone: Cmd = { do: "edit", id: buyer, with: { phone: "98400 33333" } };
    assert.include(yield* after(phone), `Slip.pdf (${order})`);
    assert.include(yield* after({ do: "edit", id: buyer, with: { phone: null } }), "Slip.pdf");
    assert.include(yield* after({ do: "edit", id: order, with: { what: "Desk" } }), "Slip.pdf");
    // Nothing in words was put right, or nothing was made of it.
    for (const quiet of [
      { do: "edit", id: buyer, with: { phone: "98400 11111" } },
      { do: "edit", id: buyer, with: { age: 40 } },
      { do: "edit", id: other, with: { phone: "98400 33333" } },
      { do: "add", kind: "buyers", with: { name: "Mia" } },
    ] satisfies ReadonlyArray<Cmd>)
      assert.isUndefined(yield* after(quiet), JSON.stringify(quiet));
  }),
);
