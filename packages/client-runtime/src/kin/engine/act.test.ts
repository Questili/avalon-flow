import type { KinEngineActResult, KinEngineCommand } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import type { AtomCommandResult } from "../../state/runtime.ts";
import { makeKinEngineTaps } from "./act.ts";
import {
  kinDraftValue,
  kinFieldSent,
  kinFormCommand,
  kinFormMissing,
  kinFormStart,
  kinSameChoices,
} from "./forms.ts";
import { KIN_ENGINE_SAMPLES } from "./samples.ts";

const pay: ReadonlyArray<KinEngineCommand> = [
  { do: "add", kind: "payments", with: { invoice: "invoices:41", amount: 1_000_000 } },
];
type Sent = AtomCommandResult<KinEngineActResult, unknown>;
const done: Sent = AsyncResult.success({ _tag: "done", seq: 419, wrote: [] });
const lost: Sent = AsyncResult.failure(Cause.fail(new Error("The connection closed.")));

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
