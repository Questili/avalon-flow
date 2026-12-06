import { picked } from "./choice-fixtures.ts";
import { at } from "./fixtures.ts";
import { mailRevisionScene } from "./mail-revision-fixtures.ts";

export default mailRevisionScene(
  "mail-editor-closed",
  "An unsaved mail edit stays visible when the host closes the card",
  {
    covers: ["web.kin-chat.card.send.editing:closed-under-you"],
    steps: [
      { do: "tap", target: "Edit" },
      {
        do: "type",
        target: "Mail message",
        value: "Please leave the proof inside the sample envelope.",
      },
      { do: "wait", target: "sim:resume" },
    ],
    settle: { text: "This card closed while you were editing" },
  },
  (widget, state) => ({
    ...widget,
    revision: widget.revision + 1,
    closedAt: at,
    state: { ...state, answer: picked("cancel") },
  }),
);
