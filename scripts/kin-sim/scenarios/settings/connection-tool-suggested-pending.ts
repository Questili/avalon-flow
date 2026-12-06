import { held, scroll, settings, tap } from "./fixtures.ts";
import { openRemoteService, remoteServiceFixture } from "./connection-fixtures.ts";

export default settings({
  name: "connection-tool-suggested-pending",
  title: "External service: waiting to turn on suggested tools",
  page: "connections",
  covers: ["web.connection-page.pending-8"],
  setup: remoteServiceFixture("suggested", [held("kin.connections.setToolModes")]),
  steps: [
    openRemoteService,
    tap("Turn on (1)"),
    scroll('css=button:text-is("Turn on (1)"):disabled'),
  ],
});
