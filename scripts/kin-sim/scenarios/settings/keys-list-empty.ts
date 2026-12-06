import { answer, settings } from "./fixtures.ts";
import { expandKeys } from "./key-fixtures.ts";

export default settings({
  name: "keys-list-empty",
  title: "Coding agent keys: expanded list is empty",
  page: "profile",
  covers: [],
  rules: [answer("kin.tasksKeys.list", { keys: [], origin: "https://host.paper.example" })],
  steps: [expandKeys],
  text: "No keys yet.",
});
