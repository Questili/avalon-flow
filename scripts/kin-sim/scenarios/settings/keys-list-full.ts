import { settings } from "./fixtures.ts";
import { keysFull } from "./key-fixtures.ts";

export default settings({
  name: "keys-list-full",
  title: "Coding agent keys: maximum keys with long labels and both access levels",
  page: "profile",
  covers: [],
  rules: [keysFull],
  text: "Archival paper catalogue workstation for a long editorial project 1",
});
