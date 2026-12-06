import { answer, settings, tap } from "./fixtures.ts";

export default settings({
  name: "billing-add-dialog",
  title: "Billing senders: add a sender's exact From address",
  page: "connections&at=kin-bill-senders",
  covers: [],
  rules: [answer("kin.billSenders.list", { rows: [] })],
  steps: [tap("Add address")],
  text: "Add a billing sender",
  phone: "Settings → Company details → Billing senders → Add address",
});
