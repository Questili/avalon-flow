import { createFileRoute } from "@tanstack/react-router";

// The places share one view in their layout, so a doc opens beside the folder it was opened from.
export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/_places/files")({});
