import { settings, tap } from "./fixtures.ts";
import { keysListed } from "./key-fixtures.ts";

export default settings({
  name: "keys-instructions",
  title: "Coding agent keys: setup instructions contain no active secret",
  page: "profile",
  covers: [],
  rules: [keysListed],
  steps: [tap("How to set it up")],
  text: "Set up your coding agent",
});
