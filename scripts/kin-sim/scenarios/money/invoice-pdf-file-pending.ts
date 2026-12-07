import { hang, scene, tap } from "./fixtures.ts";
import { invoice, phoneInvoice } from "./invoice-fixtures.ts";

export default scene(
  "invoice.file-pending",
  "Make PDF: file it remains pending after a successful preview",
  invoice,
  "File it",
  {
    rules: [
      {
        id: "invoice-preview-live",
        match: { method: "kin.docs.render", payloadContains: { preview: true } },
        action: { kind: "delay", ms: 0 },
      },
      hang("kin.docs.render"),
    ],
    phone: phoneInvoice + " → More → Make its PDF → Preview → File it",
    steps: [tap("More"), tap("Make its PDF"), tap("Preview"), tap("File it")],
    covers: ["web.invoice-actions-result.pending-3"],
    webProof: {
      witness: [{ target: "button:File it", disabled: true, scroll: true }],
    },
  },
);
