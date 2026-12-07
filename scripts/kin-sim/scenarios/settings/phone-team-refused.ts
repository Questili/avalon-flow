import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-team-refused",
  title: "Phone: teammate follows an owner-level Team link",

  open: { phone: "Direct route: kin/:env/:org/team" },
  covers: ["phone.team.gate-refused"],
  settle: { text: "Only the owner can open this" },
  as: "teammate",
} satisfies SimScenario;
