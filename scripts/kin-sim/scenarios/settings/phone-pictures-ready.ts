import { pictureService } from "./pictures-fixtures.ts";
import { phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "pictures-ready",
  "Phone: pictures service with a monthly count",
  "Old Connections link → Pictures",
  ["phone.pictures.ready"],
  { as: "owner", rules: [pictureService] },
);
