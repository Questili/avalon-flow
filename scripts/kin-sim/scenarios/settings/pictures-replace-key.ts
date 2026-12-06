import { settings } from "./fixtures.ts";
import { openPictureKey, pictureService } from "./pictures-fixtures.ts";

export default settings({
  name: "pictures-replace-key",
  title: "Pictures: replace a saved key",
  page: "connections",
  covers: ["web.settings-connections-pictures.variant-props-replacing"],
  rules: [pictureService],
  steps: [openPictureKey],
  text: "New key",
});
