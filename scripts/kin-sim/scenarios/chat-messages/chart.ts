import { chatScenario, phone, web } from "./fixtures.ts";

export default chatScenario("chart", "Inline chart in an agent reply", {
  covers: [
    ...web("card", "chart.shown"),
    "web.chart-inline-visual.empty-view-legend-length-0",
    ...phone("card.chart.figure"),
  ],
  setup: async (sim) => {
    const [call] = await sim.agentSay({
      agent: "chief",
      person: "owner",
      say: "Show which cover proofs were finished at each studio.",
      reply: "The North studio finished the most proofs.",
      calls: [
        {
          name: "kin_chart",
          arguments: {
            chart: "bar",
            title: "Cover proofs completed",
            unit: { kind: "count" },
            labels: ["North", "Central", "South"],
            series: [{ name: "Proofs", values: [9, 5, 3] }],
            valueLabels: true,
          },
        },
      ],
    });
    if (call === undefined || call.error !== undefined)
      throw new Error(call?.error ?? "No chart tool result");
  },
  settle: { text: "Cover proofs completed" },
});
