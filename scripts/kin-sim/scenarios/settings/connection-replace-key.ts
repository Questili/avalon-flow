import { openRemoteService, remoteServiceFixture } from "./connection-fixtures.ts";
import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "connection-replace-key",
  title: "Remote connection: replace the service key form",
  page: "connections",
  covers: ["web.connection-page.offline-connection-auth-key"],
  setup: remoteServiceFixture("suggested"),
  steps: [openRemoteService, tap("Replace the key")],
  text: "Replace the key",
});
