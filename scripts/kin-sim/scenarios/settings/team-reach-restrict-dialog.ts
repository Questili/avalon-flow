import { settings, tap } from "./fixtures.ts";

export default settings({
  name: "team-reach-restrict-dialog",
  title: "Teammate: confirm who loses permission to start new chats",
  page: "team",
  covers: [],
  steps: [tap("Open Zoya Sheikh"), tap("Restrict messaging with…"), tap("Arjun Rao")],
  text: "Restrict Zoya Sheikh and Arjun Rao?",
});
