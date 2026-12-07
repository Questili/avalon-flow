import { staleAfterDisconnect } from "../stale.ts";
import { entries } from "../surfaces.ts";

export default staleAfterDisconnect(entries, "Orbit Dental recall dashboard", [
  "web.one-list.variant-props-stale-state-stale",
]);
