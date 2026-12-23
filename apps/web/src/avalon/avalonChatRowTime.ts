import { msg } from "gt-react";

import type { MessageResolver } from "../i18n/messages";

/** T3's sidebar row words ("now", "5m", "2h", "3d"), as the phone row says them. */
export function avalonChatRowWords(
  parts: { readonly value: string; readonly suffix: string | null },
  resolve: MessageResolver,
): string {
  return parts.suffix === null ? resolve(msg({ context: "relative time" })`now`) : parts.value;
}
