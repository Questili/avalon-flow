import { openRemoteService, remoteServiceFixture } from "./connection-fixtures.ts";
import { settings } from "./fixtures.ts";

export default settings({
  name: "connection-suggested-tools",
  title: "Remote connection: turn on its suggested read tool",
  page: "connections",
  covers: ["web.connection-page.many-suggested-length-0"],
  setup: remoteServiceFixture("suggested"),
  steps: [openRemoteService],
  text: "Turn on suggested",
});
