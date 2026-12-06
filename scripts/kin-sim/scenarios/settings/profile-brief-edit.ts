import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "profile-brief-edit",
  title: "Profile: edit the morning brief schedule",
  page: "profile",
  covers: ["web.briefs-settings.variant-kinbriefhasdays-draft-kind"],
  steps: [
    tap("Edit check-in: Morning brief"),
    scroll('css=[role=dialog] button:text-is("Save check-in")'),
  ],
});
