import { staleAfterDisconnect } from "../stale.ts";
import { clients } from "../surfaces.ts";

export default staleAfterDisconnect(
  clients,
  "Lumen Grove Clinics",
  ["web.clients.variant-listshown-rows-props-stale-state-stale", "phone.clients.stale"],
  false,
);
