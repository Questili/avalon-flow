import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-about",
  title: "Phone: About Avalon Flow",
  as: "owner",
  open: { phone: "Settings → This phone → About" },
  covers: ["phone.t3.about.ready"],
  settle: "idle",
} satisfies SimScenario;
