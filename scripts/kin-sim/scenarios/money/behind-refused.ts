import { failure, moneyStream, pageStream, scene } from "./fixtures.ts";

export default scene(
  "behind.refused",
  "Partner figure: the host refuses this read",
  "money?money=entries&figure=sim-settled",
  "Money isn't open to you",
  {
    rules: [failure(moneyStream, "not_allowed", pageStream)],
    covers: ["web.money-pages.failed-state-tag-refused-state-tag-gone-4"],
  },
);
