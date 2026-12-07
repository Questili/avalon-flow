import { scene, tap } from "./fixtures.ts";

export default scene(
  "home.goals",
  "The Money More page lists the company's goals",
  "money?money=more",
  "Goals",
  {
    phone: "Money → More in Money → Goals",
    steps: [tap("Goals")],
    covers: ["phone.goals.section"],
  },
);
