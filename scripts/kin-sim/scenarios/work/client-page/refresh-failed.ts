import { liveRefreshFailure } from "../refresh-failure.ts";
import { clientPage } from "../surfaces.ts";

export default liveRefreshFailure(
  { ...clientPage, match: { key: "C-1" } },
  "clients",
  "C-1",
  "Lumen Grove Clinics",
  ["web.clients.variant-props-stale", "web.work-shared-parts-notices-load-failed.banner-warning"],
);
