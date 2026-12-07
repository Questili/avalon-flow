import { scene, tap } from "./fixtures.ts";

export default scene(
  "invoice.new-no-client",
  "Save draft without picking a client",
  "money",
  "Pick who the invoice is for.",
  {
    phone: "Money → Add → Invoice → Save draft",
    steps: [tap("Add"), tap("Invoice"), tap("Save draft")],
    covers: ["phone.invoice-new.problem"],
  },
);
