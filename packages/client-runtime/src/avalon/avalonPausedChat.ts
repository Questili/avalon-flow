import { msg } from "gt-i18n";

/** What a chat with a paused agent says: its row, its header and the line over its composer. */
export const AVALON_PAUSED_CHAT = {
  label: msg({ context: "an agent is paused" })`Paused`,
  line: (name: string) => msg`${{ name }} is paused. Messages wait until it's resumed.`,
  resume: msg({ context: "button, resumes a paused agent" })`Resume`,
};
