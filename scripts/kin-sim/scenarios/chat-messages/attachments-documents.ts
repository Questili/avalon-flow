import { longName, stageAttachments } from "./attachment-fixtures.ts";
import { chatScenario, phone } from "./fixtures.ts";

export default chatScenario("attachments-documents", "Sent PDF and long document name", {
  chat: "finance",
  covers: [
    "web.kin-chat.attachment.file:pdf",
    "web.kin-chat.attachment.file:document",
    "web.kin-chat.attachment.file:huge-name",
    ...phone("message.attachments-file"),
  ],
  setup: async (sim) => {
    await stageAttachments(sim, "attachments-documents", [
      {
        names: ["Print proofs.pdf", longName],
        body: "The latest proofs and both studio teams’ notes.",
      },
    ]);
  },
  steps: [{ do: "wait", target: "link:Print proofs.pdf" }],
  settle: { text: "The latest proofs and both studio teams’ notes." },
  webProof: { steps: [], witness: [{ target: "link:Print proofs.pdf", scroll: true }] },
});
