import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "profile-quiet-hours",
  title: "Profile: Quiet hours inherited from the company",
  page: "profile",
  covers: [],
  steps: [
    tap('css=button[aria-label^="Edit quiet hours:"]'),
    scroll('css=[data-kin-field="quiet"] input[aria-label="Quiet from"]'),
  ],
});
