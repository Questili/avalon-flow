import { failure, moneyStream, pageStream, scene } from "./fixtures.ts";

export default scene(
  "bank.refused",
  "Bank detail: the host refuses this read",
  "money?money=bank",
  "Money isn't open to you",
  {
    rules: [failure(moneyStream, "not_allowed", pageStream)],
    covers: [
      "web.money-pages.notice-kin-money-onlyowner",
      "web.money-pages.failed-state-tag-refused-state-tag-gone",
      "web.money-pages.failed-agent-null-state-tag-refused-state-tag-gone",
    ],
  },
);
