import { settings, tap } from "./fixtures.ts";
import { dailyBudget } from "./company-fixtures.ts";

export default settings({
  name: "company-limit-no-limit-dialog",
  title: "Company details: ask before removing the daily limit",
  page: "company",
  covers: [],
  rules: [dailyBudget],
  steps: [tap("Daily limit"), tap("No limit")],
  text: "Set no daily limit?",
});
