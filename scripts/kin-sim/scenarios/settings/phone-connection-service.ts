import { githubWatching } from "./github-fixtures.ts";
import { legacyGitHub, phoneSettings } from "./phone-fixtures.ts";

export default phoneSettings(
  "connection-service",
  "Phone: open GitHub from other connections",
  legacyGitHub,
  ["phone.connection-service.ready", "phone.github.notice"],
  { as: "owner", rules: [githubWatching(2)] },
);
