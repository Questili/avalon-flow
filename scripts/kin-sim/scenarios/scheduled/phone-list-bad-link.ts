import { scene, text } from "./shared.ts";

export default scene({
  id: "phone-list-bad-link",
  title: "A Scheduled link with an invalid environment",
  covers: ["phone.scheduled.bad-link"],
  open: { phone: "kin/%20/kin-default/scheduled" },
  settle: text("This link doesn't open anything in Scheduled."),
});
