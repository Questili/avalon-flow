import { backlogScene, phone, web } from "./fixtures.ts";

const heading = "## Final collection instructions";
const notes = Array.from(
  { length: 50 },
  (_, index) =>
    `### Proof ${index + 1}\n\nCheck the revised colour swatch in natural light. Mark any misregistration before sending the proof back to the workshop so the press operator can adjust it without printing a fresh run.`,
);
const longText = [
  "# Cover proof review",
  ...notes,
  heading,
  "Bring the annotated proofs, the new sample book, and a blank copy for the printer to sign.",
  "| Press job reference with the full internal name | Printed stock and coating instructions | Latest client approver and pickup instructions |",
  "| --- | --- | --- |",
  "| MockupPressLargeFormatProofingRushOrder2026December | Four samples on uncoated warm-white vellum | Pass the envelope to the studio desk before 4 pm Thursday |",
]
  .join("\n\n")
  .replace(" |\n\n| ---", " |\n| ---")
  .replace(" |\n\n| MockupPress", " |\n| MockupPress");

export default backlogScene("message-long", "A large markdown reply with a wide table", {
  covers: [
    ...web("message", "huge-body"),
    "web.message-markdown.variant-open",
    ...phone("message.markdown-long", "message.wide-table"),
  ],
  messages: [{ body: longText }],
  steps: [{ do: "scroll", target: "MockupPressLargeFormatProofingRushOrder2026December" }],
  settle: { text: "MockupPressLargeFormatProofingRushOrder2026December" },
});
