import { avalonSpaceValueText } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonSpaceMoveGroups } from "@t3tools/client-runtime/avalon/avalonSpaceTaskMove";
import type { AvalonSpaceField, AvalonSpaceList, AvalonSpaceRow } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { avalonSpaceFilterChoices, avalonSpaceRowLook } from "./avalonSpaceRowLook";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-14T12:00:00.000Z");
const people = [
  { id: "person:me", name: "Rhea" },
  { id: "person:zoya", name: "Zoya" },
];
const fields: ReadonlyArray<AvalonSpaceField> = [
  { name: "title", label: "Task", kind: "text", writes: true },
  {
    name: "state",
    label: "Status",
    kind: "choice",
    writes: true,
    options: [
      { id: "open", name: "Open" },
      { id: "doing", name: "In progress" },
      { id: "waiting", name: "Waiting" },
      { id: "done", name: "Done" },
    ],
  },
  { name: "owner", label: "Owner", kind: "person", writes: false },
  { name: "due", label: "Due", kind: "date", writes: false },
  {
    name: "xSpaceProof",
    label: "Proof",
    kind: "choice",
    writes: false,
    options: [{ id: "asked", name: "Changes asked" }],
  },
];
const row = (
  key: string,
  values: AvalonSpaceRow["values"],
  can: AvalonSpaceRow["can"] = { edit: true, remove: false },
): AvalonSpaceRow => ({ key, rev: 1, can, values: { title: key, ...values } });
const look = (one: AvalonSpaceRow, list: AvalonSpaceList = "work", own = fields) =>
  avalonSpaceRowLook(one, {
    list,
    block: { columns: ["title", "owner", "due"] },
    fields: new Map(own.map((field) => [field.name, field])),
    text: (field, value) =>
      avalonSpaceValueText({ people }, field, value, {
        day: (iso) => iso.slice(5, 10),
        locale: "en",
      }),
    me: "person:me",
    now: NOW,
    zone: undefined,
    groupedBy: undefined,
  });
const at = (days: number) => new Date(NOW + days * DAY).toISOString();

describe("avalonSpaceRowLook", () => {
  it("draws a task as Tasks does: late in the lead, its due day after, the Space's own field aside", () => {
    const shown = look(
      row("Review proof", { owner: "person:me", state: "open", due: at(-3), xSpaceProof: "asked" }),
    );
    expect(shown.stated).toBe(true);
    expect(shown.line).toMatchObject({ holder: "Rhea", lead: { text: "Late", tone: "late" } });
    expect(shown.line.rest).toBe("Due 12-11");
    expect(shown.aside).toEqual(["Changes asked"]);
    expect(shown.row.tick).toBe("done");
    expect(shown.move).toBe("needsYou");
  });

  it("names a row by its title when the layout puts a date first or leaves the title out", () => {
    const renewal: ReadonlyArray<AvalonSpaceField> = [
      ...fields.slice(0, 3),
      { name: "renewalDate", label: "Renewal date", kind: "date", writes: true },
      { name: "vendor", label: "Vendor", kind: "text", writes: true },
    ];
    const hosting = row("VEN-1", {
      title: "Hosting plan",
      state: "open",
      owner: "agent:chief",
      renewalDate: "2026-12-28",
      vendor: "Northwind Cloud",
    });
    for (const columns of [
      ["renewalDate", "title", "vendor", "state"],
      ["renewalDate", "vendor"],
    ]) {
      const shown = avalonSpaceRowLook(hosting, {
        list: "list:vendor_renewals",
        block: { columns },
        fields: new Map(renewal.map((field) => [field.name, field])),
        text: (field, value) =>
          avalonSpaceValueText({ people }, field, value, { day: (iso) => iso, locale: "en" }),
        me: "person:me",
        now: NOW,
        zone: undefined,
        groupedBy: undefined,
      });
      expect(shown.row.title).toBe("Hosting plan");
      expect(shown.line.rest).toBe("2026-12-28");
    }
  });

  it("ticks only what the reader may change, and reopens what is closed", () => {
    expect(
      look(row("Theirs", { owner: "person:me", state: "open" }, { edit: false, remove: false })).row
        .tick,
    ).toBeNull();
    expect(look(row("Agent's", { owner: "agent:lead", state: "open" })).row.tick).toBeNull();
    expect(look(row("Closed", { owner: "person:me", state: "done" })).row.tick).toBe("reopen");
    expect(
      look(row("A project", { owner: "person:me", state: "open" }), "projects").row.tick,
    ).toBeNull();
    const deal = look(row("A deal", { owner: "person:me", state: "won" }), "deals");
    expect([deal.stated, deal.row.tick]).toEqual([false, null]);
    const poFields: ReadonlyArray<AvalonSpaceField> = [
      { name: "title", label: "Order", kind: "text", writes: true },
      {
        name: "state",
        label: "Status",
        kind: "choice",
        writes: false,
        options: [
          { id: "draft", name: "Draft" },
          { id: "issued", name: "Issued" },
        ],
      },
    ];
    const po = look(row("PO-1", { title: "Lighting Rig", state: "draft" }), "list:po", poFields);
    expect([po.stated, po.row.tick, po.aside]).toEqual([false, null, ["Draft"]]);
    const governed = avalonSpaceRowLook(row("PO-2", { owner: "person:me", state: "open" }), {
      list: "list:po",
      block: { columns: ["title", "owner"] },
      fields: new Map(fields.map((field) => [field.name, field])),
      text: (field, value) =>
        avalonSpaceValueText({ people }, field, value, { day: (iso) => iso, locale: "en" }),
      me: "person:me",
      now: NOW,
      zone: undefined,
      groupedBy: undefined,
      governed: true,
    });
    expect([governed.stated, governed.row.tick]).toEqual([false, null]);
  });

  it("groups by whose move: yours due soon, others' in motion, the rest coming up, late first", () => {
    const rows = [
      row("Later", { owner: "person:me", state: "open", due: at(20) }),
      row("Soon", { owner: "person:me", state: "open", due: at(2) }),
      row("Overdue", { owner: "person:me", state: "open", due: at(-1) }),
      row("With client", { owner: "person:me", state: "waiting", due: at(1) }),
      row("Zoya doing", { owner: "person:zoya", state: "doing" }),
      row("Zoya open", { owner: "person:zoya", state: "open" }),
    ];
    const looks = new Map(rows.map((one) => [one.key, look(one)]));
    const groups = avalonSpaceMoveGroups(rows, (one) => looks.get(one.key)!, false).map((group) => [
      group.move,
      group.rows.map((one) => one.key),
    ]);
    expect(groups).toEqual([
      ["needsYou", ["Overdue", "Soon"]],
      ["waiting", ["With client", "Zoya doing"]],
      ["comingUp", ["Later", "Zoya open"]],
      ["closed", []],
    ]);
  });

  it("offers only the values the block lets through, and late or due soon by the due date", () => {
    const choices = avalonSpaceFilterChoices(fields, [
      { field: "state", op: "not", value: "done" },
    ]);
    expect(choices.menus.map((menu) => [menu.title, menu.items.map((item) => item.title)])).toEqual(
      [["Status", ["Open", "In progress", "Waiting"]]],
    );
    expect(choices.dates.map((one) => one.title)).toEqual(["Late", "Due this week"]);
    expect(choices.byId.get(choices.menus[0]!.items[1]!.id)).toEqual({
      field: "state",
      op: "is",
      value: "doing",
    });
  });
});
