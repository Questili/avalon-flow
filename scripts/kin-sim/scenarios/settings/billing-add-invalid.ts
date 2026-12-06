import { answer, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "billing-add-invalid",
  title: "Billing senders: address validation refused the input",
  page: "connections&at=kin-bill-senders",
  covers: [],
  rules: [answer("kin.billSenders.list", { rows: [] })],
  steps: [tap("Add address"), type("Email address", "not-an-email"), tap("Continue")],
  text: "Enter a full email address for the billing sender.",
});
