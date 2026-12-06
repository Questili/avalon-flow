import { KIN_MONEY_PARTS } from "@t3tools/contracts";

import { failure, moneyStream, pageStream, scene } from "./fixtures.ts";

const [, , forecast] = KIN_MONEY_PARTS;

export default scene(
  "next-days.refused",
  "Next 30 days: the host refuses the forecast",
  `money?money=${forecast}`,
  "Money isn't open to you",
  {
    rules: [failure(moneyStream, "not_allowed", pageStream)],
    covers: ["web.money-pages.failed-state-tag-refused-state-tag-gone-3"],
  },
);
