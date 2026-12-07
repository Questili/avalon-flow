import { settings, tap } from "./fixtures.ts";
import { pictureService } from "./pictures-fixtures.ts";

export default settings({
  name: "pictures-no-limit-dialog",
  title: "Pictures: confirm the cost warning before removing the cap",
  page: "connections",
  covers: ["phone.pictures.no-limit"],
  rules: [pictureService],
  steps: [tap("Monthly limit"), tap("No limit")],
  text: "Set no monthly limit?",
  phone: "Old Connections link → Pictures → Monthly limit → No limit",
});
