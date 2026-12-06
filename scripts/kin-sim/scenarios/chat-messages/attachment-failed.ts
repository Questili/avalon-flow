import { ChatAttachmentId } from "@t3tools/contracts";
import { backlogScene } from "./fixtures.ts";

const name = "Missing paper swatch.png";
export default backlogScene("attachment-failed", "Signed image URL responds with no file", {
  covers: ["web.kin-chat.attachment.image:failed"],
  messages: [
    {
      by: "viewer",
      body: "This is the colour we chose.",
      attachments: [
        {
          type: "image",
          id: ChatAttachmentId.make("sim-missing-swatch"),
          name,
          mimeType: "image/png",
          sizeBytes: 5136,
        },
      ],
    },
  ],
  rules: [
    {
      id: "attachment-404",
      match: { method: "assets.createUrl" },
      action: {
        kind: "replace",
        value: {
          relativeUrl: "/api/assets/fixture/missing-swatch.png",
          expiresAt: 4_102_444_800_000,
        },
      },
    },
  ],
  steps: [
    { do: "wait", target: `button:Preview ${name}` },
    { do: "wait", target: `broken-image:${name}` },
  ],
  settle: { text: "This is the colour we chose." },
});
