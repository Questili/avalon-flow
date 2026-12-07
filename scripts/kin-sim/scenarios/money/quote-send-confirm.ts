import { asQuoteDraft } from "./invoice-fixtures.ts";
import { scene, tap } from "./fixtures.ts";

export default scene(
  "quote.send-confirm",
  "Mark a quote sent: confirm what gets numbered",
  "money?task=QT-2",
  "Mark this quote sent?",
  {
    setup: asQuoteDraft,
    phone: "Money → Quotes → QT-2 → Mark sent",
    steps: [tap("Mark sent")],
    covers: ["web.invoice-actions-result.dialog-kin-quotes-sendtitle", "phone.quote.confirm"],
  },
);
