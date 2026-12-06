import { failure, moneyStream, scene, summaryStream } from "./fixtures.ts";

export default scene(
  "month.refused",
  "This month: the host refuses the summary",
  "money?money=month",
  "Money isn't open to you",
  {
    rules: [failure(moneyStream, "not_allowed", summaryStream)],
    covers: ["web.money-pages.failed-state-tag-refused-state-tag-gone-2"],
  },
);
