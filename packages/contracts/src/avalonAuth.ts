/** Chat-only member sessions and endpoint-only coding-agent keys, respectively. */
import { STORED_ID } from "./avalonStoredIds.ts";
export const [AuthAvalonChatScope, AuthAvalonTasksScope] = [
  `${STORED_ID.prefix}chat`,
  `${STORED_ID.prefix}tasks`,
] as const;

type Scopes = readonly string[];
export const inheritsAvalonChat = (scope: string, granted: Scopes, standard: Scopes) =>
  scope === AuthAvalonChatScope && standard.every((s) => granted.includes(s));
