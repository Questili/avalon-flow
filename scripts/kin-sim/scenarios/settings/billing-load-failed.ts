import { failed, scroll, settings } from "./fixtures.ts";

export default settings({
  name: "billing-load-failed",
  title: "Billing senders: read failed",
  page: "connections&at=kin-bill-senders",
  covers: [],
  rules: [failed("kin.billSenders.list")],
  steps: [scroll("css=[role=dialog] [role=alert]")],
  phone: "Settings → Company details → Billing senders",
});
