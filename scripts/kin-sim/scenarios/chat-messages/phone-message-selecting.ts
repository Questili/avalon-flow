import { backlogScene } from "./fixtures.ts";
import { nativeOnly } from "./phone-fixtures.ts";

const cue = "Pick up the press proof at four, then leave the catalogue at the studio.";
export default nativeOnly(
  backlogScene("phone-message-selecting", "Phone message sheet in text selection mode", {
    covers: ["phone.message-sheet.selecting"],
    messages: [{ body: cue }],
    steps: [{ do: "tap", target: "Select text" }],
    settle: "idle",
  }),
  `Long-press “${cue}” → Select text.`,
);
