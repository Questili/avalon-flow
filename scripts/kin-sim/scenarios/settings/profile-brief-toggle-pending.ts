import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "profile-brief-toggle-pending",
  title: "Profile: waiting for a brief preference to save",
  page: "profile",
  covers: ["web.briefs-settings.pending"],
  rules: [held("kin.briefs.save")],
  steps: [
    tap('css=[role=switch][aria-label^="Afternoon check-in:"]'),
    scroll(
      'css=[role=switch][aria-label^="Afternoon check-in:"]:is([disabled],[aria-disabled=true])',
    ),
  ],
});
