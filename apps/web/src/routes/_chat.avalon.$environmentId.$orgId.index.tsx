import { createFileRoute } from "@tanstack/react-router";

import { AvalonNoChat } from "../avalon/AvalonPage";
import { validatedSearch } from "../avalon/avalonPlaceSearch";

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/")({
  validateSearch: (
    raw: Record<string, unknown>,
  ): { readonly settings?: string; readonly at?: string } =>
    validatedSearch(raw, ["settings", "at"], {
      ...(typeof raw.settings === "string" ? { settings: raw.settings } : {}),
      ...(typeof raw.at === "string" ? { at: raw.at } : {}),
    }),
  component: AvalonNoChat,
});
