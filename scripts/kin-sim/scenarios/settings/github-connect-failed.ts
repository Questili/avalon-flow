import { failed, settings, tap } from "./fixtures.ts";

export default settings({
  name: "github-connect-failed",
  title: "GitHub: requesting a device code failed",
  page: "connections",
  covers: ["phone.github-connect.problem", "web.settings-connections-github.banner-error-6"],
  rules: [failed("kin.github.connect.start")],
  steps: [tap('css=section[aria-label="GitHub"] button:text-is("Connect")'), tap("Get a code")],
  text: "Couldn't start signing in to GitHub. Avalon Flow isn't answering right now. Try again in a moment.",
  phone: "Old Connections link → GitHub → Connect GitHub → Get a code",
});
