import { answer, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "billing-add-confirm",
  title: "Billing senders: ask before reading a new sender's bills",
  page: "connections&at=kin-bill-senders",
  covers: [],
  rules: [answer("kin.billSenders.list", { rows: [] })],
  steps: [tap("Add address"), type("Email address", "invoices@paper.example"), tap("Continue")],
  text: "Read bills from invoices@paper.example?",
});
