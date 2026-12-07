import { staleAfterDisconnect } from "../stale.ts";
import { tasks } from "../surfaces.ts";

export default staleAfterDisconnect(
  tasks,
  "Design the booking flow screens",
  ["web.tasks.variant-shown-rows-props-stale-liststate-stale", "phone.tasks.stale"],
  false,
);
