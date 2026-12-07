import { hang, moneyStream, pageStream, scene } from "./fixtures.ts";

export default scene(
  "behind.loading",
  "Partner figure: waiting for the entries behind it",
  "money?money=entries&figure=sim-settled",
  "Loading…",
  {
    rules: [hang(moneyStream, pageStream)],
    covers: ["web.money-pages.loading-state-tag-loading-3"],
  },
);
