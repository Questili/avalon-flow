import { ChatAttachmentId } from "@t3tools/contracts";
import { backlogScene, hold } from "./fixtures.ts";

export default backlogScene("attachment-loading", "Posted picture before the host signs its URL", {
  covers: ["web.kin-chat.attachment.image:loading"],
  messages: [
    {
      by: "viewer",
      body: "The new cover stock.",
      attachments: [
        {
          type: "image",
          id: ChatAttachmentId.make("sim-waiting-image"),
          name: "Cover stock.png",
          mimeType: "image/png",
          sizeBytes: 6200,
        },
      ],
    },
  ],
  rules: [hold("image-signing-pending", "assets.createUrl")],
  settle: { text: "Cover stock.png" },
});
