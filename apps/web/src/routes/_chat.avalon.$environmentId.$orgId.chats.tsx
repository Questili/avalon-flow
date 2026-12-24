import { createFileRoute } from "@tanstack/react-router";

import { AvalonChatsPage } from "../avalon/AvalonPage";

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/chats")({
  component: AvalonChatsPage,
});
