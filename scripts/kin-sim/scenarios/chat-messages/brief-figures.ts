import { backlogScene, phone, web } from "./fixtures.ts";

const chart = {
  chart: "bar",
  title: "Proofs per finish",
  caption: null,
  unit: { kind: "count" },
  labels: ["Matte", "Vellum"],
  labelType: "category",
  comparison: null,
  series: [{ name: "Ready", values: [11, 4] }],
} as const;
const blank = "This visual needs a fresh copy from the studio.";

export default backlogScene(
  "brief-figures",
  "Brief with a chart and a visual the host couldn't draw",
  {
    covers: [
      ...web("message", "brief", "links", "with-embeds"),
      "web.message-rows.variant-onpage",
      "web.message-markdown.variant-piece-type-text",
      "phone.message-page.page",
      "phone.message-page.links",
      "phone.embed.embed",
      ...phone(
        "message.page-layout",
        "message.brief-form",
        "message.chart-embed",
        "message.broken-embed",
      ),
    ],
    messages: [
      {
        body: [
          "The proofs are back from Mockup Press. Review the pickup plan in W-2.",
          "## Cover proofs",
          `\`\`\`kin_chart\n${JSON.stringify(chart)}\n\`\`\``,
          `\`\`\`kin_visual\n<h2>Press layout</h2>\n\`\`\``,
        ].join("\n\n"),
        form: "brief",
        links: [
          {
            text: "W-2",
            to: { _tag: "record", key: "W-2", kind: "task" },
            note: "Open the pickup plan",
            name: "pickup plan",
          },
        ],
        embeds: [
          { _tag: "chart", chart },
          { _tag: "broken", message: blank },
        ],
      },
    ],
    settle: { text: blank },
  },
);
