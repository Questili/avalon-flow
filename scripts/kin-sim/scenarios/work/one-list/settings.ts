import { fixture, phoneOrg } from "../read-states.ts";

export default fixture({
  id: "work.one-list.settings",
  title: "List settings for the owner",
  covers: [
    "web.one-list.role-canedit",
    "web.one-list.dialog",
    "web.one-list.dialog-kin-lists-edit-title",
    "phone.list-settings.ready",
  ],
  as: "owner",
  open: { web: "list/quotes", phone: `${phoneOrg}/lists/quotes (List → List settings)` },
  steps: [{ do: "tap", target: "role:button:List settings" }],
  marker: { text: "What it calls each status" },
});
