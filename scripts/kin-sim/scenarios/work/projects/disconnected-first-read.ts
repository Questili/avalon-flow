import { disconnectedFirstRead } from "../disconnect.ts";
import { projects } from "../surfaces.ts";

export default disconnectedFirstRead(projects, [
  "web.clients.offline-listshown-offline-2",
  "web.clients.notice-loading-projects",
]);
