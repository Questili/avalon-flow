import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-handover-dialog",
  title: "Teammate: choose where their three open tasks go",
  page: "team",
  covers: [],
  steps: [tap("Open Zoya Sheikh"), tap("Give all open tasks to…")],
  text: "Give 3 open tasks Zoya Sheikh holds?",
});
