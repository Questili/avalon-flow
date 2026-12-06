import { settings, tap } from "./fixtures.ts";
import { openSocialGroup, socialList } from "./social-fixtures.ts";

export default settings({
  name: "social-rekey-form",
  title: "Social accounts: replace the key on an expired profile",
  page: "connections",
  covers: [],
  rules: [socialList(1, "The catalogue profile key expired.")],
  steps: [openSocialGroup, tap("New key")],
  text: "New key: Ambermill Paper Catalogue",
});
