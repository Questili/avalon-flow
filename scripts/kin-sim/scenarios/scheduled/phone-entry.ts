import { scene, text } from "./shared.ts";

export default scene({
  id: "phone-entry",
  title: "The Scheduled entry in Chats",
  covers: ["phone.scheduled.entry-row"],
  open: { phone: "kin" },
  settle: text("Reminders and repeating agent runs"),
});
