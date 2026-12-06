import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "notifications-settle-pending",
  title: "Notifications: changing settle time is pending",
  page: "notifications",
  covers: ["web.settings-chat-settle-time.pending-kin-chats-settle-options-map"],
  rules: [held("kin.people.updateProfile")],
  steps: [
    tap("Move read chats to Settled"),
    tap("After 6 hours"),
    scroll(
      'css=[role=combobox][aria-label="Move read chats to Settled"]:is([disabled],[aria-disabled=true])',
    ),
  ],
});
