import { chatError } from "./fixtures.ts";
import { reminderScene } from "./reminder-fixtures.ts";

export default reminderScene("reminder-refused", "Mark done fails and the reminder stays open", {
  covers: ["web.chat-cards.failed-asyncresult-isfailure-result"],
  rules: [
    chatError(
      "mark-reminder-done-refused",
      "kin.widgets.act",
      "unavailable",
      "The reminder could not be changed.",
    ),
  ],
  steps: [{ do: "tap", target: "Mark this reminder done" }],
  settle: { text: "Try again" },
});
