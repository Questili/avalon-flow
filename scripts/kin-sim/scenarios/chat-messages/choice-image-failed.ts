import { choiceScene } from "./choice-fixtures.ts";

export default choiceScene(
  "choice-image-failed",
  "The preview picture on the question is missing",
  {
    covers: ["web.chat-cards.failed-failed"],
    state: {
      question: "Is this the right cover colour?",
      detail: "The printer attached a sample for us to check.",
      image: { attachmentId: "sim-choice-cover-preview", mimeType: "image/png" },
      options: [
        { optionId: "keep", label: "Keep the colour" },
        { optionId: "change", label: "Change the colour" },
      ],
    },
    rules: [
      {
        id: "signed-choice-preview-missing",
        match: { method: "assets.createUrl" },
        action: {
          kind: "replace",
          value: {
            relativeUrl: "/api/assets/fixture/missing-cover-colour.png",
            expiresAt: 4_102_444_800_000,
          },
        },
      },
    ],
    settle: { text: "The picture couldn't load. Open the chat to see the file." },
  },
);
