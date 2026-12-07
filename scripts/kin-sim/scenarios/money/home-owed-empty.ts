import { scene } from "./fixtures.ts";
import { moneySummary } from "./summary-fixtures.ts";

export default scene(
  "home.nothing-owed",
  "Expenses exist, but nobody owes a balance",
  "money",
  "Nothing owed either way",
  {
    setup: moneySummary("no-owed"),
    phone: "Money",
    covers: ["phone.money.owed.none"],
  },
);
