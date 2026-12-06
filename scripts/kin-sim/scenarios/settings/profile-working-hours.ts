import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "profile-working-hours",
  title: "Profile: Working hours and days",
  page: "profile",
  covers: [],
  steps: [
    tap("Edit working hours: Not set"),
    scroll('css=[data-kin-field="hours"] input[aria-label="Starts"]:disabled'),
  ],
});
