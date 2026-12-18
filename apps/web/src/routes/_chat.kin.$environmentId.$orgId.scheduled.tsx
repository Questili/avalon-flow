import { KinOrgId, KinScheduledId, type EnvironmentId } from "@t3tools/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";

import { KinScheduledPage } from "../kin/KinScheduledPage";
import { validatedSearch } from "../kin/kinPlaceSearch";

const isScheduledId = Schema.is(KinScheduledId);

interface KinScheduledSearch {
  readonly scope?: "everyone";
  readonly item?: KinScheduledId;
}

export const Route = createFileRoute("/_chat/kin/$environmentId/$orgId/scheduled")({
  // The scope and the open item ride in the address, so Back closes the item and a link opens it.
  validateSearch: (search: Record<string, unknown>): KinScheduledSearch =>
    validatedSearch<KinScheduledSearch>(search, ["scope", "item"], {
      ...(search.scope === "everyone" ? { scope: "everyone" as const } : {}),
      ...(isScheduledId(search.item) ? { item: search.item } : {}),
    }),
  component: KinScheduledRoute,
});

function KinScheduledRoute() {
  const { environmentId, orgId } = Route.useParams();
  const { scope, item } = Route.useSearch();
  const navigate = useNavigate();
  const go = (next: KinScheduledSearch) =>
    void navigate({
      to: "/kin/$environmentId/$orgId/scheduled",
      params: { environmentId, orgId },
      search: next,
    });
  const kept = scope === undefined ? {} : { scope };
  return (
    <KinScheduledPage
      key={`${environmentId}:${orgId}`}
      environmentId={environmentId as EnvironmentId}
      orgId={KinOrgId.make(orgId)}
      scope={scope ?? "mine"}
      itemId={item ?? null}
      onScope={(next) => go(next === "everyone" ? { scope: next } : {})}
      onOpen={(id) => go(id === null ? kept : { ...kept, item: id })}
    />
  );
}
