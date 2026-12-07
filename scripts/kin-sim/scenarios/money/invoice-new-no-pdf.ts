import { replace, scene, tap, type } from "./fixtures.ts";

export default scene(
  "invoice.new-draft-no-pdf",
  "The draft was saved, but its PDF was not made",
  "money",
  "Open INV-501",
  {
    rules: [
      replace("kin.work.newInvoice", {
        invoice: "INV-501",
        documents: [],
        problems: ["The simulated invoice template could not render the logo."],
      }),
    ],
    steps: [
      tap("Add"),
      tap("Invoice"),
      tap("Bill someone else by name"),
      type("Bill to", "Marigold Weaving Workshop"),
      type("What it's for", "Sample weaving"),
      type("What, line 1", "Workshop sample production"),
      type("Rate, line 1", "1245"),
      tap("Save draft"),
    ],
    covers: [
      "web.money-forms-invoice-expense-receipt-budget.banner-error-kin-money-forms-invoice-savedwithout",
    ],
  },
);
