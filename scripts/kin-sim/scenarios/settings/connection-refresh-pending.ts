import { openRemoteService, remoteServiceFixture } from "./connection-fixtures.ts";
import { held, settings, tap } from "./fixtures.ts";

export default settings({
  name: "connection-refresh-pending",
  title: "Remote connection: checking for tool changes is pending",
  page: "connections",
  covers: ["web.connection-page.pending-9"],
  setup: remoteServiceFixture("suggested", [held("kin.connections.refreshTools")]),
  steps: [
    openRemoteService,
    tap('css=[data-slot="kin-settings-row"]:has-text("Check for changes") button'),
  ],
  text: "Checking…",
});
