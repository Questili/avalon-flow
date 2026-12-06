import { fixture } from "../read-states.ts";
import { clientPage } from "../surfaces.ts";

export default fixture({
  id: "work.client-page.actions",
  title: "The owner opens a client's actions",
  as: "owner",
  covers: [
    "web.clients.role-can-edit-can-owner-caninvoice-invoiceson",
    "web.clients.variant-caninvoice-invoiceson-view-vendor-view-closed",
    "web.clients.menu-kin-money-forms-invoice-title",
    "web.clients.variant-can-edit-view-vendor",
    "web.clients.role-can-owner",
  ],
  open: clientPage.open,
  steps: [{ do: "tap", target: "role:button:More" }],
  marker: { text: "Close client" },
});
