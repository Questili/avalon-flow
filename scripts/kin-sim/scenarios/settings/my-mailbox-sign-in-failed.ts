import { failed, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "my-mailbox-sign-in-failed",
  title: "Your own mailbox: sign-in launch failed",
  page: "connections",
  covers: ["phone.my-mailbox.problem"],
  as: "teammate",
  rules: [failed("kin.connections.mineSignInStart")],
  steps: [
    tap('css=section[aria-label="Your mailboxes"] button:text-is("Connect") >> nth=0'),
    scroll('css=section[aria-label="Your mailboxes"] [role=alert]'),
  ],
  phone: "Settings → Your mailbox → connect the first configured service",
});
