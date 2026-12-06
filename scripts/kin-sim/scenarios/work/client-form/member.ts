import { fixture } from "../read-states.ts";
import { clients } from "../surfaces.ts";

export default fixture({
  id: "work.client-form.member",
  title: "A teammate may add a prospect without private client fields",
  as: "teammate",
  covers: [
    "web.work-forms-client-project-contact-milestone.role-member",
    "phone.clients.add-prospect",
  ],
  open: { ...clients.open, phone: `${clients.open.phone} (Clients → Add prospect)` },
  steps: [{ do: "tap", target: "role:button:Add a prospect" }],
  marker: {
    text: "Terms, tax details and who sees it stay with the owner and co-owners.",
    inDialog: true,
  },
});
