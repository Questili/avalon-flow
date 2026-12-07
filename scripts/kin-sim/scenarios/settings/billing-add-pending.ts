import { answer, held, scroll, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "billing-add-pending",
  title: "Billing senders: an approval is still pending",
  page: "connections&at=kin-bill-senders",
  covers: ["web.settings-connections-billing-senders.pending-kin-bill-senders-add"],
  rules: [answer("kin.billSenders.list", { rows: [] }), held("kin.billSenders.add")],
  steps: [
    tap("Add address"),
    type("Email address", "invoices@paper.example"),
    tap("Continue"),
    tap("Approve"),
    scroll('css=button:text-is("Add address"):is([disabled],[aria-disabled=true])'),
  ],
});
