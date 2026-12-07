import { openChangedTool, openRemoteService, remoteServiceFixture } from "./connection-fixtures.ts";
import { held, settings, tap } from "./fixtures.ts";

export default settings({
  name: "connection-tool-review-pending",
  title: "Remote connection: approving the changed tool is pending",
  page: "connections",
  covers: [],
  setup: remoteServiceFixture("changed", [held("kin.connections.acceptToolChanges")]),
  steps: [openRemoteService, openChangedTool, tap("Allow the new version")],
  text: "Saving…",
});
