import { hang, moneyStream, scene, summaryStream } from "./fixtures.ts";

export default scene(
  "home.summary-loading",
  "Money home: waiting for what is owed",
  "money",
  "Loading…",
  {
    rules: [hang(moneyStream, summaryStream)],
    covers: ["web.money-home.loading-summary-null", "web.money-home.loading"],
  },
);
