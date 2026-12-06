import { busy, plainMoney, scene } from "./fixtures.ts";

export default scene(
  "home.summary-busy",
  "Money home: the owed summary couldn't load",
  "money",
  "Couldn't load Money.",
  {
    rules: [plainMoney, busy("kin.work.money")],
    covers: ["web.money-home.failed-failed-null"],
  },
);
