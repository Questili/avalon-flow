import { scene } from "./fixtures.ts";

export default scene(
  "home.not-read",
  "Money home before a statement or bank alert is read",
  "money",
  "Send a statement instead",
  {
    phone: "Money",
    covers: [
      "phone.money.bank.no-figure",
      "phone.money.bank.turn-on-alerts",
      "phone.money.bank.upload",
      "phone.money.folds.month",
      "phone.money.folds.next",
      "phone.money.folds.look",
      "phone.money.folds.setup",
      "phone.money.row.tappable",
    ],
  },
);
