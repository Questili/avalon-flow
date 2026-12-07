import { fixture } from "../read-states.ts";
import { clients } from "../surfaces.ts";

export default fixture({
  id: "work.client-form.missing-contact",
  title: "A new client's optional contact has a role but no name",
  as: "owner",
  covers: ["web.work-forms-client-project-contact-milestone.variant-namemissing"],
  open: { ...clients.open, phone: `${clients.open.phone} (Clients → Add client → Main contact)` },
  steps: [
    { do: "tap", target: "role:button:Add" },
    { do: "tap", target: "role:menuitem:New client" },
    { do: "type", target: "role:textbox:Client name", value: "Mossbank Community Health" },
    { do: "type", target: "role:textbox:Role", value: "Intake coordinator" },
    { do: "tap", target: "css:[role=dialog] button[type=submit]" },
  ],
  marker: { text: "Add the person's name, or leave the contact empty.", inDialog: true },
});
