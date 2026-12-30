import type {
  AvalonEngineActResult,
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEngineListBlock,
} from "@t3tools/contracts/avalonEngine";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import type { AtomCommandResult } from "../../state/runtime.ts";
import { avalonActDoes, makeAvalonEngineTaps } from "./act.ts";
import { avalonActLeads } from "./spaceLook.ts";
import {
  avalonClearDateTime,
  avalonDraftValue,
  avalonFieldSent,
  avalonAmountCurrency,
  avalonFormCommand,
  avalonFormKept,
  avalonFormParts,
  avalonFormStart,
  avalonIsSwitch,
  avalonMergeEditConflict,
  avalonFormTells,
  avalonFormTold,
  avalonPaidMyself,
  type AvalonEngineDraft,
  avalonSameChoices,
  avalonUndo,
} from "./forms.ts";
import { avalonUploadPart } from "./files.ts";
import { avalonManyUndoSaid, makeAvalonManySend, type AvalonManyCalls } from "./many.ts";
import {
  avalonPickAdded,
  avalonPickAddForm,
  avalonPickAddLabel,
  avalonPickAddNow,
  avalonPicked,
  avalonPickNear,
  avalonPickRead,
} from "./picks.ts";
import { AVALON_ENGINE_SAMPLES } from "./samples.testkit.ts";

const pay: ReadonlyArray<AvalonEngineCommand> = [
  { do: "add", kind: "payments", with: { invoice: "invoices:41", amount: 1_000_000 } },
];
type Sent = AtomCommandResult<AvalonEngineActResult, unknown>;
const done: Sent = AsyncResult.success({ _tag: "done", seq: 419, wrote: [] });
const lost: Sent = AsyncResult.failure(Cause.fail(new Error("The connection closed.")));

