import { longName, postAttachments, showPostedAttachments } from "./attachment-fixtures.ts";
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
    const message = await postAttachments(
      sim,
      ["Print proofs.pdf", longName],
      "The latest proofs and both studio teams’ notes.",
    );
    await showPostedAttachments(sim, "attachments-documents", [message]);
  },
  steps: [{ do: "wait", target: "link:Print proofs.pdf" }],
  settle: { text: "The latest proofs and both studio teams’ notes." },
});
