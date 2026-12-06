import { failed, scroll, settings, tap } from "./fixtures.ts";
import { openSocialGroup, socialList } from "./social-fixtures.ts";

export default settings({
  name: "social-refresh-failed",
  title: "Social accounts: refreshing the linked group failed",
  page: "connections",
  covers: ["phone.social.problem"],
  rules: [socialList(1), failed("kin.social.refresh")],
  steps: [
    openSocialGroup,
    tap("Check again"),
    scroll('css=[role=dialog] [data-slot="alert-description"]'),
  ],
  phone: "Old Connections link → Social accounts → Ambermill Paper Catalogue → Check again",
});
