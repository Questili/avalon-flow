import { failed, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-device-link-failed",
  title: "Teammate: the host refused a new device link",
  page: "team",
  covers: [],
  rules: [failed("kin.people.createInvite")],
  steps: [
    tap("Open Zoya Sheikh"),
    tap("Link for another device"),
    scroll('css=[role=alert]:has-text("answering")'),
  ],
});
