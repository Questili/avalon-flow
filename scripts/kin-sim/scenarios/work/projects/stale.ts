import { staleAfterDisconnect } from "../stale.ts";
import { projects } from "../surfaces.ts";

export default staleAfterDisconnect(projects, "Lumen Grove patient booking app", [
  "web.clients.variant-listshown-rows-props-stale-state-stale-2",
]);
