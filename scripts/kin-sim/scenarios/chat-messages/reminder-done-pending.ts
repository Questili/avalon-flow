import { hold } from "./fixtures.ts";
import { reminder, reminderScene } from "./reminder-fixtures.ts";

const action = "Mark this reminder done";
export default reminderScene("reminder-done-pending", "Marking an overdue reminder done", {
  covers: ["web.chat-cards.pending-8"],
  rules: [hold("mark-reminder-done-hung", "kin.widgets.act")],
  steps: [
    { do: "tap", target: action },
    { do: "wait", target: `busy:${action}` },
  ],
  settle: { text: reminder },
});
