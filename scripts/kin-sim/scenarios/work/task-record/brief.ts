import { fixture } from "../read-states.ts";
import steps from "./steps.ts";

const brief =
  "Leave enough room on the printed appointment slips for staff to write a second phone number. Test the flow with the pilot clinic before sending it to the rest of the studio.";
export default fixture({
  ...steps,
  id: "work.task-record.brief",
  title: "Long task brief wraps as readable lines",
  covers: ["web.task-record-sheet.variant-brief-words"],
  steps: [{ do: "scroll", target: brief }],
  marker: { text: brief },
  settle: { text: brief },
});
