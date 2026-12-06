import { disconnectedFirstRead } from "../disconnect.ts";
import { tasks } from "../surfaces.ts";

export default disconnectedFirstRead(tasks, [
  "web.tasks.offline-shown-offline",
  "web.tasks.notice-loading-tasks",
  "phone.tasks.offline",
]);
