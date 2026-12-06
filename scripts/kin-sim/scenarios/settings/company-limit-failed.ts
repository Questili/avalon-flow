import { failed, settings, tap } from "./fixtures.ts";
import { dailyBudget } from "./company-fixtures.ts";

export default settings({
  name: "company-limit-failed",
  title: "Company details: failed to change the daily limit",
  page: "company",
  covers: [],
  rules: [dailyBudget, failed("kin.budget.set")],
  steps: [tap("Daily limit"), tap("Half the usual (500 units a day)")],
  text: "Couldn't change the daily limit.",
});
