import type { AvalonChatOpensIn } from "@t3tools/contracts/avalonPeople";
import { msg } from "gt-react";

// A leaf module: Settings search reads it, and the chat's own hooks must not be pulled in with it.
export const AVALON_CHAT_OPENS_IN = {
  label: msg("Open details in"),
  hint: msg(
    "Choose where records and files open from chats and Spaces. Narrow screens always use the main view.",
  ),
  failed: msg("Couldn't save where things open."),
  options: [
    { value: "side" as AvalonChatOpensIn, label: msg("Side panel") },
    { value: "main" as AvalonChatOpensIn, label: msg("Main view") },
  ],
} as const;
