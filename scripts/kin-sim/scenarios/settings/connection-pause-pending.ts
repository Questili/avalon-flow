import { openRemoteService, remoteServiceFixture } from "./connection-fixtures.ts";
import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "connection-pause-pending",
  title: "Remote connection: Pause is waiting for the host",
  page: "connections",
  covers: ["web.connection-page.pending-10"],
  setup: remoteServiceFixture("suggested", [held("kin.connections.update")]),
  steps: [
    openRemoteService,
    tap("Pause"),
    scroll('css=section[aria-label="Pause or remove"] button:text-is("Pause"):disabled'),
  ],
});
