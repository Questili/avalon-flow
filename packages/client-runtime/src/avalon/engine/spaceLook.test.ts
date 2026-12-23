import { describe, expect, it } from "vite-plus/test";

import { AVALON_ENGINE_SAMPLE_TODAY, AVALON_ENGINE_SAMPLES } from "./samples.ts";
import {
  avalonFigureLook,
  spaceLook,
  type AvalonListLook,
  type AvalonLookContext,
} from "./spaceLook.ts";

const context: AvalonLookContext = {
  now: Date.parse(`${AVALON_ENGINE_SAMPLE_TODAY}T06:00:00Z`),
  zone: "Asia/Kolkata",
  locale: "en-GB",
};
const lookAt = (name: keyof typeof AVALON_ENGINE_SAMPLES) =>
  spaceLook(AVALON_ENGINE_SAMPLES[name], context);
const listsOf = (name: keyof typeof AVALON_ENGINE_SAMPLES) =>
  lookAt(name).blocks.filter((one): one is AvalonListLook => one._tag === "list");
const rowsOf = (list: AvalonListLook | undefined) =>
  list?.rows.map((row) =>
    [row.title, ...row.second.map((one) => one.text), row.trailing?.text]
      .filter((one) => one !== undefined)
      .join(" | "),
  );

describe("spaceLook", () => {
  it.each([
    ["clinicDay", "Book appointment", ["time"]],
    ["clinicPatient", undefined, ["level", "stage"]],
    ["invoiceList", "New invoice", ["level"]],
    ["invoiceRecord", "Record payment", ["entry", "name"]],
    ["taskBoard", "New task", ["tick"]],
    ["projectPage", undefined, ["tick", "tick", "level"]],
    ["emptySpace", "Add item", ["level"]],
    ["longNames", undefined, ["stage"]],
    ["seesLittle", undefined, ["name"]],
  ] as const)("%s has its main button and a lead for every list", (name, main, leads) => {
    expect(lookAt(name).can.main?.label).toBe(main);
    expect(listsOf(name).map((one) => one.lead)).toEqual(leads);
  });

  it("says what an invoice is waiting for, and marks only the late day", () => {
    expect(lookAt("invoiceRecord").head).toMatchObject({
      text: "₹24,000 of ₹59,000 left",
      late: "7 days late",
    });
    const [late, , , draft] = listsOf("invoiceList")[0]!.rows;
    expect(late!.second.map((one) => [one.text, one.tone])).toEqual([
      ["15 Dec", "late"],
      ["Nila Foods", "plain"],
      ["Overdue", "plain"],
    ]);
    // A draft owes nothing yet; a full bar would read as paid.
    expect(draft!.lead).toEqual({ _tag: "none" });
  });

  it("doesn't repeat the page's own record or a value every row shares", () => {
    const [packages, visits] = listsOf("clinicPatient");
    expect(rowsOf(packages)).toEqual([
      "Physiotherapy | 3 of 6 sessions left | 1 Mar 2027 | ₹4,500",
      "Speech | 0 of 10 sessions left | 30 Sept | ₹0",
    ]);
    expect(rowsOf(visits)?.[0]).toBe("Today, 11:00 | Dr Asha Rao");
    const [day] = listsOf("clinicDay");
    expect(day!.same.map((one) => one.text)).toEqual(["Booked"]);
    expect(day!.columns.map((one) => one.name)).not.toContain("stage");
  });

  it("finishes a task with its circle and folds the stages after done", () => {
    const [team] = listsOf("taskBoard");
    const leads = team!.rows.map((row) => (row.lead._tag === "tick" ? row.lead : null));
    expect(leads[0]).toMatchObject({ on: false, run: { id: "finish" } });
    expect(leads[5]).toMatchObject({ on: true, run: { id: "reopen" } });
    expect(team!.lanes.filter((one) => one.folded).map((one) => one.label)).toEqual(["Dropped"]);
  });

  it("names a figure's Space only beside another figure of that name", () => {
    const sample = AVALON_ENGINE_SAMPLES.invoiceList;
    const withFrom = {
      ...sample,
      blocks: sample.blocks.map((block) =>
        block._tag === "figures"
          ? {
              ...block,
              items: [
                { ...block.items[0]!, name: "a", from: "Invoices" },
                { ...block.items[0]!, name: "b", from: "Quotes" },
                { ...block.items[1]!, name: "c", from: "Quotes" },
              ],
            }
          : block._tag === "bars"
            ? { ...block, series: block.series.map((item) => ({ ...item, from: "Invoices" })) }
            : block,
      ),
    };
    const look = spaceLook(withFrom, context);
    const figures = look.blocks.find((one) => one._tag === "figures");
    const bars = look.blocks.find((one) => one._tag === "bars");
    expect(figures?._tag === "figures" ? figures.items.map((one) => one.from) : null).toEqual([
      "Invoices",
      "Quotes",
      null,
    ]);
    expect(figures?._tag === "figures" ? figures.items[0]?.spoken : "").toContain("Invoices");
    expect(bars?._tag === "bars" ? bars.series[0]?.label : "").toContain("Invoices:");
  });

  it("reads a worked figure without the places it was worked out to", () => {
    const share = (value: number, places: number) =>
      avalonFigureLook(
        { name: "share", label: "Share", type: { _tag: "number", places }, value },
        context,
      ).text;
    expect([share(0, 4), share(37.5, 4), share(4.5, 2)]).toEqual(["0", "37.5", "4.50"]);
  });
});
