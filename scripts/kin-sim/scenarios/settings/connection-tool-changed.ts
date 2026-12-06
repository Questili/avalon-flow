import { openRemoteService, remoteServiceFixture } from "./connection-fixtures.ts";
import { scroll, settings } from "./fixtures.ts";

export default settings({
  name: "connection-tool-changed",
  title: "Remote connection: changed tool waits for review",
  page: "connections",
  covers: [
    "web.connection-page.variant-row-state-changed",
    "web.connection-page.held-notfine-stopped",
  ],
  setup: remoteServiceFixture("changed"),
  steps: [openRemoteService, scroll('css=section[aria-label="Tools"] :text-is("Changed")')],
  text: "Changed",
});
