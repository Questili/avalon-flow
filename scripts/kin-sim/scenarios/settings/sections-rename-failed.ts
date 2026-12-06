import { failed, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "sections-rename-failed",
  title: "Sections: the host rejected a proposed name",
  page: "sections",
  covers: [],
  text: "That didn't go through. Avalon Flow isn't answering right now. Try again in a moment.",
  rules: [failed("kin.shell.set")],
  steps: [tap("Rename"), type("Plural", "Studios"), type("Singular", "studio"), tap("Save name")],
});
