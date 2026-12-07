import { chatError } from "./fixtures.ts";
import { mailRevisionScene } from "./mail-revision-fixtures.ts";

const problem = "The sender changed. Check the address above Send again.";

export default mailRevisionScene(
  "mail-editor-review-sender",
  "An edited mail has to show its new sender before it can go",
  {
    covers: ["web.chat-cards.failed-props-review-props-problem-null-send-from-length-0"],
    mail: { account: "studio@ambermill.example" },
    rules: [
      chatError("save-editor-stale", "kin.connections.saveEdited", "widget_changed", problem),
    ],
    steps: [
      { do: "tap", target: "Edit" },
      { do: "type", target: "Mail message", value: "We will meet you at the studio counter." },
      { do: "tap", target: "Save" },
      { do: "wait", target: problem },
      { do: "wait", target: "sim:resume" },
      { do: "scroll", target: problem },
    ],
    settle: { text: problem },
  },
  (widget, state) => ({
    ...widget,
    revision: widget.revision + 1,
    state: {
      ...state,
      send:
        state.send === undefined
          ? undefined
          : { ...state.send, from: "accounts@ambermill.example" },
    },
  }),
);