it("saves a change to many once when its answer was lost, and looks again when records moved", async () => {
  const sent: Array<string> = [];
  const looked = { count: 1, changes: 1, same: 0, stays: [], what: "", undo: { can: true } };
  const answers: Array<Awaited<ReturnType<AvalonManyCalls["apply"]>>> = [
    { ok: false, problem: "Lost", unanswered: true },
    { ok: false, problem: "Something moved" },
    { ok: true, value: { batch: "many-1", seq: 1, changes: 1, undo: true } },
  ];
  let id = 0;
  const send = makeAvalonManySend({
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

it("an Undo that leaves some unseen gives the host's one line, and no number to subtract from", () => {
  const stays = [{ say: "Someone changed it since.", count: 2, records: [] }];
  const said = (undone: object) =>
    avalonManyUndoSaid({ ok: true, undone: { changes: 0, stays: [], ...undone } }, mSource);
  const stayed = "Some changes stay.";
  expect(said({ stayed })).toBe(stayed);
  expect(said({ stayed, stays })).toBe(
    "2 stayed as they are: Someone changed it since. Some changes stay.",
  );
  expect(said({ changes: 3, stays })).toBe(
    "3 put back. 2 stayed as they are: Someone changed it since.",
  );
  expect(said({ changes: 3 })).toBeNull();
});

it("leads with the next step, not with a way out that jumps past others", () => {
  const move = (to: string) => ({ id: "m", kind: "k", label: "M", asks: [], confirm: false, to });
  const stages = ["asked", "approved", "refused", "cancelled"];
  expect(avalonActLeads(move("approved"), stages, "asked")).toBe(true);
  expect(avalonActLeads(move("cancelled"), stages, "approved")).toBe(false);
  expect(avalonActLeads(move("done"), ["open", "doing", "done"], "doing")).toBe(true);
});

it("tells what a step does by the stages of its Space, whatever its words are", () => {
  const stages = [
    { id: "a", label: "Seed" },
    { id: "b", label: "Potted" },
    { id: "c", label: "Drop", done: true },
    { id: "d", label: "Done", done: true },
    { id: "e", label: "Void", done: true },
  ];
  const does = (act: Partial<AvalonEngineDoable>, stage = "b") =>
    avalonActDoes({ id: "m", asks: [], confirm: false, ...act }, stages, stage);
  const asked = (type: string) => ({ need: true, type: { _tag: type } }) as never;
  expect(does({ to: "c" })).toBe("finish");
  expect(does({ to: "d" })).toBe("drop");
  expect(does({ to: "e" })).toBe("void");
  expect(does({ to: "b" }, "a")).toBe("on");
  expect(does({ to: "a" })).toBe("back");
  expect(does({ to: "b" }, "d")).toBe("back");
  expect(does({})).toBe("back");
  expect(does({ to: "b", asks: [asked("money")] })).toBe("amount");
  expect(does({ to: "b", asks: [asked("date")] })).toBe("day");
  expect(does({ to: "b", asks: [asked("money"), asked("date")] })).toBe("ask");
  expect(does({ to: "b", empties: true })).toBe("takeOut");
  expect(does({ to: "b" })).toBe("change");
  expect(does({ id: "reverse", confirm: true })).toBe("remove");
});

it("tells apart the steps between the first stage and the finished ones, wherever a record stands", () => {
  const stages = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, label: id, done: id >= "e" }));
  const does = (to: string, stage: string) =>
    avalonActDoes({ id: "m", asks: [], confirm: false, to }, stages, stage);
  for (const stage of ["a", "b", "c", "d"])
    expect(
      ["a", "b", "c", "d", "e", "f"].map((to) => (to === stage ? null : does(to, stage))),
    ).toEqual(
      ["back", "begin", "on", "wait", "finish", "drop"].map((one, at) =>
        stages[at]!.id === stage ? null : one,
      ),
    );
  expect(does("c", "f")).toBe("back");
  const open = ["a", "b", "c"].map((id) => ({ id, label: id }));
  const goes = (to: string, stage: string) =>
    avalonActDoes({ id: "m", asks: [], confirm: false, to }, open, stage);
  expect([goes("b", "c"), goes("c", "b")]).toEqual(["back", "on"]);
});

it("starts fields again from the record picked on a new one, and blank while nothing says", () => {
  const sale = (item: string | null, price: number | null): AvalonEngineDoable => ({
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
  const start = avalonFormStart(opened);
  expect(avalonFormTells(opened, start)).toEqual(new Map());
  const tells = avalonFormTells(opened, { ...start, item: [{ id: "items:2", text: "Two" }] });
  expect(tells).toEqual(new Map([["item", "items:2"]]));
  expect(avalonFormTold(opened, new Map([["item", sale("items:2", 600)]]))).toEqual({
    each: "600",
  });
  // Never the price of the one picked before.
  expect(avalonFormTold(opened, new Map([["item", undefined]]))).toEqual({ each: "" });
  expect(avalonFormTold(opened, new Map())).toEqual({});

  // One already there keeps its price, and says so until it is typed over.
  const edit = { ...opened, id: "edit" };
  const other = { ...start, item: [{ id: "items:2", text: "Two" }] };
  const says = (draft: AvalonEngineDraft, doable = edit) =>
    avalonFormKept(doable, start, draft, "item", mSource);
  expect(says(other)).toBe("Still as before: Each. Check before you save.");
  expect([says(start), says({ ...other, each: "600" }), says(other, opened)]).toEqual([
    null,
    null,
    null,
  ]);
  expect(
    avalonFormKept(edit, { ...start, each: "" }, { ...other, each: "" }, "item", mSource),
  ).toBe(null);
});

it("offers What I paid only when the form sets both who paid and what is owed", () => {
  const page = AVALON_ENGINE_SAMPLES.invoiceList;
  const list = page.blocks.find((block) => block._tag === "list")!;
  const mine = (asks: AvalonEngineDoable["asks"]) =>
    avalonPaidMyself(
      {
        space: { ...page.space, ownMail: "expenses" },
        blocks: [
          { ...list, can: [{ id: "add", kind: "expenses", label: "Add", confirm: false, asks }] },
        ],
      },
      mSource,
    );
  const payer = {
    name: "payer",
    label: "Paid by",
    need: false,
    type: { _tag: "person", many: false },
    own: { _tag: "people", who: [{ id: "nita", name: "Nita" }] },
  } as const;
  const owed = {
    name: "back",
    label: "Pay back",
    need: false,
    type: { _tag: "choice", of: [{ id: "owed", label: "Owed" }] },
    own: "owed",
  } as const;
  expect(mine([payer])).toBeNull();
  expect(mine([owed])).toBeNull();
  expect(mine([payer, owed])?.asks.map((field) => field.start)).toEqual([payer.own, "owed"]);
});

it("asks whether something bought is paid already, and takes it as paid only when told", () => {
  const field = (name: string, _tag: "date" | "person", start?: string) => ({
    name,
    label: name,
    type: _tag === "date" ? { _tag, time: false } : { _tag, many: false },
    need: false,
    ...(start === undefined ? {} : { start }),
  });
  const bill = {
    id: "add",
    kind: "expenses",
    label: "New expense",
    confirm: false,
    asks: [field("bought", "date", "2026-12-22"), field("due", "date"), field("payer", "person")],
    pays: { day: "bought", payer: "payer" },
  } as AvalonEngineDoable;
  const said = (typed: AvalonEngineDraft) => {
    const start = avalonFormStart(bill);
    const draft = { ...start, ...typed };
    const made = avalonFormCommand(bill, draft);
    const asked = avalonFormParts(bill, start, undefined, draft).first[1];
    return {
      asked: asked?.type._tag === "yesno" ? asked.name : null,
      command: made.ok && made.command,
    };
  };
  // Bought today with no day it is due says nothing of whether it is paid.
  const { asked, command } = said({});
  expect(asked).not.toBeNull();
  expect(command).not.toHaveProperty("paid");
  expect(said({ [asked!]: true }).command).toMatchObject({ paid: true });
  expect(said({ [asked!]: false }).command).not.toHaveProperty("paid");
  // Somebody who paid it themselves is owed it back, so it isn't asked.
  const theirs = said({ [asked!]: true, payer: [{ id: "nita", text: "Nita" }] });
  expect(theirs.asked).toBeNull();
  expect(theirs.command).not.toHaveProperty("paid");
});

describe("a tap", () => {
  it("keeps its request id when no answer came, and takes a new one once the host has answered", async () => {
    const ids: Array<string> = [];
    const answers = [lost, done, done];
    let count = 0;
    const tapFor = makeAvalonEngineTaps({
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

  it("keeps a lost row's request id when another row succeeds in between", async () => {
    const ids: Array<string> = [];
    const taskA: ReadonlyArray<AvalonEngineCommand> = [
      { do: "move", id: "tasks:1", rev: 1, by: "finish" },
    ];
    const taskB: ReadonlyArray<AvalonEngineCommand> = [
      { do: "move", id: "tasks:2", rev: 1, by: "finish" },
    ];
    const answers = [lost, done, done, done];
    let count = 0;
    const tapFor = makeAvalonEngineTaps({
      newId: () => `request-${(count += 1)}`,
      online: () => true,
      send: async ({ requestId }) => {
        ids.push(requestId);
        return answers.shift()!;
      },
    });
    expect(await tapFor(taskA).run()).toMatchObject({ _tag: "unsent" });
    expect(await tapFor(taskB).run()).toMatchObject({ _tag: "done" });
    expect(await tapFor(taskA).run()).toMatchObject({ _tag: "done" });
    expect(ids).toEqual(["request-1", "request-2", "request-1"]);
    // Once A has been answered, tapping A again starts a new request.
    expect(await tapFor(taskA).run()).toMatchObject({ _tag: "done" });
    expect(ids).toEqual(["request-1", "request-2", "request-1", "request-3"]);
  });
});

describe("a form", () => {
  const about = AVALON_ENGINE_SAMPLES.invoiceRecord.about!;
  const payment = about.can.find((one) => one.id === "add")!;

  it("opens at what is owed and sends minor units and ids", () => {
    const start = avalonFormStart(payment);
    expect(start.amount).toBe("24000");
    const sent = avalonFormCommand(payment, { ...start, amount: "10,000.50" });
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
    expect(avalonFormCommand(payment, { ...start, amount: "ten" })).toMatchObject({
      ok: false,
      problems: { amount: "Enter an amount." },
    });
  });

  it("reads an amount that started before the country was chosen in the company's own currency", () => {
    const early = {
      ...payment,
      asks: payment.asks.map((one) =>
        one.name === "amount"
          ? { ...one, start: { _tag: "money" as const, amounts: [{ minor: 0, currency: "XXX" }] } }
          : one,
      ),
    };
    const typed = { ...avalonFormStart(early), amount: "500.525" };
    expect(
      avalonFormCommand(early, typed, undefined, { currency: "KWD", locale: "en-US" }),
    ).toMatchObject({
      command: { with: { amount: { minor: 500_525, currency: "KWD" } } },
    });
  });

  it("keeps what reached the bank in the company's currency when another is picked", () => {
    const money = { type: { _tag: "money" as const }, need: false };
    const add = {
      ...payment,
      asks: [
        { ...money, name: "amount", label: "Amount" },
        { ...money, name: "arrived", label: "Reached the bank", currency: "KWD" },
        {
          name: "currency",
          label: "Currency",
          type: { _tag: "choice" as const, of: [{ id: "KWD", label: "KWD" }] },
          need: true,
        },
      ],
    };
    const draft = { amount: "100", arrived: "30.600", currency: "USD" };
    expect(add.asks.map((field) => avalonAmountCurrency(add, draft, field))).toEqual([
      "USD",
      "KWD",
      "USD",
    ]);
    expect(
      avalonFormCommand(add, draft, undefined, { currency: "KWD", locale: "en-US" }),
    ).toMatchObject({
      command: {
        with: {
          amount: { minor: 10_000, currency: "USD" },
          arrived: { minor: 30_600, currency: "KWD" },
        },
      },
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
    const proof = [avalonUploadPart(upload)];
    const start = { ...avalonFormStart(payment), amount: "10" };
    expect(avalonFormCommand(payment, { ...start, proof })).toMatchObject({
      uploads: [upload],
      command: { with: { proof: "up-1" } },
    });
    expect(avalonFormCommand(payment, { ...start, proof: [] })).toMatchObject({ uploads: [] });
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
      avalonFormParts(visit, avalonFormStart(visit), undefined, draft).first.map((one) => one.name);
    expect(asked({ how: "call", place: "" })).toEqual(["how"]);
    expect(asked({ how: "meeting", place: "" })).toEqual(["how", "place"]);
    expect(asked({ how: "call", place: "Office" })).toEqual(["how", "place"]);
    // This person's form doesn't ask what it goes by, so nothing tells it to hide.
    expect(asked({ place: "" })).toEqual(["how", "place"]);
    // One it begins with by itself was filled in by nobody.
    const begun = { ...visit, asks: [how, { ...place, start: "Office" }] };
    const start = avalonFormStart(begun);
    expect(avalonFormParts(begun, start).first.map((one) => one.name)).toEqual(["how"]);
  });

  it("never tucks away the only field asked for", () => {
    const asks = payment.asks.filter((field) => field.name === "proof");
    const one = { ...payment, id: "edit", asks: asks.map((field) => ({ ...field, more: true })) };
    expect(avalonFormParts(one, {})).toMatchObject({ first: [{ name: "proof" }], later: [] });
  });

  it("types several texts as one, even when a text holds a comma", () => {
    const type = { _tag: "text", many: true } as const;
    for (const texts of [["Retainer", "Pune"], ["Pune, west"], ["Pune, west", "Retainer"]]) {
      const draft = avalonDraftValue({ _tag: "texts", texts });
      expect(avalonFieldSent({ name: "tags", type }, draft)).toEqual({ ok: true, value: texts });
    }
  });

  it("keeps both by naming the records it isn't", () => {
    const like = [about.row];
    expect(avalonSameChoices({ _tag: "same", step: 0, like }, pay).both).toEqual([
      { ...pay[0], notSameAs: ["invoices:41"] },
    ]);
  });
});

it("takes a day on its own where a time may be given too", () => {
  const due = { name: "due", type: { _tag: "date", time: true } } as const;
  for (const said of ["2026-12-23", "2026-12-23T10:00"])
    expect(avalonFieldSent(due, said)).toEqual({ ok: true, value: said });
  expect(avalonFieldSent(due, "2026-12-23T25:00").ok).toBe(false);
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
    avalonUndo({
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
    avalonUndo({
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
  // Never overwrite a private link or multi-currency amount when undoing a move or edit.
  const privateRow = {
    id: "deals:1",
    kind: "deals",
    rev: 1,
    title: "Acme",
    stage: "proposal",
    cells: {
      client: { _tag: "links" as const, to: [{ id: null, title: "Private" }] },
    },
    can: ["win"],
  };
  const winMove: AvalonEngineDoable = {
    id: "win",
    kind: "deals",
    label: "Mark won",
    asks: [],
    confirm: false,
    to: "won",
    back: { proposal: "reopen" },
  };
  const clientField = {
    name: "client",
    type: { _tag: "link" as const, kind: "clients", many: false },
  };
  expect(
    avalonUndo({
      command: { do: "move", id: "deals:1", rev: 1, by: "win", with: { client: "clients:2" } },
      row: privateRow,
      rev: 2,
      move: winMove,
      can: [winMove],
      fields: [clientField],
    }),
  ).toEqual([{ do: "move", id: "deals:1", rev: 2, by: "reopen" }]);
  expect(
    avalonUndo({
      command: { do: "edit", id: "deals:1", rev: 1, with: { client: "clients:2" } },
      row: privateRow,
      rev: 2,
      move: undefined,
      fields: [clientField],
    }),
  ).toBeNull();
});

describe("adding what a field points at", () => {
  const text = { _tag: "text" } as const;
  const name = { name: "called", label: "Called", type: text, need: true };
  const boats: AvalonEngineListBlock = {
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
    const picked = avalonPicked(boats);
    expect(avalonPickAddLabel(picked, "")).toBe("New boat");
    expect(avalonPickAddLabel(picked, " Heron ")).toBe("Add “Heron”");
    expect(avalonPickAddLabel(picked, "marlin")).toBeNull();
    const form = avalonPickAddForm(picked.add!, " Heron ");
    const made = avalonFormCommand(form, avalonFormStart(form));
    if (!made.ok || made.command === null) throw new Error("not sent");
    expect(avalonPickAddNow(picked.add!, " Heron ")).toEqual(made.command);
    expect(avalonPickAddNow(picked.add!, " ")).toBeNull();
    const [name] = picked.add!.can.asks;
    const length = { ...name!, name: "length", need: true };
    const more = { ...picked.add!.can, asks: [name!, length] };
    expect(avalonPickAddNow({ ...picked.add!, can: more }, "Heron")).toBeNull();
    const wrote = [{ id: "boats:2", kind: "boats", rev: 1 }];
    expect(avalonPickAdded(picked.add!, { _tag: "done", seq: 2, wrote }, [made.command])).toEqual({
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
    const { options } = avalonPicked({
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
    const near = avalonPickNear(
      [
        { ...owner, need: true },
        { ...name, name: "boat", type: { ...link, kind: "boats" } },
      ],
      { owner: [{ id: "people:7", text: "Asha" }], boat: [{ id: "boats:1", text: "Marlin" }] },
      "boat",
    );
    const read = await avalonPickRead(async ({ filters }) => {
      if (filters === undefined) return { ok: true, value: all };
      expect(filters).toEqual([{ name: "owner", is: ["people:7"] }]);
      return { ok: true, value: { ...all, rows: [all.rows[1]!] } };
    }, near);
    expect(read.ok && read.value.rows.map((one) => one.id)).toEqual(["boats:2", "boats:1"]);
  });

  it("offers nothing to someone who may not add one", () => {
    expect(avalonPickAddLabel(avalonPicked({ ...boats, can: [] }), "Heron")).toBeNull();
  });

  it("switches a yes or no only where it is plain and already answered", () => {
    const asked = (start: string | undefined, yes = "Yes") =>
      avalonIsSwitch({
        name: "private",
        label: "Owners only",
        type: {
          _tag: "choice",
          of: [
            { id: "yes", label: yes },
            { id: "no", label: "No" },
          ],
        },
        need: false,
        ...(start === undefined ? {} : { start }),
      });
    expect([asked("no"), asked("yes"), asked(undefined), asked("no", "With lunch")]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("clears the time portion from a date-time draft while preserving the date", () => {
    expect(avalonClearDateTime("2026-12-23T14:30")).toBe("2026-12-23");
    expect(avalonClearDateTime("2026-12-23")).toBe("2026-12-23");
    expect(avalonClearDateTime("")).toBe("");
    const due = { name: "due", type: { _tag: "date" as const, time: true }, need: true };
    expect(avalonFieldSent(due, avalonClearDateTime("2026-12-23T14:30"))).toEqual({
      ok: true,
      value: "2026-12-23",
    });
  });

  it("merges stale-edit conflict baselines for overlapping, disjoint, cleared, and unverified fields", () => {
    const initial = { title: "A", note: "X", extra: "D" };
    // Overlapping + disjoint fields in the same attempted edit: colleague changed `title` A -> B,
    // left `note` untouched at X.
    const first = avalonMergeEditConflict({
      prev: null,
      initialCells: initial,
      commands: [{ do: "edit", id: "tasks:1", rev: 1, with: { title: "C", note: "Y" } }],
      over: { rev: 2, by: "Rhea", cells: { title: "B" } },
    });
    expect(first.rev).toBe(2);
    expect(first.cells).toEqual({ title: "B", note: "X" });
    expect([...first.known].toSorted()).toEqual(["note", "title"]);

    // Chained conflict: before retry succeeds, colleague changes `note` X -> X2 at rev 3.
    const second = avalonMergeEditConflict({
      prev: first,
      initialCells: initial,
      commands: [{ do: "edit", id: "tasks:1", rev: 2, with: { title: "C", note: "Y" } }],
      over: { rev: 3, by: "Rhea", cells: { note: "X2" } },
    });
    expect(second.rev).toBe(3);
    expect(second.cells).toEqual({ title: "B", note: "X2" });
    expect([...second.known].toSorted()).toEqual(["note", "title"]);

    // Undo restores authoritative rev-3 values (B, X2) when only verified fields are edited.
    const fields = [
      { name: "title", type: { _tag: "text" as const } },
      { name: "note", type: { _tag: "text" as const } },
      { name: "extra", type: { _tag: "text" as const } },
    ];
    const rowAtRev3 = {
      id: "tasks:1",
      kind: "tasks",
      rev: 3,
      title: "B",
      cells: { ...initial, ...second.cells },
      can: ["edit"],
    };
    expect(
      avalonUndo({
        command: { do: "edit", id: "tasks:1", rev: 3, with: { title: "C", note: "Y" } },
        row: rowAtRev3,
        rev: 4,
        move: undefined,
        known: second.known,
        fields,
      }),
    ).toEqual([{ do: "edit", id: "tasks:1", rev: 4, with: { title: "B", note: "X2" } }]);

    // Editing an unverified field (`extra`, never checked across rev 1 -> 3) suppresses Undo.
    expect(
      avalonUndo({
        command: {
          do: "edit",
          id: "tasks:1",
          rev: 3,
          with: { title: "C", extra: "F" },
        },
        row: rowAtRev3,
        rev: 4,
        move: undefined,
        known: second.known,
        fields,
      }),
    ).toBeNull();

    // Conflict with empty `over.cells` suppresses Undo completely.
    const empty = avalonMergeEditConflict({
      prev: null,
      initialCells: initial,
      commands: [{ do: "edit", id: "tasks:1", rev: 1, with: { title: "C" } }],
      over: { rev: 2, by: "Rhea", cells: {} },
    });
    expect(empty.known.size).toBe(0);

    // Explicit `null` in `row.cells` (e.g. colleague cleared a field) overrides stale `field.start`.
    const editDoable: AvalonEngineDoable = {
      id: "edit",
      kind: "tasks",
      label: "Edit",
      confirm: false,
      asks: [{ name: "note", label: "Note", type: { _tag: "text" }, need: false, start: "A" }],
    };
    const clearedRow = {
      id: "tasks:1",
      kind: "tasks",
      rev: 2,
      title: "T",
      cells: { note: null },
      can: ["edit"],
    };
    expect(avalonFormStart(editDoable, clearedRow)).toEqual({ note: "" });
    expect(avalonFormCommand(editDoable, { note: "A" }, clearedRow)).toMatchObject({
      ok: true,
      command: { do: "edit", id: "tasks:1", rev: 2, with: { note: "A" } },
    });
  });
});
