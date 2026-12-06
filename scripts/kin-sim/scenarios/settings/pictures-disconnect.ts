import { settings, tap } from "./fixtures.ts";
import { openPictureKey, pictureService } from "./pictures-fixtures.ts";

export default settings({
  name: "pictures-disconnect",
  title: "Pictures: confirm before forgetting the key",
  page: "connections",
  covers: ["phone.pictures.disconnect"],
  rules: [pictureService],
  steps: [openPictureKey, tap('css=[role=dialog] button:text-is("Disconnect")')],
  text: "Disconnect the picture service?",
  phone: "Old Connections link → Pictures → Ambermill Print Lab → Disconnect",
});
