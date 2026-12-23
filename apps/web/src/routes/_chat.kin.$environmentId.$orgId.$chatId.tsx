import type { EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { createFileRoute, redirect, useLocation } from "@tanstack/react-router";

import { kinLeftChatAtom } from "../kin/kinLeftChat";
import { KinChatView } from "../kin/KinChatView";
import { KinChatWithPanel } from "../kin/KinSidePanel";
import { KIN_OLD_PAGES, kinOldAddress, validatedSearch } from "../kin/kinPlaceSearch";

function KinChatRoute() {
  const { environmentId, orgId, chatId } = Route.useParams();
  const { message } = Route.useSearch();
  const left = useAtomValue(kinLeftChatAtom);
  const entry = useLocation({ select: ({ state }) => state.__TSR_key });
  return (
    <KinChatWithPanel environmentId={environmentId as EnvironmentId} orgId={orgId}>
      <KinChatView
        // One mounted view per chat, so its feed state never carries over.
        key={`${environmentId}:${chatId}`}
        environmentId={environmentId as EnvironmentId}
        orgId={orgId}
        chatId={chatId}
        message={left !== null && left.entry === entry ? left.message : message}
      />
    </KinChatWithPanel>
  );
}

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/$chatId")({
  // The message a notification opened the chat on.
  validateSearch: (raw: Record<string, unknown>): { readonly message?: string } =>
    validatedSearch(
      raw,
      ["message"],
      typeof raw.message === "string" && raw.message !== "" ? { message: raw.message } : {},
    ),
  // An address from before Spaces has a page's name where a chat's id goes.
  beforeLoad: ({ params, location }) => {
    if (KIN_OLD_PAGES.has(params.chatId)) throw redirect(kinOldAddress(location.search, params));
  },
  component: KinChatRoute,
});
