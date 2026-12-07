import { openRemoteService, remoteServiceFixture } from "./connection-fixtures.ts";
import { held, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "connection-reach-pending",
  title: "Remote connection: changing its reach is pending",
  page: "connections",
  covers: ["web.connection-page.pending-7"],
  setup: remoteServiceFixture("suggested", [held("kin.connections.setReach")]),
  steps: [
    openRemoteService,
    tap("Only reads this service"),
    scroll(
      'css=[role=switch][aria-label="Only reads this service"]:is([disabled],[aria-disabled=true])',
    ),
  ],
});
