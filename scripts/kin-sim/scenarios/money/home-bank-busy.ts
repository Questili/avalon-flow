import { busy, plainMoney, scene } from "./fixtures.ts";

export default scene(
  "home.bank-busy",
  "Money home: the bank figure couldn't load",
  "money",
  "Couldn't load the bank figure.",
  {
    phone: "Money",
    rules: [plainMoney, busy("kin.work.cash")],
    covers: [
      "web.money-home.loading-kin-money-home-loadfailed",
      "phone.money.bank.cash-failed-busy",
    ],
  },
);
