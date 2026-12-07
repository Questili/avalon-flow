import { failure, scene, tap } from "./fixtures.ts";

export default scene(
  "quote.invoice-refused",
  "Quote: its invoice could not be made",
  "money?task=QT-1",
  "Avalon Flow is unavailable.",
  {
    rules: [failure("kin.work.invoiceFromQuote", "unavailable")],
    phone: "Money → Quotes → QT-1 → Make invoice",
    steps: [tap("Make invoice")],
    covers: ["phone.quote.notice"],
  },
);
