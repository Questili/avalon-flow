import { listPhone, scene, text } from "./shared.ts";

export default scene({
  id: "list-everyone-refused",
  title: "A teammate has a way back to Mine after Everyone's is refused",
  as: "lead",
  covers: [
    "web.scheduled.variant-offereveryone",
    "web.scheduled.failed-kin-scheduled-loadfailed.refused",
  ],
  open: { web: "scheduled?scope=everyone", phone: `${listPhone}?scope=everyone` },
  settle: text("Only the owner or a co-owner can see everyone's scheduled items."),
  proof: { roles: ["lead", "teammate"], visible: ["Mine", "Everyone's"], retry: false },
});
