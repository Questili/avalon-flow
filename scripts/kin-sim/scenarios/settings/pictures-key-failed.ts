import { failed, scroll, settings, tap, type } from "./fixtures.ts";
import { openPictureKey, pictureService } from "./pictures-fixtures.ts";

export default settings({
  name: "pictures-key-failed",
  title: "Pictures: replacing a key failed",
  page: "connections",
  covers: ["phone.pictures.problem"],
  rules: [pictureService, failed("kin.pictures.set")],
  steps: [
    openPictureKey,
    type("New key", "fixture-paper-print-key"),
    tap("Save key"),
    scroll('css=[role=dialog] [data-slot="alert-description"]'),
  ],
  phone: "Old Connections link → Pictures → Ambermill Print Lab → New key → Save key",
});
