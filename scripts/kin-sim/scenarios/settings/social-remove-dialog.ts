import { settings, tap } from "./fixtures.ts";
import { openSocialGroup, socialList } from "./social-fixtures.ts";

export default settings({
  name: "social-remove-dialog",
  title: "Social accounts: confirm group removal",
  page: "connections",
  covers: ["phone.social.remove"],
  rules: [socialList(1)],
  steps: [openSocialGroup, tap("Remove")],
  text: "Remove Ambermill Paper Catalogue's accounts from Avalon Flow?",
  phone: "Old Connections link → Social accounts → Ambermill Paper Catalogue → Remove",
});
