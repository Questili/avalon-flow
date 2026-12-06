import { scene, tap } from "./fixtures.ts";

export default scene(
  "budget.form-problem",
  "A budget needs a category or project",
  "money",
  "Pick a category, a project, or both.",
  {
    phone: "Money → Add → Set a budget → Save budget",
    steps: [tap("Add"), tap("Set a budget"), tap("Save budget")],
    covers: ["web.money-owed-back.banner-error-2", "phone.budget.problem"],
  },
);
