import { cashRules } from "./cash-fixtures.ts";
import { scene } from "./fixtures.ts";

export default scene(
  "home.partners-many",
  "One partner is owed and another holds a return",
  "money",
  "Meera Iyer holds",
  {
    as: "co-owner",
    phone: "Money",
    setup: cashRules("entries-many"),
    covers: ["phone.money.partners.many"],
  },
);
