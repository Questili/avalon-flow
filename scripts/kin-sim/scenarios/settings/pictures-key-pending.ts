import { held, scroll, settings, tap, type } from "./fixtures.ts";
import { openPictureKey, pictureService } from "./pictures-fixtures.ts";

export default settings({
  name: "pictures-key-pending",
  title: "Pictures: replacing a key is pending",
  page: "connections",
  covers: ["web.settings-connections-pictures.pending-2"],
  rules: [pictureService, held("kin.pictures.set")],
  steps: [
    openPictureKey,
    type("New key", "fixture-paper-print-key"),
    tap("Save key"),
    scroll('css=[role=dialog] button:text-is("Saving…"):disabled'),
  ],
});
