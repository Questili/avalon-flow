import { fixture, phoneOrg } from "../read-states.ts";

export default fixture({
  id: "work.one-list.built-in-settings",
  title: "A built-in list's locked settings",
  covers: ["web.one-list.variant-locked"],
  as: "owner",
  open: { web: "list/invoices", phone: `${phoneOrg}/lists/invoices (List → List settings)` },
  steps: [{ do: "tap", target: "role:button:List settings" }],
  marker: { text: "This list is part of Avalon Flow and can't be changed here." },
});
