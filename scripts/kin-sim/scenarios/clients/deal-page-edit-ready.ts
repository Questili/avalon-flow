import { pageReply } from "./deal-fixtures.ts";
import { dealRoute, phoneDeal, scene, tap } from "./shared.ts";

export default scene("deal-page-edit-ready", {
  title: "Edit the deal's details",
  covers: ["phone.deal-edit.ready"],
  open: { web: dealRoute, phone: `${phoneDeal} → Edit` },
  rules: [pageReply()],
  steps: [tap("Edit")],
  settle: "What",
});
