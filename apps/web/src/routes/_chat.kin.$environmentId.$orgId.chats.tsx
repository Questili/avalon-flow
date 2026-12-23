import { createFileRoute } from "@tanstack/react-router";

import { KinChatsPage } from "../kin/KinPage";

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/chats")({
  component: KinChatsPage,
});
