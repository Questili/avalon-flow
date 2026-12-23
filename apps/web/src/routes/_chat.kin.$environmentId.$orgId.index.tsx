import { createFileRoute } from "@tanstack/react-router";

import { KinHome } from "../kin/KinPage";
import { validatedSearch } from "../kin/kinPlaceSearch";

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/")({
  validateSearch: (
    raw: Record<string, unknown>,
  ): { readonly settings?: string; readonly at?: string } =>
    validatedSearch(raw, ["settings", "at"], {
      ...(typeof raw.settings === "string" ? { settings: raw.settings } : {}),
      ...(typeof raw.at === "string" ? { at: raw.at } : {}),
    }),
  component: KinHome,
});
