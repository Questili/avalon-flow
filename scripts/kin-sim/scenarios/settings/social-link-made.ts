import { answer, settings, tap } from "./fixtures.ts";
import { openSocialGroup, socialList } from "./social-fixtures.ts";

export default settings({
  name: "social-link-made",
  title: "Social accounts: one-time link made but not shared",
  page: "connections",
  covers: [],
  rules: [
    socialList(1),
    answer("kin.social.link", {
      url: "https://social.paper.example/connect/fixture-only",
      expiresAt: null,
      note: "Open this invented link on the device signed into the account.",
    }),
  ],
  steps: [openSocialGroup, tap("Connect an account"), tap("Make the link")],
  text: "https://social.paper.example/connect/fixture-only",
});
