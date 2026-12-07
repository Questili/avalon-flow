import { replace, scene, tap } from "./fixtures.ts";

export default scene(
  "quote.invoiced",
  "The quote becomes a draft invoice and offers the new record",
  "money?task=QT-1",
  "Invoice INV-501 made from this quote, with the same lines.",
  {
    rules: [
      replace("kin.work.invoiceFromQuote", { invoice: "INV-501", documents: [], problems: [] }),
    ],
    phone: "Money → Quotes → QT-1 → Make invoice",
    steps: [tap("Make invoice")],
    covers: ["web.invoice-actions-result.banner-default"],
  },
);
