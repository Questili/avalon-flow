import { attachmentName } from "./attachment-fixtures.ts";
import { chatScenario, hold, phone } from "./fixtures.ts";

export default chatScenario("upload-pending", "A file still uploading in the composer", {
  covers: [
    "web.kin-chat.attachment.composer:uploading",
    "web.kin-composer-attachments.empty-state-count-0.one",
    "web.kin-composer-attachments.many-files-length-0",
    ...phone("composer.attachments-draft"),
  ],
  rules: [hold("mint-attachment-pending", "attachments.createUploadUrl")],
  steps: [{ do: "tap", target: "Attach files", value: attachmentName }],
  settle: { text: "0%" },
});
