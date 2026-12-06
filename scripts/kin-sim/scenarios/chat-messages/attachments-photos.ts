import { postAttachments, showPostedAttachments } from "./attachment-fixtures.ts";
import { chatScenario, phone } from "./fixtures.ts";

export default chatScenario(
  "attachments-photos",
  "A real posted photo grid and a photo-only message",
  {
    as: "owner",
    chat: "finance",
    covers: [
      "web.kin-chat.attachment.image:one",
      "web.kin-chat.attachment.image:many",
      ...phone("message.attachments-images", "message.attachments-only"),
    ],
    setup: async (sim) => {
      const one = await postAttachments(sim, ["Cover proof.png"], "");
      const multiple = await postAttachments(
        sim,
        ["Matte sample.png", "Vellum sample.png"],
        "Here are the two versions with the new stock.",
      );
      await showPostedAttachments(sim, "attachments-photos", [one, multiple]);
    },
    steps: [{ do: "wait", target: "image:Vellum sample.png" }],
    settle: { text: "Here are the two versions with the new stock." },
  },
);
