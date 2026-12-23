import {
  KIN_CURRENCY_CODES,
  type KinSpaceActions,
  type KinSpaceField,
  type KinSpaceView,
} from "@t3tools/contracts";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import { spaceFileChanges, spaceFileEdit, kinSpaceDraft, kinSpaceEdit } from "./kinSpaceFields.ts";
import { spaceAddPlan, spaceAddValues } from "./kinSpaceAdd.ts";

type Item = KinSpaceActions["items"][number];
const item = (more: Partial<Item>): Item => ({
  id: "add",
  label: "Add",
  op: "record.add",
  list: "clients",
  ask: ["title"],
  ...more,
});
const clients: KinSpaceField[] = [
  { name: "title", label: "Name", kind: "text", writes: true },
  { name: "source", label: "Came from", kind: "text", writes: true },
  { name: "owner", label: "Looks after", kind: "person", writes: true },
  { name: "notes", label: "Notes", kind: "text", writes: true, multiline: true },
  { name: "created", label: "Added", kind: "date", writes: false },
];
const leads: KinSpaceField[] = [
  { name: "title", label: "Lead", kind: "text", writes: true },
  {
    name: "state",
    label: "Status",
    kind: "choice",
    writes: true,
    options: [{ id: "open", name: "Open" }],
  },
  { name: "size", label: "Size", kind: "number", writes: true },
  { name: "brief", label: "Brief", kind: "text", writes: true },
  { name: "due", label: "Due", kind: "date", writes: false },
];
const view: Pick<KinSpaceView, "lists" | "people"> = {
  people: [
    { id: "person:asha", name: "Asha" },
    { id: "someone", name: "Not a principal" },
  ],
  lists: [
    { list: "clients", fields: clients, rows: [], more: 0 },
    { list: "list:leads", fields: leads, rows: [], more: 0 },
    { list: "deals", fields: [], rows: [], more: 0 },
  ],
};
const why = (plan: ReturnType<typeof spaceAddPlan>) =>
  plan._tag === "refused" ? mSource(plan.why) : plan._tag;

