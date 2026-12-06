import { disconnectedFirstRead } from "../disconnect.ts";
import { clients } from "../surfaces.ts";

export default disconnectedFirstRead(clients, [
  "web.clients.offline-listshown-offline",
  "web.clients.notice-notice",
  "phone.clients.offline",
]);
