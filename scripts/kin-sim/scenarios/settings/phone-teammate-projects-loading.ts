import type { SimScenario } from "../../types.ts";
import { held } from "./fixtures.ts";

export default {
  id: "settings.phone-teammate-projects-loading",
  title: "Phone: Zoya's projects are still loading",
  as: "owner",
  open: { phone: "Settings → Team → Zoya Sheikh → Projects" },
  covers: ["phone.teammate.projects-loading"],
  settle: "idle",
  rules: [held("kin.work.projects")],
} satisfies SimScenario;
