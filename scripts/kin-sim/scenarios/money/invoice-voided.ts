import { scene } from "./fixtures.ts";
import { asVoided, invoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.voided",
  "Voided invoice: number kept, balance doesn't count",
  invoice,
  "Undo void",
  {
    setup: asVoided(),
    covers: [
      "web.invoice-actions-result.variant-can-unvoid",
      "web.invoice-actions-result.variant-invoice-void",
    ],
  },
);