describe("spaceAddPlan", () => {
  it("runs plain clients, vendors and owner hand-offs that the host's writer takes", () => {
    const vendor = item({ ask: ["title", "owner", "notes"], set: { kind: "vendor" } });
    const plan = spaceAddPlan(view, vendor);
    expect(plan._tag).toBe("ask");
    if (plan._tag !== "ask") return;
    expect(plan.ask.map(({ name, required }) => [name, required])).toEqual([
      ["title", true],
      ["owner", false],
      ["notes", false],
    ]);
    expect(plan.ask[1]?.options).toEqual([{ id: "person:asha", name: "Asha" }]);
    expect(spaceAddValues(vendor, plan.ask, { title: " Acme ", owner: "someone" })).toBeNull();
    expect(spaceAddValues(vendor, plan.ask, { title: " Acme ", owner: "person:asha" })).toEqual({
      kind: "vendor",
      title: "Acme",
      owner: "person:asha",
      notes: null,
    });
    expect(spaceAddPlan(view, item({}))._tag).toBe("ask");
    expect(spaceAddPlan(view, item({ set: { owner: "person:asha" } }))._tag).toBe("ask");
  });

  it("refuses, with the field, anything the host would drop or reject", () => {
    expect(why(spaceAddPlan(view, item({ set: { kind: "lead" } })))).toBe(
      "This action sets kind to a value the list doesn't accept.",
    );
    expect(why(spaceAddPlan(view, item({ ask: ["title", "created"] })))).toBe(
      "Added can't be filled in when adding from this space.",
    );
    expect(why(spaceAddPlan(view, item({ set: { owner: "person:gone" } })))).toBe(
      "This action sets Looks after to a value the list doesn't accept.",
    );
    expect(why(spaceAddPlan(view, item({ ask: ["source"] })))).toBe(
      "This action never asks for a name, so it can't add anything.",
    );
    expect(why(spaceAddPlan(view, item({ ask: ["title", "title"] })))).toBe(
      "This action asks for Name twice, so it can't run.",
    );
    expect(why(spaceAddPlan(view, item({ set: { title: "Acme" } })))).toBe(
      "This action both asks for Name and fills it in, so it can't run.",
    );
    const owner = {
      ...view,
      lists: [
        {
          list: "clients" as const,
          fields: clients.map((one) => ({ ...one, writes: one.name !== "owner" })),
          rows: [],
          more: 0,
        },
      ],
    };
    expect(why(spaceAddPlan(owner, item({ ask: ["title", "owner"] })))).toBe(
      "Looks after can't be filled in when adding from this space.",
    );
    expect(why(spaceAddPlan(view, item({ list: "work" })))).toBe(
      "Entries in this list can't be added from a space.",
    );
  });

  it("opens the deal form only when it asks for everything the action does", () => {
    expect(spaceAddPlan(view, item({ list: "deals", ask: ["title", "value"] }))._tag).toBe("deal");
    expect(why(spaceAddPlan(view, item({ list: "deals", set: { stage: "won" } })))).toBe(
      "A new deal opens the deal form, which can't take this action's preset values.",
    );
    expect(why(spaceAddPlan(view, item({ list: "deals", ask: ["title", "owner"] })))).toBe(
      "The deal form doesn't ask for owner, so this action can't run.",
    );
  });

  it("sends only writable register fields, separates attachments and refuses invalid links and dates", () => {
    const fields: KinSpaceField[] = [
      leads[0]!,
      leads[1]!,
      { name: "owner", label: "Owner", kind: "person", writes: true },
      { name: "charge", label: "Charge", kind: "money", writes: true },
      { name: "day", label: "Inspection", kind: "date", writes: true },
      { name: "account", label: "Account", kind: "link", to: "list:accounts", writes: true },
      { name: "photo", label: "Evidence", kind: "text", attachment: true, writes: true },
      { name: "address", label: "Address", kind: "text", writes: false },
    ];
    const action = item({ list: "list:leads" });
    const plan = spaceAddPlan(
      { ...view, lists: [{ list: "list:leads", fields, rows: [], more: 0 }] },
      action,
    );
    if (plan._tag !== "ask") throw new Error(why(plan));
    const draft = {
      title: "Inspection",
      charge: "EUR 12.34",
      account: "ACC-1",
      day: "2026-11-10",
      address: "Secret",
    };
    const files = { photo: [{ id: "proof", name: "Inspection.jpg" }] };
    const read = (patch: Partial<typeof draft>) =>
      spaceAddValues(action, plan.ask, { ...draft, ...patch }, "GBP", files);
    expect(read({})).toEqual({
      title: "Inspection",
      charge: { minor: 1234, currency: "EUR" },
      account: "ACC-1",
      day: "2026-11-10",
    });
    expect(read({ day: "2026-02-30" })).toBeNull();
    expect(read({ account: "North" })).toBeNull();
    expect(read({ charge: "GBP 1.0001" })).toBeNull();
    expect(spaceFileChanges(files)).toEqual({ files: { photo: ["proof"] } });
    expect(spaceFileEdit("photo", [])).toEqual({ values: {}, files: { photo: null } });
    expect(kinSpaceDraft(fields[4]!, "2026-12-11T23:30:00Z", "Asia/Tokyo")).toBe("2026-12-12");
  });
  it("shows an amount to change as it reads everywhere, and takes it back as it was", () => {
    const charge = { name: "charge", label: "Charge", kind: "money", writes: true } as const;
    expect(kinSpaceDraft(charge, { minor: 900000, currency: "INR" })).toBe("₹9,000");
    for (const currency of KIN_CURRENCY_CODES) {
      const money = { minor: 123456789, currency };
      expect(kinSpaceEdit(charge, kinSpaceDraft(charge, money), currency)).toEqual({
        charge: money,
      });
    }
  });
  it("keeps a team list's starting status as a preset and checks each typed value", () => {
    expect(spaceAddPlan(view, item({ list: "list:leads" }))).toEqual({
      _tag: "entry",
      list: "leads",
    });
    const sized = item({
      list: "list:leads",
      ask: ["title", "size", "brief"],
      set: { state: "open" },
    });
    const plan = spaceAddPlan(view, sized);
    if (plan._tag !== "ask") throw new Error(why(plan));
    expect(plan.fixed.map(({ field, value }) => [field.name, value])).toEqual([["state", "open"]]);
    expect(spaceAddValues(sized, plan.ask, { title: "Visit", size: "12 rooms" })).toBeNull();
    expect(spaceAddValues(sized, plan.ask, { title: "Visit", brief: "x".repeat(501) })).toBeNull();
    expect(spaceAddValues(sized, plan.ask, { title: "Visit", size: "-2.5" })).toEqual({
      state: "open",
      title: "Visit",
      size: "-2.5",
      brief: null,
    });
    expect(
      why(
        spaceAddPlan(
          view,
          item({ list: "list:leads", ask: ["title", "state"], set: { size: "1" } }),
        ),
      ),
    ).toBe("New entries start with the list's own status, so this action can't ask for one.");
    expect(why(spaceAddPlan(view, item({ list: "list:leads", set: { state: "closed" } })))).toBe(
      "This action sets Status to a value the list doesn't accept.",
    );
    expect(why(spaceAddPlan(view, item({ list: "list:leads", set: { due: "2026-12-31" } })))).toBe(
      "Due can't be filled in when adding from this space.",
    );
  });
});
