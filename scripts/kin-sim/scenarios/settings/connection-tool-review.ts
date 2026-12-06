import { openChangedTool, openRemoteService, remoteServiceFixture } from "./connection-fixtures.ts";
import { settings } from "./fixtures.ts";

export default settings({
  name: "connection-tool-review",
  title: "Remote connection: compare what the tool said before and now",
  page: "connections",
  covers: [],
  setup: remoteServiceFixture("changed"),
  steps: [openRemoteService, openChangedTool],
  text: "Allow the new version",
});
