import { scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "notifications-settle-select",
  title: "Notifications: the settle-after choices are open",
  page: "notifications",
  covers: ["web.kin-settings-controls.popover"],
  steps: [tap("Move read chats to Settled"), scroll("css=[role=listbox]")],
});
