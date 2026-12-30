import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonScheduledId } from "@t3tools/contracts/avalonScheduled";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";

import { AvalonScheduledPage } from "../avalon/AvalonScheduledPage";
import { validatedSearch } from "../avalon/avalonPlaceSearch";

const isScheduledId = Schema.is(AvalonScheduledId);

interface AvalonScheduledSearch {
  readonly scope?: "everyone";
  readonly item?: AvalonScheduledId;
}

export const Route = createFileRoute("/_chat/avalon/$environmentId/$orgId/scheduled")({
  // The scope and the open item ride in the address, so Back closes the item and a link opens it.
  validateSearch: (search: Record<string, unknown>): AvalonScheduledSearch =>
    validatedSearch<AvalonScheduledSearch>(search, ["scope", "item"], {
      ...(search.scope === "everyone" ? { scope: "everyone" as const } : {}),
      ...(isScheduledId(search.item) ? { item: search.item } : {}),
    }),
  component: AvalonScheduledRoute,
});

function AvalonScheduledRoute() {
  const { environmentId, orgId } = Route.useParams();
  const { scope, item } = Route.useSearch();
  const navigate = useNavigate();
  const go = (next: AvalonScheduledSearch) =>
    void navigate({
      to: "/avalon/$environmentId/$orgId/scheduled",
      params: { environmentId, orgId },
      search: next,
    });
  const kept = scope === undefined ? {} : { scope };
  return (
    <AvalonScheduledPage
      key={`${environmentId}:${orgId}`}
      environmentId={environmentId as EnvironmentId}
      orgId={AvalonOrgId.make(orgId)}
      scope={scope ?? "mine"}
      itemId={item ?? null}
      onScope={(next) => go(next === "everyone" ? { scope: next } : {})}
      onOpen={(id) => go(id === null ? kept : { ...kept, item: id })}
    />
  );
}
