import { answer, settings, tap } from "./fixtures.ts";
import { githubCodeFixture } from "./connection-fixtures.ts";

export default settings({
  name: "github-connect-code",
  title: "GitHub: device code is waiting for entry",
  page: "connections",
  covers: [
    "web.settings-connections-github.variant-step-step-code",
    "phone.github-connect.waiting",
  ],
  rules: [answer("kin.github.connect.status", githubCodeFixture)],
  phone: "Old connection link → GitHub → Enter this code on GitHub",
  steps: [tap("Enter this code on GitHub")],
  text: "DEMO-PAPR",
});
