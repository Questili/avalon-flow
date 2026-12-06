import { hang, scene, tap } from "./fixtures.ts";

export default scene(
  "quote.invoicing",
  "Quote: making its invoice is pending",
  "money?task=QT-1",
  "Making the invoice…",
  {
    rules: [hang("kin.work.invoiceFromQuote")],
    steps: [tap("Make invoice")],
    covers: ["web.invoice-actions-result.pending"],
  },
);
