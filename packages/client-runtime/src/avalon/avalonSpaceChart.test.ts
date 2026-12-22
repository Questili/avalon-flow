import type {
  AvalonSpaceBlockSummary,
  AvalonSpaceChart,
  AvalonSpaceView,
} from "@t3tools/contracts";
import { mSource } from "gt-i18n";
import { expect, it } from "vite-plus/test";

import { avalonChartLayout } from "./avalonChartLayout.ts";
import { avalonSpaceAmount, avalonSpaceValueText } from "./avalonSpace.ts";
import { avalonSpaceCharts } from "./avalonSpaceChart.ts";

const bar: AvalonSpaceChart = {
  type: "chart",
  id: "pipeline",
  source: { list: "deals" },
  chart: "bar",
  axis: "stage",
  agg: { op: "sum", field: "value" },
};
const line: AvalonSpaceChart = {
  ...bar,
  chart: "line",
  axis: "expected",
  agg: { op: "count" },
};

function display(
  block: AvalonSpaceChart,
  summary?: AvalonSpaceBlockSummary,
): Parameters<typeof avalonSpaceCharts>[0] {
  const view: AvalonSpaceView = {
    space: "prospects",
    from: "starter",
    rev: 1,
    body: { name: "Prospects", version: 1, pages: [{ id: "home", blocks: [block] }] },
    history: [],
    can: { add: [] },
    me: "reader",
    people: [],
    lists: [
      {
        list: "deals",
        fields: [
          { name: "expected", label: "Expected", kind: "date", writes: false },
          { name: "value", label: "Value", kind: "money", writes: false },
          {
            name: "stage",
            label: "Stage",
            kind: "choice",
            writes: false,
            options: [{ id: "talks", name: "In talks" }],
          },
        ],
        rows: [],
        more: 4,
      },
    ],
    summaries: summary ? [summary] : [],
  };
  return {
    view,
    m: mSource,
    text: (field, value) => avalonSpaceValueText(view, field, value, { day: String, locale: "en" }),
    amount: (amount, currency) => avalonSpaceAmount(amount, currency, "en"),
  };
}

it("plots only visible sums, one bar chart per currency, preserving gaps and real zeros", () => {
  const kit = display(bar, {
    id: bar.id,
    count: 4,
    groups: [
      {
        value: "talks",
        count: 2,
        sums: [
          { amount: 3800, currency: "EUR" },
          { amount: 2500, currency: "GBP" },
        ],
      },
      { value: "new", count: 1, unseen: true, sums: [{ currency: "EUR", amount: 0 }] },
      { value: null, count: 1, sums: [{ currency: "EUR", amount: 0 }] },
    ],
  });
  const result = avalonSpaceCharts(kit, bar, "unread");
  if (typeof result === "string") throw new Error(result);
  expect(result.map((view) => [view.unit, view.series[0]?.values])).toEqual([
    [{ kind: "money", currency: "EUR" }, [3800, null, 0]],
    [{ kind: "money", currency: "GBP" }, [2500, null, null]],
  ]);
  expect(result[0]!.table.rows.map((row) => row.label)).toEqual(["In talks", "new", "None"]);
  expect(avalonChartLayout(result[0]!, { width: 320 }).bars).toHaveLength(2);
});

it("draws the whole-source line with the host's week labels, not a day or the loaded page", () => {
  const kit = display(line, {
    id: line.id,
    count: 4,
    bucket: "week",
    groups: [
      { value: "2026-01-05", count: 3 },
      { value: "2026-06-29", count: 1 },
    ],
  });
  const result = avalonSpaceCharts(kit, line, "unread");
  if (typeof result === "string") throw new Error(result);
  expect(result[0]!.table.rows.map(({ label, cells }) => [label, ...cells])).toEqual([
    ["week of 2026-01-05", "3"],
    ["week of 2026-06-29", "1"],
  ]);
  expect(avalonChartLayout(result[0]!, { width: 320 }).lines[0]?.path).toContain("L");
  expect(avalonSpaceCharts({ ...kit, view: { ...kit.view, lists: [] } }, line, "unread")).toBe(
    "unread",
  );
  expect(avalonSpaceCharts(display(line), line, "unread")).toBe("Couldn't load this space");
});
