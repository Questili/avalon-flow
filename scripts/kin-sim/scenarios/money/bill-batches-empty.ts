import { scene } from "./fixtures.ts";

export default scene(
  "bills.batches-empty",
  "Bills added: no batches yet",
  "money?bills=true",
  "No bills scanned yet",
  {
    covers: ["web.money-add-bills.notice-kin-bills-none"],
  },
);
