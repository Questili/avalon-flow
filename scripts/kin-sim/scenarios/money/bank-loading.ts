import { hang, moneyStream, pageStream, scene } from "./fixtures.ts";

export default scene(
  "bank.loading",
  "Bank detail: waiting for a read",
  "money?money=bank",
  "Loading…",
  {
    rules: [hang(moneyStream, pageStream)],
    covers: ["web.money-pages.loading", "web.money-pages.loading-state-tag-loading"],
  },
);
