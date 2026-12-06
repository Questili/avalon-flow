import { phoneStages, scene, stagesRoute } from "./shared.ts";

export default scene("stages-co-owner", {
  title: "A co-owner can add a deal stage",
  covers: ["web.settings-deals-stages.variant-canadd"],
  as: "co-owner",
  open: { web: stagesRoute, phone: phoneStages },
  settle: "Add stage",
});
