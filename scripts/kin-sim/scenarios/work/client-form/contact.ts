import { fixture } from "../read-states.ts";
import { clientPage } from "../surfaces.ts";

export default fixture({
  id: "work.client-form.contact",
  title: "Add a contact with extra ways to reach them",
  as: "owner",
  covers: ["phone.work-form.shell"],
  open: { ...clientPage.open, phone: `${clientPage.open.phone} (Client → Contacts → Add contact)` },
  steps: [
    { do: "tap", target: "Contacts" },
    { do: "tap", target: "role:button:Add contact" },
  ],
  marker: { text: "New contact", inDialog: true },
});
