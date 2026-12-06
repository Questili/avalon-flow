import { settings, tap } from "./fixtures.ts";
import { keysListed } from "./key-fixtures.ts";

export default settings({
  name: "keys-revoke-dialog",
  title: "Coding agent keys: confirm key removal",
  page: "profile",
  covers: [],
  rules: [keysListed],
  steps: [tap("Remove Paper catalogue workstation")],
  text: 'Remove "Paper catalogue workstation"?',
});
