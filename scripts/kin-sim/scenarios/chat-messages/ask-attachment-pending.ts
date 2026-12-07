import { madeUpFile } from "./attachment-fixtures.ts";
import { ChatAttachmentId, type KinAskBlocks } from "@t3tools/contracts";
import { choiceScene } from "./choice-fixtures.ts";
import { hold, phone } from "./fixtures.ts";

const file = "Approved cover.pdf";
const blocks = {
  v: 1,
  show: [
    {
      type: "file",
      attachmentId: ChatAttachmentId.make("sim-missing-cover-pdf"),
      name: "Previous cover.pdf",
      mimeType: "application/pdf",
      fallback: "The last cover was a PDF.",
    },
  ],
  ask: [{ type: "attach", id: "cover", label: "Approved cover proof", fallback: "Send a PDF." }],
  buttons: [{ id: "send", label: "Use this proof", main: true, does: "submit" }],
} satisfies KinAskBlocks;

export default choiceScene("ask-attachment-pending", "A question waits for a replacement file", {
  covers: [
    "web.ask-card-blocks.variant-href-null",
    ...phone(
      "card.ask-blocks.show-file",
      "card.ask-blocks.input-attach",
      "card.ask-blocks.input-attach-uploading",
    ),
  ],
  state: {
    question: "Can you attach the approved cover?",
    blocks,
    addressedTo: { kind: "owner_level" },
  },
  rules: [hold("proof-upload-hung", "attachments.createUploadUrl")],
  webProof: { file: madeUpFile, isolated: true },
  steps: [{ do: "tap", target: "Add a file", value: file }],
  settle: { text: `Uploading ${file}…` },
});
