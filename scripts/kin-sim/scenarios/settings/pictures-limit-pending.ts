import { held, scroll, settings, tap } from "./fixtures.ts";
import { pictureService } from "./pictures-fixtures.ts";

export default settings({
  name: "pictures-limit-pending",
  title: "Pictures: monthly limit change is pending",
  page: "connections",
  covers: ["web.settings-connections-pictures.pending"],
  rules: [pictureService, held("kin.pictures.set")],
  steps: [
    tap("Monthly limit"),
    tap("25 pictures a month"),
    scroll('css=[role=combobox][aria-label="Monthly limit"]:is([disabled],[aria-disabled=true])'),
  ],
});
