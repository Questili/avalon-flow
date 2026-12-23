import { useAtomValue } from "@effect/atom-react";
import { KIN_SCREEN_COPY } from "@t3tools/client-runtime/kin/kinScreenCopy";
import { useLocation, useRouter } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../components/ui/button";
import { kinLeftChatAtom } from "./kinLeftChat";

/**
 * The one way back on a page opened from a chat: to that chat, at the message it was opened from.
 * On any other page, the page's own way back.
 */
export function KinBackToChat(props: { readonly children?: ReactNode }) {
  const m = useMessages();
  const router = useRouter();
  const left = useAtomValue(kinLeftChatAtom);
  const at = useLocation({
    select: ({ pathname, state }) => ({ path: pathname, index: state.__TSR_index }),
  });
  if (left === null || left.path !== at.path || at.index <= left.index) return props.children;
  const label = m(KIN_SCREEN_COPY.backToChat);
  return (
    <Button
      size="sm"
      variant="ghost"
      aria-label={label}
      onClick={() => router.history.go(left.index - at.index)}
      data-kin-back-to-chat
    >
      <ArrowLeftIcon className="rtl:rotate-180" />
      <span className="max-sm:hidden">{label}</span>
    </Button>
  );
}
