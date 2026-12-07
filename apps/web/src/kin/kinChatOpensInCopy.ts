import type { KinChatOpensIn } from "@t3tools/contracts";
import { msg } from "gt-react";

// A leaf module: Settings search reads it, and the chat's own hooks must not be pulled in with it.
export const KIN_CHAT_OPENS_IN = {
  label: msg("Open from a chat in"),
  hint: msg("Where a record or file you open from a chat shows. Follows you on every device."),
  failed: msg("Couldn't save where things open."),
  options: [
    { value: "side" as KinChatOpensIn, label: msg("Side panel") },
    { value: "main" as KinChatOpensIn, label: msg("Main view") },
  ],
} as const;
