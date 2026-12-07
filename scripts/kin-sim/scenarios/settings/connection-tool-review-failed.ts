import { openChangedTool, openRemoteService, remoteServiceFixture } from "./connection-fixtures.ts";
import { failed, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "connection-tool-review-failed",
  title: "Remote connection: approving the changed tool failed",
  page: "connections",
  covers: [],
  setup: remoteServiceFixture("changed", [failed("kin.connections.acceptToolChanges")]),
  steps: [
    openRemoteService,
    openChangedTool,
    tap("Allow the new version"),
    scroll('css=[role=dialog] [role=alert] :text-matches("Couldn")'),
  ],
});
