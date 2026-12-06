import { failure, moneyStream, pageStream, scene } from "./fixtures.ts";

export default scene(
  "outlook.refused",
  "Next 30 days: the host refuses the outlook",
  "money?money=outlook",
  "Money isn't open to you",
  {
    rules: [failure(moneyStream, "not_allowed", pageStream)],
    covers: ["web.money-pages.failed-state-tag-refused-state-tag-gone-3"],
  },
);
