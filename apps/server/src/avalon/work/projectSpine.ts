import type { AvalonWorkPrincipal } from "@t3tools/contracts/avalonWork";
import { principal } from "./recordRows.ts";

/** `person:<id>` or `agent:<id>`, as `members` and `attendees` store them. */
export const principalOfText = (text: string): AvalonWorkPrincipal | null => {
  const at = text.indexOf(":");
  return at < 0 ? null : principal(text.slice(0, at), text.slice(at + 1));
};
