import { failure, plainMoney, scene } from "./fixtures.ts";

export default scene(
  "home.bank-refused",
  "Bank withheld without hiding the payable invoice",
  "money",
  "Clients owe you",
  {
    rules: [plainMoney, failure("kin.work.cash", "not_allowed")],
    covers: ["web.money-home.failed-state-tag-refused-state-tag-gone"],
  },
);
