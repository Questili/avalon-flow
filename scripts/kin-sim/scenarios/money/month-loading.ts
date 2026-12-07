import { hang, moneyStream, scene, summaryStream } from "./fixtures.ts";

export default scene(
  "month.loading",
  "This month: waiting for the summary",
  "money?money=month",
  "Loading Money",
  {
    rules: [hang(moneyStream, summaryStream)],
    covers: ["web.money-pages.loading-state-tag-loading-2"],
  },
);
