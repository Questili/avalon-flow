import { failure, scene, tap } from "./fixtures.ts";

export default scene(
  "quote.invoice-refused",
  "Quote: its invoice could not be made",
  "money?task=QT-1",
  "This money request did not complete.",
  {
    rules: [failure("kin.work.invoiceFromQuote", "invalid_state")],
    phone: "Money → Quotes → QT-1 → Make invoice",
    steps: [tap("Make invoice")],
    covers: ["phone.quote.notice"],
  },
);
