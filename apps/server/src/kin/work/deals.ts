import { KinChatError } from "@t3tools/contracts";

const refused = (message: string) => new KinChatError({ reason: "not_allowed", message });

export const LEAVER_OWNERS_ONLY = refused(
  "Only an owner gives away what someone who left looked after.",
);
