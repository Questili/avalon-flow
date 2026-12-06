import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "quiet-hours-update-pending",
  title: "Notifications: quiet-hours switch is waiting to save",
  page: "notifications",
  covers: ["web.quiet-hours.pending"],
  rules: [held("kin.people.updateProfile")],
  steps: [
    tap("Let replies to my questions ring"),
    scroll(
      'css=section[aria-label="Quiet hours"] [role=switch]:is([disabled],[aria-disabled=true])',
    ),
  ],
});
