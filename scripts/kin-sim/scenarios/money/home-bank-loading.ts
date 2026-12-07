import { hang, moneyStream, pageStream, scene } from "./fixtures.ts";

export default scene(
  "home.bank-loading",
  "Money home: waiting for the bank figure",
  "money",
  "Loading…",
  {
    phone: "Money",
    rules: [hang(moneyStream, pageStream)],
    covers: [
      "web.money-home.loading-state-tag-loading",
      "web.money-home.loading-2",
      "phone.money.bank.loading",
      "phone.money.folds.next-loading",
    ],
  },
);
