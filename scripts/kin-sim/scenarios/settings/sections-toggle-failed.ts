import { failed, scroll, settings, tap } from "./fixtures.ts";

export default settings({
  name: "sections-toggle-failed",
  title: "Sections: turning Money off failed",
  page: "sections",
  covers: [],
  rules: [failed("kin.shell.set")],
  steps: [tap("Money"), scroll("css=[role=dialog] p[role=alert]")],
  phone: "Settings → Sections → turn Money off",
});
