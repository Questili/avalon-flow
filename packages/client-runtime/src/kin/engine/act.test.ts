import type {
  KinEngineActResult,
  KinEngineCommand,
  KinEngineDoable,
  KinEngineListBlock,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import type { AtomCommandResult } from "../../state/runtime.ts";
import { kinActLeads, makeKinEngineTaps } from "./act.ts";
import {
  kinDraftValue,
  kinFieldSent,
  kinFormCommand,
  kinFormMissing,
  kinFormParts,
  kinFormStart,
  kinFormTells,
  kinFormTold,
  kinSameChoices,
  kinUndo,
} from "./forms.ts";
import { kinUploadPart } from "./files.ts";
import { makeKinManySend, type KinManyCalls } from "./many.ts";
import {
  kinPickAdded,
  kinPickAddForm,
  kinPickAddLabel,
  kinPickAddNow,
  kinPicked,
  kinPickNear,
  kinPickRead,
} from "./picks.ts";
import { KIN_ENGINE_SAMPLES } from "./samples.ts";

const pay: ReadonlyArray<KinEngineCommand> = [
  { do: "add", kind: "payments", with: { invoice: "invoices:41", amount: 1_000_000 } },
];
type Sent = AtomCommandResult<KinEngineActResult, unknown>;
const done: Sent = AsyncResult.success({ _tag: "done", seq: 419, wrote: [] });
const lost: Sent = AsyncResult.failure(Cause.fail(new Error("The connection closed.")));

it("saves a change to many once when its answer was lost, and looks again when records moved", async () => {
  const sent: Array<string> = [];
  const looked = { count: 1, changes: 1, same: 0, stays: [], what: "", undo: { can: true } };
  const answers: Array<Awaited<ReturnType<KinManyCalls["apply"]>>> = [
    { ok: false, problem: "Lost", unanswered: true },
    { ok: false, problem: "Something moved" },
    { ok: true, value: { batch: "many-1", seq: 1, changes: 1, undo: true } },
  ];
  let id = 0;
  const send = makeKinManySend({
    orgId: "org" as never,
    newId: () => `request-${(id += 1)}`,
    calls: {
      check: async () => ({ ok: true, value: { ...looked, notices: [], fingerprint: `f${id}` } }),
      apply: async ({ requestId, fingerprint }) => {
        sent.push(`${requestId} ${fingerprint}`);
        return answers[sent.length - 1]!;
      },
      undo: async () => ({ ok: true, value: { changes: 1, stays: [] } }),
    },
  });
  const press = () => send({ _tag: "some", ids: ["months:1"] }, { _tag: "move", by: "bill" });
  expect(await press()).toMatchObject({ ok: false, unanswered: true });
  expect(await press()).toMatchObject({ ok: true, saved: { changes: 1 } });
  expect(sent).toEqual(["request-1 f0", "request-1 f0", "request-2 f1"]);
});

it("leads with the next step, not with a way out that jumps past others", () => {
  const move = (to: string) => ({ id: "m", kind: "k", label: "M", asks: [], confirm: false, to });
  const stages = ["asked", "approved", "refused", "cancelled"];
  expect(kinActLeads(move("approved"), stages, "asked")).toBe(true);
  expect(kinActLeads(move("cancelled"), stages, "approved")).toBe(false);
  expect(kinActLeads(move("done"), ["open", "doing", "done"], "doing")).toBe(true);
});

it("starts fields again from the record picked on a new one, and blank while nothing says", () => {
  const sale = (item: string | null, price: number | null): KinEngineDoable => ({
    id: "add",
    kind: "sales",
    label: "Add sale",
    confirm: false,
    asks: [
      {
        name: "item",
        label: "Item",
        type: { _tag: "link", kind: "items", many: false },
        need: true,
        ...(item === null ? {} : { start: { _tag: "links", to: [{ id: item, title: item }] } }),
      },
      {
        name: "each",
        label: "Each",
        type: { _tag: "number", places: 0 },
        need: true,
        from: "item",
        ...(price === null ? {} : { start: price }),
      },
    ],
  });
  const opened = sale("items:1", 450);
  const start = kinFormStart(opened);
  expect(kinFormTells(opened, start)).toEqual(new Map());
  const tells = kinFormTells(opened, { ...start, item: [{ id: "items:2", text: "Two" }] });
  expect(tells).toEqual(new Map([["item", "items:2"]]));
  expect(kinFormTold(opened, new Map([["item", sale("items:2", 600)]]))).toEqual({ each: "600" });
  // Never the price of the one picked before.
  expect(kinFormTold(opened, new Map([["item", undefined]]))).toEqual({ each: "" });
  expect(kinFormTold(opened, new Map())).toEqual({});
});

describe("a tap", () => {
  it("keeps its request id when no answer came, and takes a new one once the host has answered", async () => {
    const ids: Array<string> = [];
    const answers = [lost, done, done];
    let count = 0;
    const tapFor = makeKinEngineTaps({
      newId: () => `request-${(count += 1)}`,
      online: () => true,
      send: async ({ requestId }) => {
        ids.push(requestId);
        return answers.shift()!;
      },
    });
    expect(await tapFor(pay).run()).toMatchObject({ _tag: "unsent" });
    // Save pressed twice on the same form: one request between them.
    const [first, second] = await Promise.all([tapFor(pay).run(), tapFor(pay).run()]);
    expect(first).toBe(second);
    expect(first).toMatchObject({ _tag: "done" });
    expect(ids).toEqual(["request-1", "request-1"]);
    await tapFor(pay).run();
    expect(ids).toEqual(["request-1", "request-1", "request-2"]);
  });
});

describe("a form", () => {
  const about = KIN_ENGINE_SAMPLES.invoiceRecord.about!;
  const payment = about.can.find((one) => one.id === "add")!;

  it("opens at what is owed and sends minor units and ids", () => {
    const start = kinFormStart(payment);
    expect(start.amount).toBe("24000");
    expect(kinFormMissing(payment, { ...start, amount: " " })).toEqual(["amount"]);
    const sent = kinFormCommand(payment, { ...start, amount: "10,000.50" });
    expect(sent).toEqual({
      ok: true,
      uploads: [],
      command: {
        do: "add",
        kind: "payments",
        with: {
          invoice: "invoices:41",
          how: "cash",
          amount: { minor: 1_000_050, currency: "INR" },
          paid_on: "2026-12-22",
        },
      },
    });
    expect(kinFormCommand(payment, { ...start, amount: "ten" })).toMatchObject({
      ok: false,
      problems: { amount: "Enter an amount." },
    });
  });

  it("sends a new file with the field that names it, and nothing of one taken off again", () => {
    const upload = {
      type: "file",
      id: "up-1",
      name: "slip.pdf",
      mimeType: "application/pdf",
      sizeBytes: 546,
    } as const;
    const proof = [kinUploadPart(upload)];
    const start = { ...kinFormStart(payment), amount: "10" };
    expect(kinFormCommand(payment, { ...start, proof })).toMatchObject({
      uploads: [upload],
      command: { with: { proof: "up-1" } },
    });
    expect(kinFormCommand(payment, { ...start, proof: [] })).toMatchObject({ uploads: [] });
  });

  it("asks for a field that goes with a choice once that is chosen, and keeps what is filled in", () => {
    const how = {
      name: "how",
      label: "How",
      need: false,
      type: {
        _tag: "choice",
        of: [
          { id: "call", label: "Call" },
          { id: "meeting", label: "Meeting" },
        ],
      },
      start: "call",
    } as const;
    const place = {
      name: "place",
      label: "Where",
      need: false,
      type: { _tag: "text" },
      applies: [{ field: "how", is: ["meeting"] }],
    } as const;
    const visit = { ...payment, id: "add", asks: [how, place] };
    const asked = (draft: Record<string, string>) =>
      kinFormParts(visit, kinFormStart(visit), undefined, draft).first.map((one) => one.name);
    expect(asked({ how: "call", place: "" })).toEqual(["how"]);
    expect(asked({ how: "meeting", place: "" })).toEqual(["how", "place"]);
    expect(asked({ how: "call", place: "Office" })).toEqual(["how", "place"]);
    // This person's form doesn't ask what it goes by, so nothing tells it to hide.
    expect(asked({ place: "" })).toEqual(["how", "place"]);
    // One it begins with by itself was filled in by nobody.
    const begun = { ...visit, asks: [how, { ...place, start: "Office" }] };
    const start = kinFormStart(begun);
    expect(kinFormParts(begun, start).first.map((one) => one.name)).toEqual(["how"]);
  });

  it("never tucks away the only field asked for", () => {
    const asks = payment.asks.filter((field) => field.name === "proof");
    const one = { ...payment, id: "edit", asks: asks.map((field) => ({ ...field, more: true })) };
    expect(kinFormParts(one, {})).toMatchObject({ first: [{ name: "proof" }], later: [] });
  });

  it("types several texts as one, even when a text holds a comma", () => {
    const type = { _tag: "text", many: true } as const;
    for (const texts of [["Retainer", "Pune"], ["Pune, west"], ["Pune, west", "Retainer"]]) {
      const draft = kinDraftValue({ _tag: "texts", texts });
      expect(kinFieldSent({ name: "tags", type }, draft)).toEqual({ ok: true, value: texts });
    }
  });

  it("keeps both by naming the records it isn't", () => {
    const like = [about.row];
    expect(kinSameChoices({ _tag: "same", step: 0, like }, pay).both).toEqual([
      { ...pay[0], notSameAs: ["invoices:41"] },
    ]);
  });
});

it("takes a day on its own where a time may be given too", () => {
  const due = { name: "due", type: { _tag: "date", time: true } } as const;
  for (const said of ["2026-12-23", "2026-12-23T10:00"])
    expect(kinFieldSent(due, said)).toEqual({ ok: true, value: said });
  expect(kinFieldSent(due, "2026-12-23T25:00").ok).toBe(false);
});

it("undoes a move through a two-step path back and returns null when no move goes back", () => {
  const can = [
    {
      id: "finish",
      kind: "tasks",
      label: "Mark done",
      asks: [],
      confirm: false,
      to: "done",
      back: { open: "reopen" },
      backSteps: { doing: ["reopen", "start"] },
    },
    {
      id: "reopen",
      kind: "tasks",
      label: "Reopen",
      asks: [],
      confirm: false,
      to: "open",
      back: { done: "finish" },
    },
    {
      id: "start",
      kind: "tasks",
      label: "Start",
      asks: [],
      confirm: false,
      to: "doing",
      back: { open: "not_started" },
    },
    {
      id: "issue",
      kind: "invoices",
      label: "Issue",
      asks: [],
      confirm: true,
      to: "issued",
    },
  ] as const;
  const doingRow = {
    id: "tasks:1",
    kind: "tasks",
    rev: 2,
    title: "Print banner",
    stage: "doing",
    cells: {},
    can: ["finish"],
  };
  expect(
    kinUndo({
      command: { do: "move", id: "tasks:1", rev: 2, by: "finish" },
      row: doingRow,
      rev: 3,
      move: can[0],
      can,
      fields: [],
    }),
  ).toEqual([
    { do: "move", id: "tasks:1", rev: 3, by: "reopen" },
    { do: "move", id: "tasks:1", by: "start" },
  ]);
  expect(
    kinUndo({
      command: { do: "move", id: "invoices:1", rev: 1, by: "issue" },
      row: {
        id: "invoices:1",
        kind: "invoices",
        rev: 1,
        title: "INV-1",
        stage: "draft",
        cells: {},
        can: ["issue"],
      },
      rev: 2,
      move: can[3],
      can,
      fields: [],
    }),
  ).toBeNull();
});

describe("adding what a field points at", () => {
  const text = { _tag: "text" } as const;
  const name = { name: "called", label: "Called", type: text, need: true };
  const boats: KinEngineListBlock = {
    _tag: "list",
    id: "pick.boats",
    label: "Boats",
    kind: "boats",
    views: ["rows"],
    columns: [{ name: "called", label: "Called", type: text, worked: false, editable: true }],
    can: [{ id: "add", kind: "boats", label: "New boat", asks: [name], confirm: false }],
    rows: [{ id: "boats:1", kind: "boats", rev: 1, title: "Marlin", cells: {}, can: [] }],
    count: 1,
    empty: "No boats yet.",
  };

  it("takes the typed name into the kind's own form and hands back what was saved", () => {
    const picked = kinPicked(boats);
    expect(kinPickAddLabel(picked, "")).toBe("New boat");
    expect(kinPickAddLabel(picked, " Heron ")).toBe("Add “Heron”");
    expect(kinPickAddLabel(picked, "marlin")).toBeNull();
    const form = kinPickAddForm(picked.add!, " Heron ");
    const made = kinFormCommand(form, kinFormStart(form));
    if (!made.ok || made.command === null) throw new Error("not sent");
    expect(kinPickAddNow(picked.add!, " Heron ")).toEqual(made.command);
    expect(kinPickAddNow(picked.add!, " ")).toBeNull();
    const [name] = picked.add!.can.asks;
    const length = { ...name!, name: "length", need: true };
    const more = { ...picked.add!.can, asks: [name!, length] };
    expect(kinPickAddNow({ ...picked.add!, can: more }, "Heron")).toBeNull();
    const wrote = [{ id: "boats:2", kind: "boats", rev: 1 }];
    expect(kinPickAdded(picked.add!, { _tag: "done", seq: 2, wrote }, [made.command])).toEqual({
      id: "boats:2",
      text: "Heron",
    });
  });

  it("says whose each one is, as two may have one name", () => {
    const link = { _tag: "link", kind: "people", many: false } as const;
    const owner = { name: "owner", label: "Owner", type: link, worked: false, editable: true };
    const whose = (title: string) =>
      ({ owner: { _tag: "links", to: [{ id: "p:1", title }] } }) as const;
    const [marlin] = boats.rows;
    const { options } = kinPicked({
      ...boats,
      columns: [...boats.columns, owner],
      rows: [
        { ...marlin!, cells: whose("Asha") },
        { ...marlin!, id: "boats:2", cells: whose("Marlin") },
      ],
    });
    expect(options).toEqual([
      { id: "boats:1", name: "Marlin", beside: "Asha" },
      { id: "boats:2", name: "Marlin" },
    ]);
  });

  it("offers first what goes with the record picked in another field", async () => {
    const link = { _tag: "link", kind: "people", many: false } as const;
    const owner = { name: "owner", label: "Owner", type: link, worked: false, editable: true };
    const [marlin] = boats.rows;
    const all = {
      ...boats,
      columns: [...boats.columns, owner],
      rows: [marlin!, { ...marlin!, id: "boats:2", title: "Heron" }],
    };
    const near = kinPickNear(
      [
        { ...owner, need: true },
        { ...name, name: "boat", type: { ...link, kind: "boats" } },
      ],
      { owner: [{ id: "people:7", text: "Asha" }], boat: [{ id: "boats:1", text: "Marlin" }] },
      "boat",
    );
    const read = await kinPickRead(async ({ filters }) => {
      if (filters === undefined) return { ok: true, value: all };
      expect(filters).toEqual([{ name: "owner", is: ["people:7"] }]);
      return { ok: true, value: { ...all, rows: [all.rows[1]!] } };
    }, near);
    expect(read.ok && read.value.rows.map((one) => one.id)).toEqual(["boats:2", "boats:1"]);
  });

  it("offers nothing to someone who may not add one", () => {
    expect(kinPickAddLabel(kinPicked({ ...boats, can: [] }), "Heron")).toBeNull();
  });
});
