import { postAttachments } from "./attachment-fixtures.ts";
import { choiceScene } from "./choice-fixtures.ts";
import { chatScenario } from "./fixtures.ts";

const question = "Is this the right print colour?";
const options = [
  { optionId: "keep", label: "Keep this colour" },
  { optionId: "change", label: "Ask for another swatch" },
] as const;
const name = "choice-image-shown";
const title = "A choice card shows its real attached swatch";
const scene = {
  covers: ["web.kin-chat.card.choice.image"],
  chat: "finance",
  steps: [{ do: "wait", target: "image:The picture this question is about" }],
  settle: { text: question },
} as const;

export default chatScenario(name, title, {
  ...scene,
  setup: async (sim) => {
    const message = await postAttachments(sim, ["Matte sample.png"], "This is our print swatch.");
    const attachment = message.attachments?.[0];
    if (attachment?.type !== "image") throw new Error("The choice needs a posted photo");
    await choiceScene(name, title, {
      ...scene,
      state: {
        question,
        options,
        image: { attachmentId: attachment.id, mimeType: attachment.mimeType },
      },
    }).setup?.(sim);
  },
});
