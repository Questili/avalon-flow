import { failure, moneyStream, pageStream, scene, tap } from "./fixtures.ts";

export default scene(
  "next-days.refused",
  "Next 30 days: the host refuses the forecast",
  "money",
  "Money isn't open to you",
  {
    steps: [tap("Next 30 days")],
    rules: [failure(moneyStream, "not_allowed", pageStream)],
    covers: ["web.money-pages.failed-state-tag-refused-state-tag-gone-3"],
  },
);
