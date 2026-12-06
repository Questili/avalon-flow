import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "keys-make",
  title: "Coding agent keys: make a key form",
  page: "profile",
  covers: [],
  steps: [
    tap('css=section[aria-label="Coding agent keys"] button:has-text("Show")'),
    tap("Make a key"),
  ],
  text: "Make a coding agent key",
});
