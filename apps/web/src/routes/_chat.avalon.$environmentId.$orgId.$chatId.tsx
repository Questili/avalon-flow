import type { EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import { AvalonChatView } from "../avalon/AvalonChatView";
import { AvalonChatWithPanel } from "../avalon/AvalonSidePanel";
import { validatedSearch } from "../avalon/avalonPlaceSearch";

function AvalonChatRoute() {
  const { environmentId, orgId, chatId } = Route.useParams();
  const { message } = Route.useSearch();
  return (
    <AvalonChatWithPanel environmentId={environmentId as EnvironmentId} orgId={orgId}>
      <AvalonChatView
        // One mounted view per chat, so its feed state never carries over.
        key={`${environmentId}:${chatId}`}
        environmentId={environmentId as EnvironmentId}
        orgId={orgId}
        chatId={chatId}
        message={message}
      />
    </AvalonChatWithPanel>
  );
}

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/$chatId")({
  // The message a notification opened the chat on.
  validateSearch: (raw: Record<string, unknown>): { readonly message?: string } =>
    validatedSearch(
      raw,
      ["message"],
      typeof raw.message === "string" && raw.message !== "" ? { message: raw.message } : {},
    ),
  component: AvalonChatRoute,
});
