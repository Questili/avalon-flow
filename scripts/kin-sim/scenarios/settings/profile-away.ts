import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "profile-away",
  title: "Profile: choose when to come back",
  page: "profile",
  covers: [],
  phone: "Settings → Profile → Away",
  steps: [tap("Away: Not away")],
  text: "Away until",
});
