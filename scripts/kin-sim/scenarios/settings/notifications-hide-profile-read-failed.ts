import { failed, scroll, settings } from "./fixtures.ts";

export default settings({
  name: "notifications-hide-profile-read-failed",
  title: "Notifications: a profile read error hides hours and chat settling",
  page: "notifications",
  covers: [
    "web.quiet-hours.failed-result-null-asyncresult-isfailure-result-null",
    "web.settings-chat-settle-time.failed-result-null-asyncresult-isfailure-result-null",
  ],
  rules: [failed("kin.people.profiles")],
  steps: [
    scroll(
      'css=[role=dialog]:not(:has(section[aria-label="Quiet hours"],section[aria-label="Chats"]))',
    ),
  ],
  text: "Message alerts",
});
