import { settings } from "./fixtures.ts";
import { dummyKeyIssued, makeKey } from "./key-fixtures.ts";

export default settings({
  name: "keys-issued-once",
  title: "Coding agent keys: inert key shown once",
  page: "profile",
  covers: [],
  rules: [dummyKeyIssued],
  steps: makeKey,
  text: "Key made: Paper catalogue workstation",
});
