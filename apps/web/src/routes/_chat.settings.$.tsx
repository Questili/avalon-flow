import { createFileRoute, redirect } from "@tanstack/react-router";

// Settings pages that went with their screens leave the company home; any other unknown one, General.
const GONE = new Set(["deals", "sections"]);

export const Route = createFileRoute("/_chat/settings/$")({
  beforeLoad: ({ params }) => {
    throw redirect({
      to: GONE.has((params._splat ?? "").replace(/\/+$/, "")) ? "/avalon" : "/settings/general",
      replace: true,
    });
  },
});
