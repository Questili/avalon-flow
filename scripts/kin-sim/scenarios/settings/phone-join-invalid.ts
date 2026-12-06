import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-join-invalid",
  title: "Phone: an invalid join link is refused locally",
  as: "teammate",
  open: { phone: "Welcome → I have a join link → type not-a-link → Join" },
  covers: ["phone.join.bad-read"],
  settle: "idle",
} satisfies SimScenario;
