import { cashRules } from "./cash-fixtures.ts";
import { scene } from "./fixtures.ts";

export default scene(
  "home.recent",
  "The latest bank rows under In the bank",
  "money",
  "North Orchard sample deposit",
  {
    phone: "Money",
    setup: cashRules("recent"),
    covers: ["web.money-home.variant-state-tag-ready"],
  },
);
