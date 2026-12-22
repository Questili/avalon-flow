import { createFileRoute, redirect } from "@tanstack/react-router";

// Numbers left the app; its old addresses, a number's too, open Avalon's home.
export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/numbers")({
  beforeLoad: () => {
    throw redirect({ to: "/avalon", replace: true });
  },
});
