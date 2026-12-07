import { ORG } from "../../../kin-verify/instance.ts";
import { answer, scroll, settings, tap } from "./fixtures.ts";

const problem = "The paper catalogue sign-in expired. Get a new code.";
export default settings({
  name: "github-connect-last-failed",
  title: "GitHub: a previous sign-in expired at the host",
  page: "connections",
  covers: [
    "web.settings-connections-github.failed-step-step-start-step-failed-null-problem-null",
    "phone.github-connect.step-failed",
  ],
  rules: [
    answer("kin.github.connect.status", {
      orgId: ORG,
      account: null,
      signIn: null,
      failed: problem,
    }),
  ],
  steps: [
    tap('css=section[aria-label="GitHub"] button:text-is("Connect")'),
    scroll('css=[role=dialog]:has-text("Connect GitHub") [data-slot="alert"]'),
  ],
  phone: "Old Connections link → GitHub → Connect GitHub",
});
