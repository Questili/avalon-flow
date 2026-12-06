import type { KinChartCardState } from "@t3tools/contracts";
import { backlogScene, phone } from "./fixtures.ts";

export default backlogScene("chart-as-table", "Read the chart’s exact values in its table", {
  covers: phone("card.chart.table"),
  messages: [{ body: "" }],
  cards: [
    {
      row: 0,
      widget: {
        type: "chart",
        state: {
          chart: "bar",
          title: "Print runs ready to ship",
          caption: null,
          unit: { kind: "count" },
          labels: ["Covers", "Inserts", "Wraps"],
          labelType: "category",
          comparison: null,
          series: [
            { name: "Main studio", values: [72, 24, 50] },
            { name: "North workshop", values: [50, 33, 17] },
          ],
        } satisfies KinChartCardState,
      },
    },
  ],
  steps: [{ do: "tap", target: "Show as table" }],
  settle: { text: "Show chart" },
});
