import { liveRefreshFailure } from "../refresh-failure.ts";
import { projectPage } from "../surfaces.ts";

export default liveRefreshFailure(
  { ...projectPage, match: { key: "P-1" } },
  "projects",
  "P-1",
  "Lumen Grove patient booking app",
  ["web.project-page.variant-props-pagestale"],
);
