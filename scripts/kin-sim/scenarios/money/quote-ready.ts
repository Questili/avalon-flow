import { scene } from "./fixtures.ts";

export default scene(
  "quote.ready",
  "Accepted quote with an invoice action",
  "money?task=QT-1",
  "Make invoice",
  {
    phone: "Money → Quotes → QT-1",
    webStateProof: {
      kind: "ordinary-state",
      contrast: {
        route: "money?task=QT-2",
        ready: { target: "text:Orbit Dental recall dashboard", scroll: true },
      },
    },
    covers: [
      "web.invoice-actions-result.variant-can-makeinvoice-allowed-invoice",
      "phone.quote.actions",
    ],
  },
);
