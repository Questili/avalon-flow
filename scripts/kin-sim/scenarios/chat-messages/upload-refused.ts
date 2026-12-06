import { attachmentName, madeUpFile } from "./attachment-fixtures.ts";
import { chatScenario, phone } from "./fixtures.ts";

export default chatScenario("upload-refused", "A file the chat composer couldn't upload", {
  covers: ["web.kin-chat.attachment.composer:upload-failed", ...phone("composer.upload-failed")],
  rules: [
    {
      id: "refuse-attachment-upload",
      match: { method: "attachments.createUploadUrl", payloadContains: { name: attachmentName } },
      action: {
        kind: "fail",
        error: {
          _tag: "AttachmentUploadSigningKeyError",
          cause: "The simulator could not mint a signing key.",
        },
      },
    },
  ],
  webProof: { file: madeUpFile, isolated: true },
  steps: [{ do: "tap", target: "Attach files", value: attachmentName }],
  settle: { text: "did not upload. Retry it or remove it." },
});
