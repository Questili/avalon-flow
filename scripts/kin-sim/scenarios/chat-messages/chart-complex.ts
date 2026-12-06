import type { KinChartCardState } from "@t3tools/contracts";
import { backlogScene, phone } from "./fixtures.ts";

const legend = ["Matte", "Vellum", "Satin", "Linen", "Coated", "Cotton", "Kraft", "Recycled"];

export default backlogScene("chart-complex", "Print runs with eight series and a target line", {
  covers: ["web.chart-inline-visual.variant-rule-strong", ...phone("card.chart.many-series")],
  messages: [{ body: "" }],
  cards: [
    {
      row: 0,
      widget: {
        type: "chart",
        state: {
          chart: "line",
          title: "Cover proofs ready by day",
          caption: "Each day’s goal is 12 finished proofs per stock.",
          unit: { kind: "count" },
          labels: ["Mon", "Tue", "Wed", "Thu"],
          labelType: "category",
          comparison: null,
          target: { name: "Daily goal", value: 12 },
          series: legend.map((name, i) => ({ name, values: [2 + i, 4 + i * 2, 7 + i, 15 - i] })),
        } satisfies KinChartCardState,
      },
    },
  ],
  settle: { text: "Daily goal" },
});
