import { openRemoteService, remoteServiceFixture } from "./connection-fixtures.ts";
import { failed, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "connection-replace-key-failed",
  title: "Remote connection: replacing the key failed",
  page: "connections",
  covers: [],
  setup: remoteServiceFixture("suggested", [failed("kin.connections.setKey")]),
  steps: [
    openRemoteService,
    tap("Replace the key"),
    type("css=[role=dialog] input[type=password]", "settings-proof-inert-key"),
    tap("Replace key"),
  ],
  text: "Couldn't replace the key. Avalon Flow isn't answering right now. Try again in a moment.",
});
