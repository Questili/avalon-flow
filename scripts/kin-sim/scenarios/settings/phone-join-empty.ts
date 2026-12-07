import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-join-empty",
  title: "Phone: join form before a link is entered",
  as: "teammate",
  open: { phone: "Welcome → I have a join link" },
  covers: ["phone.join.empty"],
  settle: "idle",
} satisfies SimScenario;
