import { held, settings, tap, type } from "./fixtures.ts";

export default settings({
  name: "sections-rename-pending",
  title: "Sections: new name is waiting to save",
  page: "sections",
  covers: [],
  rules: [held("kin.shell.set")],
  steps: [tap("Rename"), type("Plural", "Studios"), type("Singular", "studio"), tap("Save name")],
  text: "Saving…",
});
