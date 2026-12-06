import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "profile-talk-style",
  title: "Profile: How to talk to me",
  page: "profile",
  covers: [],
  steps: [tap("Edit how to talk to me: Not set"), scroll('css=[data-kin-field="talk"] textarea')],
});
