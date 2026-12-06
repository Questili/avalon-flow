import { clientName } from "./client-fixtures.ts";
import { clientRoute, phoneClient, scene } from "./shared.ts";

export default scene("client-lead-read-only", {
  title: "A project lead can read this client without editing it",
  covers: ["phone.client.read-only"],
  as: "lead",
  open: { web: clientRoute, phone: phoneClient },
  settle: `role=heading[name="${clientName}"]`,
});
