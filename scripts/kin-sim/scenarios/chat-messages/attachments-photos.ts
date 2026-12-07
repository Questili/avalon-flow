import { stageAttachments } from "./attachment-fixtures.ts";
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
      await stageAttachments(sim, "attachments-photos", [
        { names: ["Cover proof.png"], body: "" },
        {
          names: ["Matte sample.png", "Vellum sample.png"],
          body: "Here are the two versions with the new stock.",
        },
      ]);
    },
    steps: [{ do: "wait", target: "image:Vellum sample.png" }],
    settle: { text: "Here are the two versions with the new stock." },
    webProof: {
      steps: [],
      check: async (page) => {
        await page
          .getByRole("img", { name: "Vellum sample.png", exact: true })
          .evaluate((element) => (element as HTMLImageElement).decode());
      },
      witness: [{ target: 'css=img[alt="Vellum sample.png"]', scroll: true }],
    },
  },
);
