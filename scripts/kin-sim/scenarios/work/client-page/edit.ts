import { fixture } from "../read-states.ts";
import { clientPage } from "../surfaces.ts";

export default fixture({
  id: "work.client-page.edit",
  title: "Edit a client from its record",
  as: "owner",
  covers: [
    "web.clients.variant-can-edit",
    "web.clients.variant-dialog-type-edit",
    "phone.client-form.ready",
  ],
  open: { ...clientPage.open, phone: `${clientPage.open.phone} (Client → Edit)` },
  steps: [{ do: "tap", target: "role:button:Edit" }],
  marker: { text: "Edit client", inDialog: true },
});
