import { fixture } from "../read-states.ts";
import { clientPage } from "../surfaces.ts";

export default fixture({
  id: "work.client-page.contacts-empty",
  title: "A client with no contacts",
  as: "owner",
  covers: [
    "web.clients.sheet-kin-clients-contacts",
    "web.clients.empty-view-contacts-length-0",
    "web.clients.variant-keepscontacts-view-adds",
    "web.work-shared-parts-notices-load-failed.variant-props-fold-onopen-undefined",
  ],
  open: { ...clientPage.open, phone: `${clientPage.open.phone} (Client → Contacts)` },
  steps: [{ do: "tap", target: "Contacts" }],
  marker: { text: "No one yet. Add who you deal with there.", inDialog: true },
});
