import { AvalonChatError } from "@t3tools/contracts";

export const streamBehind = new AvalonChatError({
  reason: "unavailable",
  message: "Too many changes waiting. Resume from the last received number.",
});
