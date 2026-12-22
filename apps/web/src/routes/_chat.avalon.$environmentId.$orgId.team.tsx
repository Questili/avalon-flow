import { createFileRoute, redirect } from "@tanstack/react-router";

// Team moved into Settings → Company; its old address opens Settings there.
export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/team")({
  beforeLoad: () => {
    throw redirect({ to: "/avalon", search: { settings: "team" }, replace: true });
  },
});
