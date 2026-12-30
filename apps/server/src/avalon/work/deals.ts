import { AvalonChatError } from "@t3tools/contracts/avalonChat";

const refused = (message: string) => new AvalonChatError({ reason: "not_allowed", message });

export const LEAVER_OWNERS_ONLY = refused(
  "Only an owner gives away what someone who left looked after.",
);
