import { hold } from "./fixtures.ts";
import { reminder, reminderScene } from "./reminder-fixtures.ts";

const action = "Change this with your agent";
export default reminderScene(
  "reminder-change-pending",
  "Change on an overdue reminder is waiting",
  {
    covers: ["web.chat-cards.pending-9"],
    rules: [hold("change-reminder-hung", "kin.widgets.act")],
    steps: [
      { do: "tap", target: action },
      { do: "wait", target: `busy:${action}` },
    ],
    settle: { text: reminder },
  },
);
