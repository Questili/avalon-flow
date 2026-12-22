import { createFileRoute } from "@tanstack/react-router";

// Opens Settings over the last Avalon page; see the parent route.
export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/settings/")({});
