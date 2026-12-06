import { answer, settings } from "./fixtures.ts";

export default settings({
  name: "billing-empty",
  title: "Billing senders: no approved addresses",
  page: "connections&at=kin-bill-senders",
  covers: [
    "web.settings-connections-billing-senders.empty-total-0",
    "web.settings-connections-billing-senders.role-const-addbutton-permissions-can-add",
  ],
  rules: [answer("kin.billSenders.list", { rows: [] })],
  text: "No billing senders yet. When Avalon Flow sees mail that looks like a bill from a new address, a card in chat asks whether to read its bills.",
  phone: "Settings → Company details → Billing senders",
});
